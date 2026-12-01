//! Launch a persistent process through the interactive desktop shell. A hidden
//! console or DETACHED_PROCESS alone still inherits the caller's job and parent
//! tree; it cannot isolate the UI from its recovery process.
use std::path::Path;

pub const STARTUP_ATTEMPTS: usize = 15;

pub fn retry_startup_dispatch(
    mut should_dispatch: impl FnMut() -> bool,
    mut dispatch: impl FnMut() -> Result<(), String>,
    mut wait: impl FnMut(),
) -> Result<Option<usize>, String> {
    for attempt in 1..STARTUP_ATTEMPTS {
        if !should_dispatch() { return Ok(None); }
        if dispatch().is_ok() {
            return Ok(Some(attempt));
        }
        wait();
    }
    if !should_dispatch() { return Ok(None); }
    dispatch().map(|()| Some(STARTUP_ATTEMPTS))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_recovers_when_the_desktop_becomes_ready_during_retry() {
        let waits = std::cell::Cell::new(0);
        let result = retry_startup_dispatch(
            || true,
            || if waits.get() >= 2 { Ok(()) } else { Err("desktop_not_ready".into()) },
            || waits.set(waits.get() + 1),
        );
        assert_eq!(result, Ok(Some(3)));
        assert_eq!(waits.get(), 2);
    }

    #[test]
    fn startup_stops_retrying_and_returns_the_last_dispatch_error() {
        let mut calls = 0;
        let mut waits = 0;
        let result = retry_startup_dispatch(
            || true,
            || {
                calls += 1;
                Err(format!("desktop_launch_denied_{calls}"))
            },
            || waits += 1,
        );
        assert_eq!(result, Err("desktop_launch_denied_15".into()));
        assert_eq!(calls, 15);
        assert_eq!(waits, 14);
    }

    #[test]
    fn scheduled_retry_yields_to_an_exit_marker_written_while_waiting() {
        let root = std::env::temp_dir().join(format!("daybridge-retry-exit-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let marker = root.join("explicit-exit.flag");
        let mut dispatches = 0;
        let result = retry_startup_dispatch(
            || !crate::startup_schedule::explicit_exit_requested(&marker, (10_000, 3)),
            || { dispatches += 1; Err("desktop_not_ready".into()) },
            || std::fs::write(&marker, crate::startup_schedule::format_explicit_exit_marker("tray_quit", 10_000, 3)).unwrap(),
        );
        assert_eq!(result, Ok(None));
        assert_eq!(dispatches, 1);
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(windows)]
pub fn launch(executable: &Path, arguments: &str) -> Result<(), String> {
    let executable = executable.to_path_buf();
    let arguments = arguments.to_owned();
    std::thread::spawn(move || unsafe {
        use windows::{
            core::{Interface, BSTR},
            Win32::{
                System::{
                    Com::{
                        CoCreateInstance, CoInitializeEx, CoUninitialize, IServiceProvider,
                        CLSCTX_LOCAL_SERVER, COINIT_APARTMENTTHREADED,
                    },
                    Variant::VARIANT,
                },
                UI::Shell::{
                    IShellBrowser, IShellDispatch2, IShellFolderViewDual, IShellWindows,
                    SID_STopLevelBrowser, ShellWindows, SVGIO_BACKGROUND, SWC_DESKTOP,
                    SWFO_NEEDDISPATCH,
                },
            },
        };
        struct Apartment;
        impl Drop for Apartment {
            fn drop(&mut self) {
                unsafe {
                    CoUninitialize();
                }
            }
        }
        let step =
            |name: &str, e: windows::core::Error| format!("desktop_launch_{name}: {}", e.code());
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|e| step("initialize", e))?;
        let _apartment = Apartment;
        let shell: IShellWindows = CoCreateInstance(&ShellWindows, None, CLSCTX_LOCAL_SERVER)
            .map_err(|e| step("shell", e))?;
        let empty = VARIANT::default();
        let mut hwnd = 0;
        let desktop = shell
            .FindWindowSW(&empty, &empty, SWC_DESKTOP, &mut hwnd, SWFO_NEEDDISPATCH)
            .map_err(|e| step("desktop", e))?;
        let provider: IServiceProvider = desktop.cast().map_err(|e| step("provider", e))?;
        let browser: IShellBrowser = provider
            .QueryService(&SID_STopLevelBrowser)
            .map_err(|e| step("browser", e))?;
        let view = browser
            .QueryActiveShellView()
            .map_err(|e| step("view", e))?;
        let background: windows::Win32::System::Com::IDispatch = view
            .GetItemObject(SVGIO_BACKGROUND)
            .map_err(|e| step("background", e))?;
        let background: IShellFolderViewDual = background.cast().map_err(|e| step("folder_view",e))?;
        let dispatch: IShellDispatch2 = background
            .Application()
            .map_err(|e| step("application", e))?
            .cast()
            .map_err(|e| step("dispatch", e))?;
        let file = BSTR::from(executable.as_os_str().to_string_lossy().as_ref());
        let directory = VARIANT::from(
            executable
                .parent()
                .ok_or("desktop_launch_directory_missing")?
                .as_os_str()
                .to_string_lossy()
                .as_ref(),
        );
        dispatch
            .ShellExecute(
                &file,
                &VARIANT::from(arguments.as_str()),
                &directory,
                &VARIANT::from("open"),
                &VARIANT::from(0_i32),
            )
            .map_err(|e| step("execute", e))
    })
    .join()
    .map_err(|_| "desktop_launch_worker_panicked".to_owned())?
}

#[cfg(not(windows))]
pub fn launch(executable: &Path, _arguments: &str) -> Result<(), String> {
    std::process::Command::new(executable)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Isolated validation never acquires the application mutex, touches user data,
/// registers startup, or starts a bridge. The fixture is confined to TEMP.
pub fn run_check_if_requested(args: &[std::ffi::OsString]) -> Option<Result<(), String>> {
    if args.first().and_then(|s| s.to_str()) != Some("--validate-desktop-launch") {
        return None;
    }
    Some((|| {
        if args.len() != 4 {
            return Err("invalid_desktop_validation_arguments".into());
        }
        let token = args[2].to_str().ok_or("invalid_desktop_validation_token")?;
        if token.len() != 32 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("invalid_desktop_validation_token".into());
        }
        let root = std::path::PathBuf::from(&args[1]);
        let temp = std::env::temp_dir()
            .canonicalize()
            .map_err(|e| e.to_string())?;
        if root.file_name().and_then(|s| s.to_str())
            != Some(format!("daybridge-desktop-validation-{token}").as_str())
            || root.parent().and_then(|p| p.canonicalize().ok()).as_ref() != Some(&temp)
            || !root.is_dir()
            || std::fs::symlink_metadata(&root)
                .map_err(|e| e.to_string())?
                .file_type()
                .is_symlink()
            || root.canonicalize().map_err(|e| e.to_string())?
                != temp.join(root.file_name().unwrap())
        {
            return Err("invalid_desktop_validation_root".into());
        }
        let phase = args[3].to_str().ok_or("invalid_desktop_validation_phase")?;
        if phase != "launcher" && phase != "leaf" {
            return Err("invalid_desktop_validation_phase".into());
        }
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(90);
        if phase == "launcher" {
            while !root.join("go").exists() {
                if std::time::Instant::now() >= deadline {
                    return Err("desktop_validation_start_timeout".into());
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            launch(
                &exe,
                &format!(
                    "--validate-desktop-launch \"{}\" {token} leaf",
                    root.display()
                ),
            )?;
        }
        super::process_lifecycle::publish(&root, phase)?;
        while !root.join("stop").exists() && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        Ok(())
    })())
}
