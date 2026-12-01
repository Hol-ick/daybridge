use std::path::Path;

pub const SCHEDULED_TASK_NAME: &str = "DaybridgeAutoStart";
pub const ENSURE_RUNNING_ARG: &str = "--ensure-running";
const LEGACY_KEEP_ALIVE_SCRIPT: &str = "daybridge-keep-alive.ps1";
const BOOT_EPOCH_TOLERANCE_SECS: u64 = 120;

pub fn build_schtasks_args(executable: &Path) -> Vec<String> {
    let task_run = format!("\"{}\" {}", executable.display(), ENSURE_RUNNING_ARG);
    vec![
        "/Create".into(),
        "/TN".into(),
        SCHEDULED_TASK_NAME.into(),
        "/SC".into(),
        "MINUTE".into(),
        "/MO".into(),
        "5".into(),
        "/TR".into(),
        task_run,
        "/F".into(),
    ]
}

#[cfg(windows)]
pub fn current_session_fingerprint() -> (u64, u32) {
    use std::time::{SystemTime, UNIX_EPOCH};
    use windows::Win32::System::{
        RemoteDesktop::ProcessIdToSessionId,
        SystemInformation::GetTickCount64,
        Threading::GetCurrentProcessId,
    };
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let uptime_secs = unsafe { GetTickCount64() } / 1000;
    let boot_epoch_secs = now_secs.saturating_sub(uptime_secs);
    let mut session_id = 0u32;
    unsafe {
        let _ = ProcessIdToSessionId(GetCurrentProcessId(), &mut session_id);
    }
    (boot_epoch_secs, session_id)
}

#[cfg(not(windows))]
pub fn current_session_fingerprint() -> (u64, u32) {
    (0, 0)
}

pub fn format_explicit_exit_marker(reason: &str, boot_epoch_secs: u64, session_id: u32) -> String {
    serde_json::json!({
        "reason": reason,
        "bootEpochSecs": boot_epoch_secs,
        "sessionId": session_id,
    })
    .to_string()
}

pub fn is_explicit_exit_active_for_session(
    raw: &str,
    current_boot_epoch_secs: u64,
    current_session_id: u32,
) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return true;
    }
    let Ok(value) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        // Legacy plain-text marker (e.g. "tray_quit") stays honored conservatively.
        return true;
    };
    let Some(marker_boot) = value.get("bootEpochSecs").and_then(|v| v.as_u64()) else {
        return true;
    };
    let Some(marker_session) = value.get("sessionId").and_then(|v| v.as_u64()) else {
        return true;
    };
    marker_session == u64::from(current_session_id)
        && current_boot_epoch_secs.abs_diff(marker_boot) <= BOOT_EPOCH_TOLERANCE_SECS
}

pub fn read_exit_marker(marker: &Path, (boot_epoch_secs, session_id): (u64, u32)) -> std::io::Result<bool> {
    match std::fs::read_to_string(marker) {
        Ok(raw) => Ok(is_explicit_exit_active_for_session(&raw, boot_epoch_secs, session_id)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

pub fn explicit_exit_requested(marker: &Path, fingerprint: (u64, u32)) -> bool {
    read_exit_marker(marker, fingerprint).unwrap_or(true)
}

pub fn cleanup_legacy_keep_alive_script(app_data_dir: &Path) {
    let legacy = app_data_dir.join(LEGACY_KEEP_ALIVE_SCRIPT);
    if legacy.exists() {
        let _ = std::fs::remove_file(legacy);
    }
}

#[cfg(windows)]
pub fn ensure_scheduled_task(executable: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    let args = build_schtasks_args(executable);
    let output = Command::new("schtasks.exe")
        .args(&args)
        .creation_flags(0x08000000)
        .output()
        .map_err(|error| format!("schtasks 실행 실패: {error}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        Err(format!("작업 스케줄러 등록 실패: {detail}"))
    }
}

#[cfg(not(windows))]
pub fn ensure_scheduled_task(_executable: &Path) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_non_admin_periodic_schtasks_args() {
        let args = build_schtasks_args(Path::new(r"C:\Apps\Daybridge\daybridge.exe"));
        assert_eq!(
            args,
            vec![
                "/Create",
                "/TN",
                "DaybridgeAutoStart",
                "/SC",
                "MINUTE",
                "/MO",
                "5",
                "/TR",
                r#""C:\Apps\Daybridge\daybridge.exe" --ensure-running"#,
                "/F",
            ]
        );
    }

    #[test]
    fn explicit_exit_marker_applies_only_to_current_boot_session() {
        let marker = format_explicit_exit_marker("tray_quit", 1_796_080_000, 1);
        assert!(is_explicit_exit_active_for_session(&marker, 1_796_080_005, 1));
        assert!(!is_explicit_exit_active_for_session(&marker, 1_796_085_000, 1));
        assert!(!is_explicit_exit_active_for_session(&marker, 1_796_080_005, 2));
    }

    #[test]
    fn legacy_plain_text_marker_remains_active() {
        assert!(is_explicit_exit_active_for_session("tray_quit", 1_796_085_000, 1));
    }

    #[test]
    fn explicit_exit_file_guards_only_current_session_or_unknown_markers() {
        let root = std::env::temp_dir().join(format!("daybridge-exit-marker-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let marker = root.join("explicit-exit.flag");
        let fingerprint = (10_000, 3);
        std::fs::write(root.join(".ui-crash.tmp"), b"incomplete process identity").unwrap();
        assert!(!explicit_exit_requested(&marker, fingerprint));

        for (contents, active) in [
            (format_explicit_exit_marker("tray_quit", 9_880, 3), true),
            (format_explicit_exit_marker("tray_quit", 9_879, 3), false),
            (format_explicit_exit_marker("tray_quit", 10_000, 2), false),
            ("automatic_update".into(), true),
            ("{\"reason\":".into(), true),
        ] {
            std::fs::write(&marker, &contents).unwrap();
            assert_eq!(explicit_exit_requested(&marker, fingerprint), active, "{contents}");
            assert_eq!(std::fs::read_to_string(&marker).unwrap(), contents);
        }
        std::fs::remove_file(&marker).unwrap();
        // The NUL is rejected at the filesystem boundary on every host.
        let invalid_path = root.join("blocked\0path").join("explicit-exit.flag");
        assert!(explicit_exit_requested(&invalid_path, fingerprint));

        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            let stale = format_explicit_exit_marker("tray_quit", 9_000, 3);
            std::fs::write(&marker, &stale).unwrap();
            let exclusive = std::fs::OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(&marker)
                .unwrap();
            assert!(std::fs::read_to_string(&marker).is_err());
            assert!(explicit_exit_requested(&marker, fingerprint));
            drop(exclusive);
            assert!(!explicit_exit_requested(&marker, fingerprint));
            assert_eq!(std::fs::read_to_string(&marker).unwrap(), stale);
        }
        std::fs::remove_dir_all(root).unwrap();
    }
}
