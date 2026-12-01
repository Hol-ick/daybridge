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
    probe_named_instance(instance_mutex_name()).unwrap_or(true)
}

#[cfg(windows)]
pub fn installed_application_running() -> Result<bool, String> {
    probe_named_instance(windows::core::w!("Local\\DaybridgeWidgetApplication"))
}

#[cfg(windows)]
fn probe_named_instance(name: windows::core::PCWSTR) -> Result<bool, String> {
    use windows::Win32::{
        Foundation::{CloseHandle, ERROR_FILE_NOT_FOUND},
        System::Threading::{OpenMutexW, SYNCHRONIZATION_ACCESS_RIGHTS},
    };
    unsafe {
        match OpenMutexW(SYNCHRONIZATION_ACCESS_RIGHTS(0x00100000), false, name) {
            Ok(handle) => {
                let _ = CloseHandle(handle);
                Ok(true)
            }
            Err(error) if error.code() == ERROR_FILE_NOT_FOUND.to_hresult() => Ok(false),
            Err(error) => Err(format!("Daybridge 실행 잠금 확인 실패: {error}")),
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
        use std::io::{BufRead, BufReader, Read, Write};
        use std::process::{Command, Stdio};
        use std::sync::mpsc;
        use windows::core::PCWSTR;

        const CHILD_NAME: &str = "DAYBRIDGE_TEST_INSTANCE_CHILD_MUTEX";
        let child_name = std::env::var(CHILD_NAME).ok();
        let name = child_name.clone()
            .unwrap_or_else(|| format!("Local\\DaybridgeApplicationTest-{}", std::process::id()));
        let wide = name
            .encode_utf16()
            .chain(Some(0))
            .collect::<Vec<_>>();
        let mutex = PCWSTR(wide.as_ptr());
        if child_name.is_some() {
            let _guard = acquire_named_instance(mutex).unwrap().unwrap();
            println!("daybridge-mutex-ready");
            std::io::stdout().flush().unwrap();
            let _ = std::io::stdin().read(&mut [0; 1]);
            return;
        }
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "startup_identity::tests::reentry_cannot_acquire_the_lock_until_the_first_holder_exits", "--nocapture"])
            .env(CHILD_NAME, name)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let (sender, ready) = mpsc::channel();
        let stdout = child.stdout.take().unwrap();
        let reader = std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(std::result::Result::ok) {
                if line == "daybridge-mutex-ready" {
                    let _ = sender.send(());
                    break;
                }
            }
        });
        let started = ready.recv_timeout(std::time::Duration::from_secs(5));
        let held = probe_named_instance(mutex);
        let reentry = acquire_named_instance(mutex);
        child.kill().unwrap();
        child.wait().unwrap();
        reader.join().unwrap();
        started.unwrap();
        assert_eq!(held, Ok(true));
        assert!(reentry.unwrap().is_none());
        assert_eq!(probe_named_instance(mutex), Ok(false));
        assert!(acquire_named_instance(mutex).unwrap().is_some());
    }
}
