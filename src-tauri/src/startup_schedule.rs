use std::path::Path;

pub const SCHEDULED_TASK_NAME: &str = "DaybridgeAutoStart";
pub const ENSURE_RUNNING_ARG: &str = "--ensure-running";
const LEGACY_KEEP_ALIVE_SCRIPT: &str = "daybridge-keep-alive.ps1";
const BOOT_EPOCH_TOLERANCE_SECS: u64 = 120;

fn xml_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

pub fn build_task_xml(executable: &Path) -> String {
    let command = xml_escape(&executable.display().to_string());
    let working_dir = executable
        .parent()
        .map(|parent| xml_escape(&parent.display().to_string()))
        .unwrap_or_default();
    format!(
        r#"<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Keep Daybridge running in the interactive user session.</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <Repetition>
        <Interval>PT5M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>{command}</Command>
      <Arguments>{ENSURE_RUNNING_ARG}</Arguments>
      <WorkingDirectory>{working_dir}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
"#
    )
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

    let xml = build_task_xml(executable);
    let temp_xml = std::env::temp_dir().join(format!(
        "daybridge-task-{}.xml",
        std::process::id()
    ));
    let mut utf16 = Vec::with_capacity((xml.len() + 1) * 2);
    utf16.extend_from_slice(&[0xFF, 0xFE]); // UTF-16LE BOM required by schtasks /XML
    for unit in xml.encode_utf16() {
        utf16.extend_from_slice(&unit.to_le_bytes());
    }
    std::fs::write(&temp_xml, utf16)
        .map_err(|error| format!("작업 스케줄러 XML 작성 실패: {error}"))?;

    let output = Command::new("schtasks.exe")
        .args(["/Create", "/TN", SCHEDULED_TASK_NAME, "/F", "/XML"])
        .arg(&temp_xml)
        .creation_flags(0x08000000)
        .output();
    let _ = std::fs::remove_file(&temp_xml);

    let output = output.map_err(|error| format!("schtasks 실행 실패: {error}"))?;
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
    fn builds_escaped_logon_and_periodic_task_xml() {
        let xml = build_task_xml(Path::new(r"C:\Users\A&B\Daybridge\daybridge.exe"));
        assert!(xml.contains("<LogonTrigger>"));
        assert!(xml.contains("<Interval>PT5M</Interval>"));
        assert!(xml.contains(r"<Command>C:\Users\A&amp;B\Daybridge\daybridge.exe</Command>"));
        assert!(xml.contains("<Arguments>--ensure-running</Arguments>"));
        assert!(xml.contains("<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>"));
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
}
