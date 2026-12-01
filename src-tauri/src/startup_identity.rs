use std::path::{Path, PathBuf};
#[path = "../../scripts/startup-target.rs"]
mod startup_target;
pub use startup_target::installed_executable;

#[derive(Debug, PartialEq, Eq)]
pub enum LaunchRole {
    Installed,
    Standalone,
    Unavailable,
    Redirect(PathBuf),
}

pub fn launch_role(current: &Path, installed: Option<&Path>) -> LaunchRole {
    match installed {
        Some(installed) if startup_target::same_file(current, installed) => LaunchRole::Installed,
        Some(installed) => LaunchRole::Redirect(installed.to_path_buf()),
        None => LaunchRole::Unavailable,
    }
}

#[cfg(windows)]
pub struct InstanceGuard(windows::Win32::Foundation::HANDLE);

#[cfg(windows)]
impl Drop for InstanceGuard {
    fn drop(&mut self) {
        unsafe { let _ = windows::Win32::Foundation::CloseHandle(self.0); }
    }
}

#[cfg(windows)]
fn instance_mutex_name() -> windows::core::PCWSTR {
    use windows::core::w;
    if cfg!(debug_assertions) {
        w!("Local\\DaybridgeWidgetApplication.Dev")
    } else {
        w!("Local\\DaybridgeWidgetApplication")
    }
}

#[cfg(windows)]
pub fn acquire_instance() -> Result<Option<InstanceGuard>, String> {
    acquire_named_instance(instance_mutex_name())
}

#[cfg(windows)]
fn acquire_named_instance(name: windows::core::PCWSTR) -> Result<Option<InstanceGuard>, String> {
    use windows::Win32::{
        Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS},
        System::Threading::CreateMutexW,
    };
    unsafe {
        let handle = CreateMutexW(None, false, name)
            .map_err(|error| format!("Daybridge 실행 잠금 실패: {error}"))?;
        if GetLastError() == ERROR_ALREADY_EXISTS {
            let _ = CloseHandle(handle);
            Ok(None)
        } else {
            Ok(Some(InstanceGuard(handle)))
        }
    }
}

#[cfg(windows)]
pub fn is_application_running() -> bool {
    use windows::Win32::{
        Foundation::CloseHandle,
        System::Threading::{OpenMutexW, SYNCHRONIZATION_ACCESS_RIGHTS},
    };
    unsafe {
        match OpenMutexW(SYNCHRONIZATION_ACCESS_RIGHTS(0x00100000), false, instance_mutex_name()) {
            Ok(handle) => {
                let _ = CloseHandle(handle);
                true
            }
            Err(_) => false,
        }
    }
}

#[cfg(not(windows))]
pub struct InstanceGuard;
#[cfg(not(windows))]
pub fn acquire_instance() -> Result<Option<InstanceGuard>, String> { Ok(Some(InstanceGuard)) }
#[cfg(not(windows))]
pub fn is_application_running() -> bool { false }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_copy_redirects_without_taking_startup_ownership() {
        let installed = Path::new("installed/daybridge.exe");
        assert_eq!(launch_role(Path::new("target/release/daybridge.exe"), Some(installed)), LaunchRole::Redirect(installed.to_path_buf()));
        assert_eq!(launch_role(Path::new("validation/daybridge.exe"), Some(installed)), LaunchRole::Redirect(installed.to_path_buf()));
    }
    #[test]
    fn only_the_registered_installation_owns_startup() {
        let installed = Path::new("installed/daybridge.exe");
        assert_eq!(launch_role(installed, Some(installed)), LaunchRole::Installed);
        assert_ne!(launch_role(installed, None), LaunchRole::Standalone, "A release without installation identity must not start its own UI");
    }
    #[cfg(windows)]
    #[test]
    fn windows_installation_paths_ignore_case() {
        assert_eq!(launch_role(Path::new(r"C:\Apps\Daybridge\daybridge.exe"), Some(Path::new(r"c:\apps\daybridge\DAYBRIDGE.EXE"))), LaunchRole::Installed);
    }

    #[cfg(windows)]
    #[test]
    fn reentry_cannot_acquire_the_lock_until_the_first_holder_exits() {
        use windows::core::PCWSTR;

        let name = format!("Local\\DaybridgeApplicationTest-{}", std::process::id())
            .encode_utf16()
            .chain(Some(0))
            .collect::<Vec<_>>();
        let first = acquire_named_instance(PCWSTR(name.as_ptr())).unwrap().unwrap();
        let contender_name = name.clone();
        assert!(std::thread::spawn(move || {
            acquire_named_instance(PCWSTR(contender_name.as_ptr())).unwrap().is_none()
        }).join().unwrap());
        // Rejected handles must not hold the singleton open after the owner exits.
        drop(first);
        assert!(acquire_named_instance(PCWSTR(name.as_ptr())).unwrap().is_some());
    }
}
