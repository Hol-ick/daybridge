use serde_json::json;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};
use tauri::Manager;

use crate::{append_runtime_event, bridge_context, bridge_health, bridge_recovery, bridge_runtime};

pub const LOCAL_BRIDGE_PORT: u16 = 39393;
static BRIDGE_INITIALIZATION_FINISHED: AtomicBool = AtomicBool::new(false);
static BRIDGE_RECOVERY: bridge_recovery::BridgeRecovery = bridge_recovery::BridgeRecovery::new();

pub fn mark_initialization_finished() {
    BRIDGE_INITIALIZATION_FINISHED.store(true, Ordering::Release);
}

pub fn bridge_endpoint() -> SocketAddr {
    SocketAddr::from(([127, 0, 0, 1], LOCAL_BRIDGE_PORT))
}

pub fn bridge_is_reachable() -> bool {
    let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) else {
        return false;
    };
    let Ok(exe) = std::env::current_exe() else {
        return false;
    };
    let Some(parent) = exe.parent() else {
        return false;
    };
    let runtime = parent.join("bridge-runtime");
    if !runtime.exists() && cfg!(debug_assertions) {
        return bridge_health::bridge_is_reachable_at(bridge_endpoint());
    }
    bridge_context::Context::load(&local, &runtime).is_ok_and(|context| {
        bridge_health::probe_context(bridge_endpoint(), &context)
            == bridge_health::BridgeProbe::Ready
    })
}

#[cfg(windows)]
fn stop_existing_local_bridge(
    app: &tauri::AppHandle,
    node: &std::path::Path,
    script: &std::path::Path,
) -> Result<usize, String> {
    let command_text = r#"
$ErrorActionPreference = 'Stop'
$target = $env:DAYBRIDGE_LOCAL_BRIDGE_SCRIPT
$node = $env:DAYBRIDGE_LOCAL_BRIDGE_NODE
$listenerPids = @(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $env:DAYBRIDGE_LOCAL_BRIDGE_PORT -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique)
$matches = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
  $listenerPids -contains $_.ProcessId -and $_.ExecutablePath -eq $node -and $_.CommandLine -and $_.CommandLine.IndexOf($target, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
})
foreach ($match in $matches) { Stop-Process -Id $match.ProcessId -Force }
$matches.Count
"#;
    let mut command = Command::new("powershell.exe");
    command
        .arg("-NoProfile")
        .arg("-NonInteractive")
        .arg("-Command")
        .arg(command_text)
        .env("DAYBRIDGE_LOCAL_BRIDGE_NODE", node)
        .env("DAYBRIDGE_LOCAL_BRIDGE_SCRIPT", script)
        .env("DAYBRIDGE_LOCAL_BRIDGE_PORT", LOCAL_BRIDGE_PORT.to_string())
        .stdin(Stdio::null());
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x08000000);
    let output = command
        .output()
        .map_err(|error| format!("기존 로컬 브리지를 확인할 수 없습니다: {error}"))?;
    if !output.status.success() {
        return Err(format!(
            "기존 로컬 브리지를 종료하지 못했습니다: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let stopped = String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse::<usize>()
        .map_err(|_| "종료한 브리지 수를 확인할 수 없습니다.".to_string())?;
    if stopped > 0 {
        let _ = append_runtime_event(
            app,
            "bridge_autostart_replacing_existing",
            &json!({ "port": LOCAL_BRIDGE_PORT, "stoppedCount": stopped }).to_string(),
        );
    }
    Ok(stopped)
}

#[cfg(not(windows))]
fn stop_existing_local_bridge(
    _app: &tauri::AppHandle,
    _node: &std::path::Path,
    _script: &std::path::Path,
) -> Result<usize, String> {
    Ok(0)
}

pub fn start_local_bridge(app: &tauri::AppHandle, replace_existing: bool) -> Result<bool, String> {
    BRIDGE_RECOVERY.run(replace_existing, bridge_is_reachable, || {
        start_local_bridge_locked(app, replace_existing)
    })
}

fn start_local_bridge_locked(
    app: &tauri::AppHandle,
    replace_existing: bool,
) -> Result<bool, String> {
    let existing = bridge_health::probe_bridge(bridge_endpoint());
    if existing == bridge_health::BridgeProbe::ForeignListener {
        return Err(
            "브리지 포트의 서비스가 호환되는 Daybridge인지 확인하지 못했습니다. 실행 진단을 확인해 주세요."
                .to_string(),
        );
    }
    let resources = app
        .path()
        .resource_dir()
        .map_err(|_| "앱 실행 리소스 경로를 확인할 수 없습니다.".to_string())?;
    let runtime = bridge_runtime::resolve_bridge_runtime(&resources, cfg!(debug_assertions))?;
    let script = runtime.script;
    let local = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .ok_or("bridge_local_data_unavailable")?;
    let context = bridge_context::Context::load(&local, &runtime.working_directory)?;

    if existing == bridge_health::BridgeProbe::Ready {
        if !replace_existing {
            if bridge_is_reachable() {
                return Ok(false);
            }
            let _ = append_runtime_event(
                app,
                "bridge_context_mismatch",
                "{\"code\":\"data_or_runtime_context_mismatch\"}",
            );
            return Err(
                "브리지의 자료·설정 경로가 현재 설치 환경과 다릅니다. 원본 자료를 보존한 상태로 다시 시작해 주세요."
                    .into(),
            );
        }
        let stopped = stop_existing_local_bridge(app, &runtime.node, &script)?;
        if stopped == 0 {
            let _ = append_runtime_event(
                app,
                "bridge_autostart_existing_unmanaged",
                &json!({ "port": LOCAL_BRIDGE_PORT }).to_string(),
            );
            if !cfg!(debug_assertions) {
                return Err(
                    "다른 실행 경로의 Daybridge 브리지가 남아 있습니다. 기존 앱을 종료한 뒤 설치본을 다시 실행해 주세요."
                        .to_string(),
                );
            }
            return Ok(false);
        }
        for _ in 0..20 {
            if bridge_health::probe_bridge(bridge_endpoint())
                == bridge_health::BridgeProbe::Unavailable
            {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        if bridge_health::probe_bridge(bridge_endpoint())
            != bridge_health::BridgeProbe::Unavailable
        {
            let error = format!("기존 로컬 브리지가 {LOCAL_BRIDGE_PORT} 포트를 해제하지 않았습니다.");
            let _ = append_runtime_event(
                app,
                "bridge_autostart_replace_timeout",
                &json!({ "error": error, "port": LOCAL_BRIDGE_PORT }).to_string(),
            );
            return Err(error);
        }
    }

    let mut command = Command::new(&runtime.node);
    command
        .arg(&script)
        .env("DAYBRIDGE_LOCATION_PATH", &context.pointer)
        .env("DAYBRIDGE_EXPECTED_DATA_DIR", &context.data)
        .env("MARU_ENV_PROFILE", &context.profile)
        .env(
            "DAYBRIDGE_PRODUCTION",
            if cfg!(debug_assertions) { "0" } else { "1" },
        )
        .current_dir(&runtime.working_directory)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn().map_err(|error| {
        let message = format!("로컬 브리지를 시작할 수 없습니다: {error}");
        let _ = append_runtime_event(
            app,
            "bridge_autostart_error",
            &json!({ "error": message }).to_string(),
        );
        message
    })?;
    let _ = append_runtime_event(
        app,
        "bridge_autostart_spawned",
        &json!({ "port": LOCAL_BRIDGE_PORT, "pid": child.id(), "runtimeSource": format!("{:?}", runtime.source),
            "dataDirectory": context.data, "locationPath": context.pointer, "profilePath": context.profile }).to_string(),
    );

    if let Some(stderr) = child.stderr.take() {
        let app = app.clone();
        thread::spawn(move || {
            use std::io::{BufRead, BufReader};
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if let Some(code) = line.strip_prefix("DAYBRIDGE_BOOTSTRAP_ERROR:") {
                    if !code.is_empty()
                        && code.len() <= 80
                        && code.bytes().all(|c| c.is_ascii_alphabetic() || c == b'_')
                    {
                        let _ = append_runtime_event(
                            &app,
                            "bridge_bootstrap_error",
                            &json!({"code": code}).to_string(),
                        );
                    }
                }
            }
        });
    }

    let (event, result) = match wait_for_spawned_bridge(&mut child, bridge_is_reachable, Duration::from_secs(8)) {
        Ok(true) => ("bridge_autostart_ready", Ok(true)),
        Ok(false) => (
            "bridge_autostart_timeout",
            Err(format!("로컬 브리지가 {LOCAL_BRIDGE_PORT} 포트에서 준비되지 않았습니다.")),
        ),
        Err(error) => ("bridge_autostart_error", Err(error)),
    };
    let _ = append_runtime_event(
        app,
        event,
        &json!({ "error": result.as_ref().err(), "port": LOCAL_BRIDGE_PORT }).to_string(),
    );
    #[cfg(not(windows))]
    if result.is_ok() {
        thread::spawn(move || { let _ = child.wait(); });
    }
    result
}

fn wait_for_spawned_bridge(
    child: &mut Child,
    mut ready: impl FnMut() -> bool,
    timeout: Duration,
) -> Result<bool, String> {
    let deadline = Instant::now() + timeout;
    loop {
        let reachable = ready();
        if let Some(status) = child.try_wait().map_err(|error| format!("브리지 상태 확인 실패: {error}"))? {
            return Err(format!("로컬 브리지가 준비되기 전에 종료됐습니다: {status}"));
        }
        if reachable {
            return Ok(true);
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        thread::sleep(remaining.min(Duration::from_millis(50)));
    }
    if let Err(error) = child.kill() {
        if !child.try_wait().is_ok_and(|status| status.is_some()) {
            return Err(format!("시간이 초과된 브리지를 종료할 수 없습니다: {error}"));
        }
    }
    child.wait().map_err(|error| format!("브리지 종료 확인 실패: {error}"))?;
    Ok(false)
}

#[tauri::command]
pub async fn wait_for_initial_bridge() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let deadline = Instant::now() + Duration::from_secs(10);
        while !BRIDGE_INITIALIZATION_FINISHED.load(Ordering::Acquire) {
            if Instant::now() >= deadline {
                return Err("로컬 브리지 초기화 대기 시간이 초과됐습니다.".to_string());
            }
            thread::sleep(Duration::from_millis(25));
        }
        if bridge_is_reachable() {
            Ok(())
        } else {
            Err("로컬 브리지 초기화를 확인하지 못했습니다. 실행 진단을 확인해 주세요.".to_string())
        }
    })
    .await
    .map_err(|error| format!("로컬 브리지 초기화 확인에 실패했습니다: {error}"))?
}

#[tauri::command]
pub async fn ensure_local_bridge(app: tauri::AppHandle) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if bridge_is_reachable() {
            return Ok(false);
        }
        let _ = append_runtime_event(
            &app,
            "bridge_recovery_requested",
            &json!({ "source": "webview_request", "port": LOCAL_BRIDGE_PORT }).to_string(),
        );
        start_local_bridge(&app, false)
    })
    .await
    .map_err(|error| format!("로컬 브리지 복구 확인에 실패했습니다: {error}"))?
}

pub fn start_local_bridge_watchdog(app: tauri::AppHandle) {
    thread::spawn(move || loop {
        thread::sleep(Duration::from_secs(5));
        if bridge_is_reachable() {
            continue;
        }
        let _ = append_runtime_event(
            &app,
            "bridge_watchdog_recovery_requested",
            &json!({ "port": LOCAL_BRIDGE_PORT }).to_string(),
        );
        if let Err(error) = start_local_bridge(&app, false) {
            let _ = append_runtime_event(
                &app,
                "bridge_watchdog_recovery_error",
                &json!({ "error": error, "port": LOCAL_BRIDGE_PORT }).to_string(),
            );
        }
    });
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn timed_out_child_is_reaped_before_recovery_can_spawn_again() {
        let mut child = Command::new("findstr.exe")
            .arg(".")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        assert!(child.try_wait().unwrap().is_none());
        let result = wait_for_spawned_bridge(&mut child, || false, Duration::ZERO);
        assert_eq!(result, Ok(false));
        assert!(child.try_wait().unwrap().is_some());
    }

    #[test]
    fn a_ready_probe_cannot_accept_a_child_that_already_exited() {
        let mut child = Command::new("cmd.exe")
            .args(["/d", "/c", "exit 7"])
            .spawn()
            .unwrap();
        assert_eq!(child.wait().unwrap().code(), Some(7));
        let result = wait_for_spawned_bridge(&mut child, || true, Duration::ZERO);
        assert!(result.unwrap_err().contains("준비되기 전에 종료"));
    }
}
