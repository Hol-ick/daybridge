#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::json;
mod bridge_health;
mod bridge_context;
mod bridge_manager;
mod bridge_recovery;
mod bridge_runtime;
mod package_validation;
mod quick_memo;
mod memo_store;
mod memo_hotkey;
mod memo_archive;
mod secondary_windows;
mod process_supervisor;
mod desktop_launch;
mod process_lifecycle;
mod runtime_location;
mod startup_identity;
mod startup_schedule;
mod overlay_recovery;
mod automatic_update;
mod update_install;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, PhysicalPosition, Position, WebviewWindow,
    WindowEvent, Emitter,
};

const OVERLAY_POSITION_FILE: &str = "overlay-position.json";
const RUNTIME_LOG_FILE: &str = "runtime-events.ndjson";
const WINDOWS_STARTUP_VALUE: &str = "Daybridge";
const EXPLICIT_EXIT_MARKER_FILE: &str = "explicit-exit.flag";
const OVERLAY_CANVAS_WIDTH: i32 = 288;
const OVERLAY_CANVAS_HEIGHT: i32 = 520;
const OVERLAY_SETTINGS_WIDTH: i32 = 720;
const OVERLAY_SETTINGS_HEIGHT: i32 = 680;
const OVERLAY_CARD_WIDTH: i32 = 288;
const OVERLAY_COLLAPSED_HEIGHT: i32 = 64;
static SETTINGS_MODAL_OPEN: AtomicBool = AtomicBool::new(false);
static MANUAL_SHOW_OVERRIDE: AtomicBool = AtomicBool::new(false);
static AUTO_HIDDEN_OFF_HOURS: AtomicBool = AtomicBool::new(false);
static RUNTIME_LOG_WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(windows)]
fn configure_windows_startup(app: &tauri::AppHandle) -> Result<(), String> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};

    let executable = std::env::current_exe()
        .map_err(|error| format!("실행 파일 경로를 확인할 수 없습니다: {error}"))?;
    let quoted_executable = format!("\"{}\"", executable.display());
    let current_user = RegKey::predef(HKEY_CURRENT_USER);
    let (run_key, _) = current_user
        .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
        .map_err(|error| format!("Windows 시작 항목을 열 수 없습니다: {error}"))?;
    run_key
        .set_value(WINDOWS_STARTUP_VALUE, &quoted_executable)
        .map_err(|error| format!("Windows 시작 항목을 저장할 수 없습니다: {error}"))?;
    if let Ok(app_data_dir) = app.path().app_data_dir() {
        startup_schedule::cleanup_legacy_keep_alive_script(&app_data_dir);
    }
    if let Err(error) = startup_schedule::ensure_scheduled_task(&executable) {
        let _ = append_runtime_event(
            app,
            "scheduled_task_registration_error",
            &json!({ "error": error }).to_string(),
        );
    }
    Ok(())
}

fn app_data_file(app: &tauri::AppHandle, file_name: &str) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|error| format!("Daybridge 앱 데이터 경로를 확인할 수 없습니다: {error}"))
        .map(|directory| directory.join(file_name))
}

#[cfg(windows)]
fn start_process_keep_alive(app: &tauri::AppHandle) -> Result<(), String> {
    process_supervisor::start_monitor(app.clone())
}

#[cfg(not(windows))]
fn start_process_keep_alive(_app: &tauri::AppHandle) -> Result<(), String> {
    Ok(())
}

fn clear_explicit_exit_marker(app: &tauri::AppHandle) {
    if let Ok(marker) = app_data_file(app, EXPLICIT_EXIT_MARKER_FILE) {
        if marker.exists() {
            if let Err(error) = std::fs::remove_file(&marker) {
                let _ = append_runtime_event(
                    app,
                    "explicit_exit_marker_clear_error",
                    &json!({ "error": error.to_string() }).to_string(),
                );
            }
        }
    }
}

fn request_explicit_exit(app: &tauri::AppHandle, reason: &str) {
    match app_data_file(app, EXPLICIT_EXIT_MARKER_FILE) {
        Ok(marker) => {
            if let Some(parent) = marker.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let (boot_epoch_secs, session_id) = startup_schedule::current_session_fingerprint();
            let payload = startup_schedule::format_explicit_exit_marker(
                reason,
                boot_epoch_secs,
                session_id,
            );
            if let Err(error) = std::fs::write(&marker, payload) {
                let _ = append_runtime_event(
                    app,
                    "explicit_exit_marker_write_error",
                    &json!({ "error": error.to_string(), "reason": reason }).to_string(),
                );
            }
        }
        Err(error) => {
            let _ = append_runtime_event(
                app,
                "explicit_exit_marker_path_error",
                &json!({ "error": error, "reason": reason }).to_string(),
            );
        }
    }
}

#[cfg(not(windows))]
fn configure_windows_startup(_app: &tauri::AppHandle) -> Result<(), String> {
    Ok(())
}

fn overlay_position_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|directory| directory.join(OVERLAY_POSITION_FILE))
}

fn parse_position_value(contents: &str, key: &str) -> Option<i32> {
    let marker = format!("\"{key}\":");
    let value = contents
        .split_once(&marker)?
        .1
        .split([',', '}'])
        .next()?
        .trim();
    value.parse().ok()
}

fn read_overlay_position(app: &tauri::AppHandle) -> Option<[i32; 2]> {
    let path = overlay_position_path(app)?;
    let contents = std::fs::read_to_string(path).ok()?;
    Some([
        parse_position_value(&contents, "x")?,
        parse_position_value(&contents, "y")?,
    ])
}

fn persist_overlay_position(app: &tauri::AppHandle, x: i32, y: i32) -> Result<(), String> {
    let path = overlay_position_path(app)
        .ok_or_else(|| "앱 데이터 경로를 확인할 수 없습니다.".to_string())?;
    if let Some(directory) = path.parent() {
        std::fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    }
    std::fs::write(path, format!("{{\"x\":{x},\"y\":{y}}}\n")).map_err(|error| error.to_string())
}

fn runtime_log_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|directory| directory.join("logs").join(RUNTIME_LOG_FILE))
}

fn append_runtime_event(app: &tauri::AppHandle, event: &str, details: &str) -> Result<(), String> {
    let path =
        runtime_log_path(app).ok_or_else(|| "앱 로그 경로를 확인할 수 없습니다.".to_string())?;
    if let Some(directory) = path.parent() {
        std::fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    }
    let details_value = serde_json::from_str::<serde_json::Value>(details)
        .unwrap_or_else(|_| serde_json::Value::String(details.chars().take(4_000).collect()));
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default();
    let record = json!({
        "schemaVersion": 1,
        "source": "native",
        "event": event.chars().take(80).collect::<String>(),
        "occurredAtUnixMs": timestamp,
        "details": details_value,
    });
    write_runtime_record(&path, &record)
}

fn write_runtime_record(path: &std::path::Path, record: &serde_json::Value) -> Result<(), String> {
    let mut bytes = serde_json::to_vec(record).map_err(|error| error.to_string())?;
    bytes.push(b'\n');
    // Formatting directly into File performs multiple writes which can interleave
    // with the hotkey thread. Keep each complete record under one writer guard.
    let _guard = RUNTIME_LOG_WRITE.lock().map_err(|error| error.to_string())?;
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|error| error.to_string())?;
    file.write_all(&bytes).map_err(|error| error.to_string())
}

fn position_is_outside_work_area(
    position: (i32, i32),
    size: (u32, u32),
    work_area_position: (i32, i32),
    work_area_size: (u32, u32),
) -> bool {
    let (left, top) = (
        i64::from(work_area_position.0),
        i64::from(work_area_position.1),
    );
    let right = left + i64::from(work_area_size.0);
    let bottom = top + i64::from(work_area_size.1);
    let (window_left, window_top) = (i64::from(position.0), i64::from(position.1));
    let window_right = window_left + i64::from(size.0);
    let window_bottom = window_top + i64::from(size.1);

    window_right <= left || window_left >= right || window_bottom <= top || window_top >= bottom
}

/// Restore only a fully off-screen overlay. A deliberately central position is
/// kept intact; this recovery is for display, DPI, and taskbar-layout changes
/// that leave the persistent process running with no reachable widget.
fn restore_overlay_if_off_screen(
    app: &tauri::AppHandle,
    window: &WebviewWindow,
) -> Result<bool, String> {
    let position = window.outer_position().map_err(|error| error.to_string())?;
    let size = window.outer_size().map_err(|error| error.to_string())?;
    let monitor = window
        .current_monitor()
        .map_err(|error| error.to_string())?
        .or(app.primary_monitor().map_err(|error| error.to_string())?);
    let Some(monitor) = monitor else {
        return Ok(false);
    };
    let work_area = monitor.work_area();
    if !position_is_outside_work_area(
        (position.x, position.y),
        (size.width, size.height),
        (work_area.position.x, work_area.position.y),
        (work_area.size.width, work_area.size.height),
    ) {
        return Ok(false);
    }

    let next_x = work_area.position.x
        + i32::try_from(work_area.size.width.saturating_sub(size.width)).unwrap_or(i32::MAX);
    let next_y = work_area.position.y
        + i32::try_from(work_area.size.height.saturating_sub(size.height)).unwrap_or(i32::MAX);
    window
        .set_position(Position::Physical(PhysicalPosition::new(next_x, next_y)))
        .map_err(|error| error.to_string())?;
    let _ = persist_overlay_position(app, next_x, next_y);
    Ok(true)
}

#[cfg(windows)]
fn force_native_overlay_visible(window: &WebviewWindow) -> Result<(), String> {
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SWP_SHOWWINDOW, SW_SHOWNOACTIVATE,
    };

    let handle = window.hwnd().map_err(|error| error.to_string())?;
    // Tauri's visibility state can stay true while a transparent WebView is
    // hidden by Windows. Repeating the framework-level `show` alone then has
    // no observable effect. Explicit Win32 calls restore both the visible bit
    // and the topmost z-order without taking keyboard focus.
    unsafe {
        let _ = ShowWindow(handle, SW_SHOWNOACTIVATE);
        SetWindowPos(
            handle,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(not(windows))]
fn force_native_overlay_visible(_window: &WebviewWindow) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
fn apply_taskbar_exclusion_style(window: &WebviewWindow) -> Result<(), String> {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_APPWINDOW,
        WS_EX_TOOLWINDOW,
    };

    let handle = window.hwnd().map_err(|error| error.to_string())?;
    let current_style = unsafe { GetWindowLongPtrW(handle, GWL_EXSTYLE) };
    let next_style = (current_style & !(WS_EX_APPWINDOW.0 as isize))
        | (WS_EX_TOOLWINDOW.0 as isize);
    if current_style == next_style {
        return Ok(());
    }

    unsafe {
        SetWindowLongPtrW(handle, GWL_EXSTYLE, next_style);
        SetWindowPos(
            handle,
            None,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        )
        .map_err(|error| error.to_string())?;
    }
    let _ = append_runtime_event(
        &window.app_handle(),
        "window_taskbar_style_applied",
        &json!({
            "removed": "WS_EX_APPWINDOW",
            "added": "WS_EX_TOOLWINDOW",
        })
        .to_string(),
    );
    Ok(())
}

#[cfg(not(windows))]
fn apply_taskbar_exclusion_style(_window: &WebviewWindow) -> Result<(), String> {
    Ok(())
}

fn apply_overlay_taskbar_style(window: &WebviewWindow) -> Result<(), String> {
    apply_taskbar_exclusion_style(window)
}

/// Tauri declares the overlay undecorated, but Windows can still preserve the
/// previous caption style on a transparent topmost WebView. The compact card
/// hides that chrome through its small region; opening settings reveals it.
/// Remove the non-client chrome once during startup, after Tauri completes its
/// initial visibility recovery, so the full-size settings region remains a
/// clean app-owned surface.
#[cfg(windows)]
fn remove_overlay_window_chrome(app: &tauri::AppHandle, window: &WebviewWindow) -> Result<(), String> {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_STYLE, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_CAPTION, WS_MAXIMIZEBOX,
        WS_MINIMIZEBOX, WS_SYSMENU, WS_THICKFRAME,
    };

    let handle = window.hwnd().map_err(|error| error.to_string())?;
    let chrome_flags = (WS_CAPTION.0 | WS_THICKFRAME.0 | WS_SYSMENU.0 | WS_MINIMIZEBOX.0 | WS_MAXIMIZEBOX.0) as isize;
    let current_style = unsafe { GetWindowLongPtrW(handle, GWL_STYLE) };
    if current_style & chrome_flags == 0 {
        return Ok(());
    }

    unsafe {
        SetWindowLongPtrW(handle, GWL_STYLE, current_style & !chrome_flags);
        SetWindowPos(
            handle,
            None,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        )
        .map_err(|error| error.to_string())?;
    }
    let _ = append_runtime_event(
        app,
        "overlay_window_chrome_removed",
        &json!({ "removedFlags": format!("0x{chrome_flags:X}") }).to_string(),
    );
    Ok(())
}

#[cfg(not(windows))]
fn remove_overlay_window_chrome(_app: &tauri::AppHandle, _window: &WebviewWindow) -> Result<(), String> {
    Ok(())
}

fn ensure_overlay_visible(app: &tauri::AppHandle, source: &str) -> Result<bool, String> {
    let before=overlay_diagnostic(app);
    let _=append_runtime_event(app,"overlay_visibility_requested",&json!({"source":source,"before":before}).to_string());
    let result=apply_overlay_visibility(app);
    let after=overlay_diagnostic(app);
    match &result {
        Ok(changed)=>{let _=append_runtime_event(app,"overlay_visibility_recovered",&json!({"source":source,"outcome":"applied","stateChanged":changed,"before":before,"after":after}).to_string());}
        Err(error)=>{let _=append_runtime_event(app,"overlay_visibility_recovery_error",&json!({"source":source,"error":error,"before":before,"after":after}).to_string());}
    }
    result
}

fn overlay_diagnostic(app: &tauri::AppHandle) -> serde_json::Value {
    #[cfg(windows)]
    {
        if let Some(window)=app.get_webview_window("overlay") {
            if let Ok(hwnd)=window.hwnd() {
                if let Ok((_,state))=overlay_recovery::native::observe_detailed(hwnd,overlay_is_off_screen(app,&window).unwrap_or(true),SETTINGS_MODAL_OPEN.load(Ordering::Relaxed)){return state;}
            }
        }
    }
    json!({"observationFailed":true})
}

fn apply_overlay_visibility(app: &tauri::AppHandle) -> Result<bool, String> {
    let window = app
        .get_webview_window("overlay")
        .ok_or_else(|| "오버레이 창을 찾을 수 없습니다.".to_string())?;
    let was_visible = window.is_visible().unwrap_or(false);
    let was_minimized = window.is_minimized().unwrap_or(false);
    window.unminimize().map_err(|error| error.to_string())?;
    // A transparent window can remain visible but lose its place in the
    // topmost z-order after a display/full-screen transition. Re-assert the
    // native flag whenever the tray or the visibility watchdog asks for a
    // recovery, without stealing focus from the user's current application.
    if !SETTINGS_MODAL_OPEN.load(Ordering::Relaxed) {
        window
            .set_always_on_top(true)
            .map_err(|error| error.to_string())?;
    }
    window.show().map_err(|error| error.to_string())?;
    force_native_overlay_visible(&window)?;
    #[cfg(windows)]
    if !SETTINGS_MODAL_OPEN.load(Ordering::Relaxed) {
        let hwnd=window.hwnd().map_err(|error| error.to_string())?;
        let _=overlay_recovery::native::restore(hwnd)?;
    }
    apply_overlay_taskbar_style(&window)?;
    let repositioned = restore_overlay_if_off_screen(app, &window)?;
    Ok(!was_visible || was_minimized || repositioned)
}

fn overlay_is_off_screen(app: &tauri::AppHandle, window: &WebviewWindow) -> Result<bool, String> {
    let position = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
    // Judge visibility against the actual collapsed card footprint rather than
    // the full transparent 288x520 canvas so an off-screen card is not missed.
    let card_width = ((OVERLAY_CARD_WIDTH as f64) * scale).round().max(1.0) as u32;
    let card_height = ((OVERLAY_COLLAPSED_HEIGHT as f64) * scale).round().max(1.0) as u32;
    let effective_size = (size.width.min(card_width), size.height.min(card_height));
    let monitor = window.current_monitor().map_err(|e| e.to_string())?
        .or(app.primary_monitor().map_err(|e| e.to_string())?);
    Ok(monitor.is_some_and(|monitor| {
        let work = monitor.work_area();
        position_is_outside_work_area((position.x, position.y), effective_size,
            (work.position.x, work.position.y), (work.size.width, work.size.height))
    }))
}

fn automatic_overlay_recovery(app: &tauri::AppHandle, policy: &mut overlay_recovery::Policy, now_ms: u64) -> Result<(), String> {
    let config = *app.state::<overlay_recovery::Settings>().0.lock().map_err(|_| "위젯 복구 설정 잠금 오류")?;
    let window = app.get_webview_window("overlay").ok_or("위젯 창 없음")?;
    let off_hours = overlay_recovery::is_currently_outside_work_hours(config);
    if !off_hours {
        MANUAL_SHOW_OVERRIDE.store(false, Ordering::Relaxed);
        if AUTO_HIDDEN_OFF_HOURS.swap(false, Ordering::Relaxed) {
            let _ = ensure_overlay_visible(app, "work_hours_started");
            return Ok(());
        }
    } else if !MANUAL_SHOW_OVERRIDE.load(Ordering::Relaxed) && !SETTINGS_MODAL_OPEN.load(Ordering::Relaxed) {
        let was_visible = window.is_visible().unwrap_or(false);
        if was_visible || !AUTO_HIDDEN_OFF_HOURS.load(Ordering::Relaxed) {
            let _ = window.hide();
            AUTO_HIDDEN_OFF_HOURS.store(true, Ordering::Relaxed);
            if was_visible {
                let _ = append_runtime_event(
                    app,
                    "overlay_hidden_outside_work_hours",
                    &json!({
                        "workStart": overlay_recovery::format_hhmm(config.work_start_minutes),
                        "workEnd": overlay_recovery::format_hhmm(config.work_end_minutes),
                    })
                    .to_string(),
                );
            }
        }
        return Ok(());
    }
    #[cfg(windows)]
    {
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        let (observation,state) = overlay_recovery::native::observe_detailed(hwnd, overlay_is_off_screen(app, &window)?, SETTINGS_MODAL_OPEN.load(Ordering::Relaxed))?;
        if let Some(state)=policy.diagnostic(now_ms,json!({"enabled":config.enabled,"delaySeconds":config.delay_seconds,"window":state})) {
            let _=append_runtime_event(app,"overlay_visibility_state",&state.to_string());
        }
        if policy.tick(now_ms, config, observation) {
            let latest = *app.state::<overlay_recovery::Settings>().0.lock().map_err(|_| "위젯 복구 설정 잠금 오류")?;
            let current = overlay_recovery::native::observe(hwnd, overlay_is_off_screen(app, &window)?, SETTINGS_MODAL_OPEN.load(Ordering::Relaxed))?;
            if latest != config || current.blocked || !current.needs_repair || current.activity != observation.activity { return Ok(()); }
            if overlay_recovery::native::restore(hwnd)? {
                let repositioned = restore_overlay_if_off_screen(app, &window)?;
                apply_overlay_taskbar_style(&window)?;
                let _ = append_runtime_event(app, "overlay_automatic_recovery", &json!({"delaySeconds":config.delay_seconds,"repositioned":repositioned}).to_string());
            }
        }
    }
    #[cfg(not(windows))]
    let _ = (policy, now_ms, config, window);
    Ok(())
}

fn start_overlay_visibility_watchdog(app: tauri::AppHandle) {
    let config = *app.state::<overlay_recovery::Settings>().0.lock().unwrap();
    let _ = append_runtime_event(&app, "overlay_watchdog_started",
        &json!({"mode":"contextual","pollIntervalSeconds":1,"recoveryDelaySeconds":config.delay_seconds,"enabled":config.enabled}).to_string());
    thread::spawn(move || {
        let start = Instant::now();
        let mut policy = overlay_recovery::Policy::default();
        let mut consecutive_failures = 0u32;
        loop {
            thread::sleep(Duration::from_secs(1));
            match automatic_overlay_recovery(&app, &mut policy, start.elapsed().as_millis() as u64) {
                Ok(()) => consecutive_failures = 0,
                Err(error) => {
                    consecutive_failures = consecutive_failures.saturating_add(1);
                    if consecutive_failures == 1 || consecutive_failures % 60 == 0 {
                        let _ = append_runtime_event(&app, "overlay_watchdog_error", &json!({"consecutiveFailures":consecutive_failures,"error":error}).to_string());
                    }
                }
            }
        }
    });
}

fn dashboard_window(app: &tauri::AppHandle) -> Result<WebviewWindow, String> {
    secondary_windows::get_or_create(app, "dashboard")
}

fn show_dashboard_now(app: &tauri::AppHandle) -> Result<(), String> {
    if automatic_update::preparing() { return Ok(()); }
    if !AUTO_HIDDEN_OFF_HOURS.load(Ordering::Relaxed) {
        let _ = ensure_overlay_visible(app, "dashboard_open");
    }
    let window = dashboard_window(app)?;
    window.unminimize().map_err(|e|e.to_string())?;
    window.show().map_err(|e|e.to_string())?;
    if let Err(error) = apply_taskbar_exclusion_style(&window) {
        let _ = append_runtime_event(
            app,
            "dashboard_taskbar_style_error",
            &json!({ "error": error }).to_string(),
        );
    }
    window.set_focus().map_err(|e|e.to_string())?;
    Ok(())
}

fn show_dashboard(app: &tauri::AppHandle) -> Result<(), String> {
    let app=app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error)=show_dashboard_now(&app) {
            let _=append_runtime_event(&app,"secondary_window_open_failed",&json!({"window":"dashboard","error":error}).to_string());
        }
    });
    Ok(())
}

#[tauri::command]
fn show_overlay(app: tauri::AppHandle) -> Result<bool, String> {
    MANUAL_SHOW_OVERRIDE.store(true, Ordering::Relaxed);
    AUTO_HIDDEN_OFF_HOURS.store(false, Ordering::Relaxed);
    ensure_overlay_visible(&app, "command")
}

#[tauri::command]
async fn open_dashboard(app: tauri::AppHandle) -> Result<(), String> {
    if automatic_update::preparing() { return Err("update_in_progress".into()); }
    tauri::async_runtime::spawn_blocking(move || show_dashboard_now(&app)).await.map_err(|e|e.to_string())?
}

#[tauri::command]
async fn open_dashboard_settings(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        show_dashboard_now(&app)?;
        app.emit("daybridge:open-settings", ()).map_err(|error| error.to_string())
    }).await.map_err(|e|e.to_string())?
}

fn validate_task_launch_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim().trim_matches('"').trim();
    if trimmed.is_empty() || trimmed.chars().any(|ch| ch.is_control()) {
        return Err("실행할 파일 경로가 비어 있거나 올바르지 않습니다.".to_string());
    }
    let candidate = PathBuf::from(trimmed);
    if !candidate.is_absolute() {
        return Err("절대 경로만 실행할 수 있습니다.".to_string());
    }
    if !candidate.exists() {
        return Err("설정된 경로를 찾을 수 없습니다.".to_string());
    }
    Ok(candidate)
}

#[tauri::command]
fn open_task_path(app: tauri::AppHandle, path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::{w, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let target = validate_task_launch_path(&path)?;
        let wide: Vec<u16> = target.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let result = unsafe {
            ShellExecuteW(None, w!("open"), PCWSTR(wide.as_ptr()), None, None, SW_SHOWNORMAL)
        };
        if (result.0 as isize) <= 32 {
            let _ = append_runtime_event(&app, "task_path_open_failed", &json!({"code": result.0 as isize}).to_string());
            return Err("설정된 경로를 열지 못했습니다.".to_string());
        }
        let ext = target.extension().and_then(|e| e.to_str()).unwrap_or("");
        let _ = append_runtime_event(&app, "task_path_opened", &json!({"isDir": target.is_dir(), "ext": ext}).to_string());
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = (app, path);
        Err("파일 경로 실행은 Windows에서만 지원합니다.".to_string())
    }
}

#[tauri::command]
fn open_daybridge_data_directory(path: Option<String>) -> Result<(), String> {
    #[cfg(windows)]
    {
        let directory = path.filter(|value| !value.trim().is_empty()).map(PathBuf::from).unwrap_or_else(|| {
            std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_default().join("Daybridge")
        });
        std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
        Command::new("explorer.exe")
            .arg(directory)
            .spawn()
            .map_err(|error| format!("Daybridge 로컬 폴더를 열 수 없습니다: {error}"))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    { Err("로컬 폴더 열기는 Windows에서만 지원합니다.".to_string()) }
}

#[tauri::command]
fn get_overlay_position(app: tauri::AppHandle) -> Option<[i32; 2]> {
    read_overlay_position(&app)
}

#[tauri::command]
fn save_overlay_position(app: tauri::AppHandle, x: i32, y: i32) -> Result<(), String> {
    persist_overlay_position(&app, x, y)
}

/// Restrict a fixed transparent canvas to its currently painted card. This
/// changes visibility and hit-testing without rebuilding the WebView's native
/// surface, which is essential for a smooth bottom-anchored card animation.
#[cfg(windows)]
fn apply_overlay_interaction_region(
    window: &WebviewWindow,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<(), String> {
    use windows::core::Free;
    use windows::Win32::Graphics::Gdi::{CreateRoundRectRgn, SetWindowRgn};

    let handle = window.hwnd().map_err(|error| error.to_string())?;
    let mut region = unsafe {
        CreateRoundRectRgn(
            x,
            y,
            x.saturating_add(width),
            y.saturating_add(height),
            22,
            22,
        )
    };
    if unsafe { SetWindowRgn(handle, Some(region), false) } == 0 {
        unsafe { region.free() };
        return Err("위젯의 클릭 가능한 영역을 갱신하지 못했습니다.".to_string());
    }
    Ok(())
}

#[cfg(not(windows))]
fn apply_overlay_interaction_region(
    _window: &WebviewWindow,
    _x: i32,
    _y: i32,
    _width: i32,
    _height: i32,
) -> Result<(), String> {
    Ok(())
}

fn prepare_overlay_canvas(app: &tauri::AppHandle, window: &WebviewWindow) -> Result<(), String> {
    let monitor = window
        .current_monitor()
        .map_err(|error| error.to_string())?
        .or(app.primary_monitor().map_err(|error| error.to_string())?);
    let Some(monitor) = monitor else {
        return Ok(());
    };
    let work_area = monitor.work_area();
    let x = work_area.position.x
        + i32::try_from(work_area.size.width).unwrap_or(i32::MAX)
        - OVERLAY_CANVAS_WIDTH;
    let y = work_area.position.y
        + i32::try_from(work_area.size.height).unwrap_or(i32::MAX)
        - OVERLAY_CANVAS_HEIGHT;
    window
        .set_position(Position::Physical(PhysicalPosition::new(x, y)))
        .map_err(|error| error.to_string())?;
    apply_overlay_interaction_region(
        window,
        OVERLAY_CANVAS_WIDTH - OVERLAY_CARD_WIDTH,
        OVERLAY_CANVAS_HEIGHT - OVERLAY_COLLAPSED_HEIGHT,
        OVERLAY_CARD_WIDTH,
        OVERLAY_COLLAPSED_HEIGHT,
    )?;
    persist_overlay_position(app, x, y)
}

fn overlay_region_bounds(settings_open: bool) -> (i32, i32) {
    if settings_open {
        (OVERLAY_SETTINGS_WIDTH, OVERLAY_SETTINGS_HEIGHT)
    } else {
        (OVERLAY_CANVAS_WIDTH, OVERLAY_CANVAS_HEIGHT)
    }
}

#[tauri::command]
fn set_overlay_interaction_region(
    app: tauri::AppHandle,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<(), String> {
    let window = app
        .get_webview_window("overlay")
        .ok_or_else(|| "오버레이 창을 찾을 수 없습니다.".to_string())?;
    let (max_width, max_height) = overlay_region_bounds(SETTINGS_MODAL_OPEN.load(Ordering::Relaxed));
    let safe_x = x.clamp(0, max_width - 1);
    let safe_y = y.clamp(0, max_height - 1);
    let safe_width = i32::try_from(width)
        .map_err(|error| error.to_string())?
        .clamp(1, max_width - safe_x);
    let safe_height = i32::try_from(height)
        .map_err(|error| error.to_string())?
        .clamp(1, max_height - safe_y);
    apply_overlay_interaction_region(&window, safe_x, safe_y, safe_width, safe_height)?;
    // Disk and logger-lock waits must never hold the native UI thread or the
    // interaction-region acknowledgement that the renderer receives.
    tauri::async_runtime::spawn_blocking(move || { let _ = append_runtime_event(
        &app,
        "overlay_interaction_region_applied",
        &json!({
            "x": safe_x,
            "y": safe_y,
            "width": safe_width,
            "height": safe_height,
        })
        .to_string(),
    ); });
    Ok(())
}

#[tauri::command]
fn set_overlay_settings_mode(open: bool) -> Result<(), String> {
    if open && automatic_update::preparing() { return Err("update_in_progress".into()); }
    SETTINGS_MODAL_OPEN.store(open, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
fn get_overlay_recovery_settings(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    Ok(app.state::<overlay_recovery::Settings>().0.lock().map_err(|_| "위젯 복구 설정 잠금 오류")?.json())
}

#[tauri::command]
fn set_overlay_recovery_settings(app: tauri::AppHandle, settings: serde_json::Value) -> Result<serde_json::Value, String> {
    let path = app_data_file(&app, overlay_recovery::FILE_NAME)?;
    let next = app.state::<overlay_recovery::Settings>().save(&path, &settings)?;
    MANUAL_SHOW_OVERRIDE.store(false, Ordering::Relaxed);
    if overlay_recovery::is_currently_outside_work_hours(next) {
        if let Some(window) = app.get_webview_window("overlay") {
            let _ = window.hide();
        }
        AUTO_HIDDEN_OFF_HOURS.store(true, Ordering::Relaxed);
    } else if AUTO_HIDDEN_OFF_HOURS.swap(false, Ordering::Relaxed) {
        let _ = ensure_overlay_visible(&app, "off_hours_setting_changed");
    }
    let _ = app.emit("daybridge:overlay-recovery-changed", next.json());
    let _ = append_runtime_event(&app, "overlay_recovery_settings_saved", &next.json().to_string());
    Ok(next.json())
}

#[tauri::command]
async fn record_runtime_event(
    app: tauri::AppHandle,
    event: String,
    details: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let result=append_runtime_event(&app, &event, &details);
        if event=="surface_mounted" {
            if let Ok(value)=serde_json::from_str::<serde_json::Value>(&details) {
                if let Some(surface)=value["surface"].as_str(){automatic_update::surface_ready(&app,surface);}
            }
        }
        result
    }).await.map_err(|_| "runtime_log_worker_failed".to_string())?
}

#[tauri::command]
fn exit_app(app: tauri::AppHandle, reason: Option<String>) {
    let reason = reason.unwrap_or_else(|| "unspecified".to_string());
    let details = json!({ "reason": reason }).to_string();
    let _ = append_runtime_event(&app, "app_exit_requested", &details);
    quick_memo::request_exit(&app, &reason);
}

fn main() {
    let args = std::env::args_os().skip(1).collect::<Vec<_>>();
    if let Some(result)=desktop_launch::run_check_if_requested(&args){if let Err(error)=&result{eprintln!("{error}");}std::process::exit(if result.is_ok(){0}else{2});}
    if let Some(result)=process_supervisor::run_if_requested(&args){std::process::exit(if result.is_ok(){0}else{2});}
    if let Some(result)=secondary_windows::run_check_if_requested(&args){std::process::exit(if result.is_ok(){0}else{2});}
    if let Some(result)=update_install::run_if_requested(&args){std::process::exit(if result.is_ok(){0}else{2});}
    if let Some(result) = package_validation::run_if_requested(&args) {
        match result {
            Ok(()) => std::process::exit(0),
            Err(error) => {
                eprintln!("Daybridge package validation failed: {error}");
                std::process::exit(2);
            }
        }
    }
    let role = if cfg!(debug_assertions) {
        startup_identity::LaunchRole::Standalone
    } else {
        let current = std::env::current_exe().expect("Daybridge executable path");
        let installed = startup_identity::installed_executable();
        startup_identity::launch_role(&current, installed.as_deref())
    };
    let ensure_running = args == [std::ffi::OsString::from(startup_schedule::ENSURE_RUNNING_ARG)];
    if let startup_identity::LaunchRole::Redirect(ref installed) = role {
        let mut command = Command::new(installed);
        if ensure_running { command.arg(startup_schedule::ENSURE_RUNNING_ARG); }
        match command.spawn() {
            Ok(_) => return,
            Err(error) => { eprintln!("Daybridge 설치본 실행 실패: {error}"); std::process::exit(2); }
        }
    }
    if role == startup_identity::LaunchRole::Unavailable {
        eprintln!("Daybridge 설치본을 확인할 수 없습니다. 설치된 Daybridge를 복구해 주세요.");
        std::process::exit(2);
    }
    let should_dispatch = || {
        if !ensure_running { return true; }
        if startup_identity::is_application_running() {
            return false;
        }
        std::env::var_os("APPDATA").map(PathBuf::from).is_some_and(|app_data| {
            let marker = app_data.join("com.daybridge.widget").join(EXPLICIT_EXIT_MARKER_FILE);
            !startup_schedule::explicit_exit_requested(&marker, startup_schedule::current_session_fingerprint())
        })
    };
    if role == startup_identity::LaunchRole::Installed && !should_dispatch() {
        return;
    }
    if let Err(error)=runtime_location::initialize(){
        process_lifecycle::bootstrap_event("runtime_location_failed",json!({"error":error}));
        std::process::exit(2);
    }
    // Start-menu, installer and terminal launches all go through Explorer once.
    // The persistent UI and its guardian must never inherit a launcher's job.
    if role == startup_identity::LaunchRole::Installed && (args.is_empty() || ensure_running) {
        let executable = std::env::current_exe().expect("Daybridge executable path");
        process_lifecycle::bootstrap_event("desktop_launch_requested",json!({"version":env!("CARGO_PKG_VERSION"),"ensureRunning":ensure_running}));
        match desktop_launch::retry_startup_dispatch(
            should_dispatch,
            || desktop_launch::launch(&executable, "--desktop-ui"),
            || thread::sleep(Duration::from_secs(2)),
        ) {
            Ok(Some(attempt)) => {
                process_lifecycle::bootstrap_event("desktop_launch_dispatched",json!({"attempt":attempt,"ensureRunning":ensure_running}));
                return;
            }
            Ok(None) => return,
            Err(error) => {
                process_lifecycle::bootstrap_event("desktop_launch_failed",json!({"error":error,"attempts":desktop_launch::STARTUP_ATTEMPTS,"ensureRunning":ensure_running}));
                eprintln!("Daybridge 독립 실행 실패: {error}");
                std::process::exit(2);
            }
        }
    }
    let desktop_ui=args == [std::ffi::OsString::from("--desktop-ui")];
    let desktop_update=args.len()==3 && args[0]=="--desktop-ui" && args[1]=="--update-plan" && Path::new(&args[2]).is_absolute();
    if role == startup_identity::LaunchRole::Installed && !desktop_ui && !desktop_update {
        eprintln!("Daybridge 실행 인자를 확인해 주세요.");
        std::process::exit(2);
    }
    if desktop_update { std::env::set_var("DAYBRIDGE_UPDATE_PLAN", &args[2]); }
    let _instance = match startup_identity::acquire_instance() {
        Ok(Some(guard)) => guard,
        Ok(None) => {
            process_lifecycle::bootstrap_event(
                "instance_already_running",
                json!({ "debug": cfg!(debug_assertions) }),
            );
            return;
        }
        Err(error) => { eprintln!("{error}"); std::process::exit(2); }
    };
    let installed_launch = role == startup_identity::LaunchRole::Installed;
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(quick_memo::MemoStore::default())
        .manage(overlay_recovery::Settings::default())
        .setup(move |app| {
            app.manage(memo_hotkey::MemoHotkey::start(app.handle().clone()));
            clear_explicit_exit_marker(app.handle());
            let process = app.path().app_data_dir().map_err(|e|e.to_string()).and_then(|directory|process_lifecycle::publish(&directory,"ui"));
            let _ = append_runtime_event(
                app.handle(),
                "app_started",
                &json!({ "debug": cfg!(debug_assertions), "revision": env!("DAYBRIDGE_BUILD_REVISION"), "version":env!("CARGO_PKG_VERSION"), "startupOwner": installed_launch, "process":process.as_ref().ok(), "processIdentityError":process.as_ref().err() }).to_string(),
            );
            // Only the packaged application registers itself. Development
            // builds depend on the local Vite server and must not become a
            // stale Windows startup entry after a reboot.
            if installed_launch {
                if let Err(error) = configure_windows_startup(app.handle()) {
                    eprintln!("Daybridge 자동 시작 등록 실패: {error}");
                    let _ = append_runtime_event(
                        app.handle(),
                        "startup_registration_error",
                        &json!({ "error": error.to_string() }).to_string(),
                    );
                }
                if let Err(error) = start_process_keep_alive(app.handle()) {
                    eprintln!("Daybridge 프로세스 감시자 시작 실패: {error}");
                    let _ = append_runtime_event(
                        app.handle(),
                        "process_watchdog_start_error",
                        &json!({ "error": error.to_string() }).to_string(),
                    );
                }
            }
            // The widget and its local HTTP bridge are separate processes. Start
            // the bundled runtime (or debug checkout) when the app launches so a
            // Windows login cannot leave a visible but disconnected widget.
            if let Err(error) = bridge_manager::start_local_bridge(app.handle(), true) {
                eprintln!("Daybridge 로컬 브리지 자동 시작 실패: {error}");
                let _ = append_runtime_event(
                    app.handle(),
                    "bridge_autostart_failed",
                    &json!({ "error": error }).to_string(),
                );
            }
            bridge_manager::mark_initialization_finished();
            bridge_manager::start_local_bridge_watchdog(app.handle().clone());
            if let Some(window) = app.get_webview_window("overlay") {
                let _ = window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)));
                if let Err(error) = prepare_overlay_canvas(app.handle(), &window) {
                    let _ = append_runtime_event(
                        app.handle(),
                        "overlay_canvas_prepare_error",
                        &json!({ "error": error }).to_string(),
                    );
                }
            }
            if let Some(window) = app.get_webview_window("dashboard") {
                if let Err(error) = apply_taskbar_exclusion_style(&window) {
                    let _ = append_runtime_event(
                        app.handle(),
                        "dashboard_taskbar_style_error",
                        &json!({ "error": error }).to_string(),
                    );
                }
            }
            match app_data_file(app.handle(), overlay_recovery::FILE_NAME).and_then(|path| overlay_recovery::Config::load(&path)) {
                Ok(config) => *app.state::<overlay_recovery::Settings>().0.lock().unwrap() = config,
                Err(error) => { let _ = append_runtime_event(app.handle(), "overlay_recovery_settings_load_error", &json!({"error":error}).to_string()); }
            }
            let initial_recovery_config = *app.state::<overlay_recovery::Settings>().0.lock().unwrap();
            if overlay_recovery::is_currently_outside_work_hours(initial_recovery_config) {
                if let Some(window) = app.get_webview_window("overlay") {
                    let _ = window.hide();
                }
                AUTO_HIDDEN_OFF_HOURS.store(true, Ordering::Relaxed);
                let _ = append_runtime_event(
                    app.handle(),
                    "overlay_hidden_outside_work_hours",
                    &json!({
                        "source": "app_setup",
                        "workStart": overlay_recovery::format_hhmm(initial_recovery_config.work_start_minutes),
                        "workEnd": overlay_recovery::format_hhmm(initial_recovery_config.work_end_minutes),
                    })
                    .to_string(),
                );
            } else {
                let _ = ensure_overlay_visible(app.handle(), "app_setup");
            }
            if let Some(window) = app.get_webview_window("overlay") {
                if let Err(error) = remove_overlay_window_chrome(app.handle(), &window) {
                    let _ = append_runtime_event(
                        app.handle(),
                        "overlay_window_chrome_remove_error",
                        &json!({ "error": error }).to_string(),
                    );
                }
            }
            start_overlay_visibility_watchdog(app.handle().clone());
            let show = MenuItem::with_id(app, "show", "Daybridge 열기", true, None::<&str>)?;
            let show_overlay_item =
                MenuItem::with_id(app, "show_overlay", "위젯 다시 표시", true, None::<&str>)?;
            let hide = MenuItem::with_id(app, "hide", "숨기기", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
            let memo = MenuItem::with_id(app, "memo", "메모 열기 (Ctrl+D)", true, None::<&str>)?;
            let archive = MenuItem::with_id(app, "memo_archive", "메모 보관함", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&memo, &archive, &show, &show_overlay_item, &hide, &quit])?;

            TrayIconBuilder::with_id("daybridge-tray")
                .icon(
                    app.default_window_icon()
                        .expect("missing Daybridge icon")
                        .clone(),
                )
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "memo" => { let _ = quick_memo::show(app); }
                    "memo_archive" => { let _ = quick_memo::open_archive(app); }
                    "show" => {
                        let _ = show_dashboard(app);
                    }
                    "show_overlay" => {
                        MANUAL_SHOW_OVERRIDE.store(true, Ordering::Relaxed);
                        AUTO_HIDDEN_OFF_HOURS.store(false, Ordering::Relaxed);
                        let _ = ensure_overlay_visible(app, "tray_menu");
                    }
                    "hide" => {
                        if let Some(window) = app.get_webview_window("dashboard") {
                            let _ = window.hide();
                        }
                    }
                    "quit" => {
                        let _ = append_runtime_event(app, "tray_quit_requested", "{}");
                        quick_memo::request_exit(app, "tray_quit");
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let _ = show_dashboard(&tray.app_handle());
                    }
                })
                .build(app)?;

            if installed_launch { automatic_update::start(app.handle().clone()); }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            quick_memo::open_quick_memo,
            quick_memo::begin_memo_session,
            quick_memo::save_memo_draft,
            quick_memo::finalize_memo_session,
            quick_memo::hide_quick_memo,
            quick_memo::open_memo_archive_directory,
            memo_archive::list_memo_archives,
            memo_archive::read_memo_archive,
            memo_archive::export_memo_archive,
            memo_archive::delete_memo_archive,
            memo_archive::close_memo_archive,
            quick_memo::complete_memo_exit,
            memo_hotkey::memo_shortcut_status,
            open_dashboard,
            open_dashboard_settings,
            open_daybridge_data_directory,
            open_task_path,
            show_overlay,
            get_overlay_position,
            save_overlay_position,
            set_overlay_interaction_region,
            set_overlay_settings_mode,
            get_overlay_recovery_settings,
            set_overlay_recovery_settings,
            record_runtime_event,
            bridge_manager::wait_for_initial_bridge,
            bridge_manager::ensure_local_bridge,
            exit_app
        ])
        .on_window_event(|window, event| {
            if window.label() == "overlay" {
                if let WindowEvent::Moved(position) = event {
                    // Native move events are the durable source of truth. This
                    // also captures arbitrary drag positions, not just corner snaps.
                    let _ = persist_overlay_position(&window.app_handle(), position.x, position.y);
                }
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "archive" {
                    api.prevent_close();
                    let _ = window.emit("memo-close-request", json!({"exit":false}));
                    return;
                }
                let _ = append_runtime_event(
                    &window.app_handle(),
                    "window_close_requested",
                    &json!({ "window": window.label() }).to_string(),
                );
                api.prevent_close();
                let app = window.app_handle();
                if window.label() == "dashboard" {
                    if let Some(release)=app.get_webview_window("dashboard") {
                        tauri::async_runtime::spawn(async move { let _=secondary_windows::release(release).await; });
                    }
                    return;
                }
                if window.label() == "archive" { let _ = app.emit("memo-archive-visibility", false); }
                // Window dismissal must leave the tray and global memo shortcut alive.
                // Only an explicit quit action ends the background application.
                match window.hide() {
                    Ok(()) => { let _ = append_runtime_event(&app, "window_close_requested_hidden", &json!({ "window": window.label() }).to_string()); }
                    Err(_) => { let _ = append_runtime_event(&app, "window_close_hide_failed", &json!({ "window": window.label() }).to_string()); }
                }
            }
            if let WindowEvent::Destroyed = event {
                if window.label()=="dashboard" { SETTINGS_MODAL_OPEN.store(false,Ordering::Relaxed); }
                if window.label()=="archive" { let _=window.app_handle().emit("memo-archive-visibility",false); }
                let _ = append_runtime_event(
                    &window.app_handle(),
                    "window_destroyed",
                    &json!({ "window": window.label() }).to_string(),
                );
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to build Daybridge")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                let _=append_runtime_event(app,"app_event_loop_exited",&json!({"pid":std::process::id(),"explicitExit":app_data_file(app,EXPLICIT_EXIT_MARKER_FILE).is_ok_and(|p|p.exists())}).to_string());
                app.state::<memo_hotkey::MemoHotkey>().stop();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::position_is_outside_work_area;

    #[test]
    fn concurrent_native_events_remain_complete_json_lines() {
        let root = std::env::temp_dir().join(format!("daybridge-native-log-{}-{}", std::process::id(), super::SystemTime::now().duration_since(super::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("events.ndjson");
        std::thread::scope(|scope| {
            for worker in 0..4 {
                let path = &path;
                scope.spawn(move || {
                    for sequence in 0..25 {
                        super::write_runtime_record(path, &serde_json::json!({"worker":worker,"sequence":sequence})).unwrap();
                    }
                });
            }
        });
        let text = std::fs::read_to_string(&path).unwrap();
        let records: std::collections::HashSet<_> = text.lines().map(|line| {
            let value: serde_json::Value = serde_json::from_str(line).unwrap();
            (value["worker"].as_u64().unwrap(), value["sequence"].as_u64().unwrap())
        }).collect();
        assert_eq!(text.lines().count(), 100);
        assert_eq!(records.len(), 100);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(root).unwrap();
    }

    #[test]
    fn keeps_an_overlay_inside_the_current_work_area() {
        assert!(!position_is_outside_work_area(
            (1632, 976),
            (288, 64),
            (0, 0),
            (1920, 1040),
        ));
    }

    #[test]
    fn detects_an_overlay_lost_after_a_monitor_layout_change() {
        assert!(position_is_outside_work_area(
            (2400, 976),
            (288, 64),
            (0, 0),
            (1920, 1040),
        ));
    }

    #[test]
    fn task_launch_path_requires_existing_absolute_path() {
        assert!(super::validate_task_launch_path("").is_err());
        assert!(super::validate_task_launch_path("relative\\file.txt").is_err());
        assert!(super::validate_task_launch_path("C:\\nonexistent_daybridge_path_xyz_999.txt").is_err());
        let existing = std::env::temp_dir();
        let quoted = format!("\"{}\"", existing.display());
        assert_eq!(super::validate_task_launch_path(&quoted).unwrap(), existing);
    }

    #[test]
    fn overlay_region_bounds_stay_compact_until_settings_open() {
        assert_eq!(super::overlay_region_bounds(false), (288, 520));
        assert_eq!(super::overlay_region_bounds(true), (720, 680));
    }

}
