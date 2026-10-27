use std::{collections::BTreeMap, sync::Mutex, time::{Duration, Instant}};
use tauri::{Manager, WebviewWindow, WebviewWindowBuilder};

// Every caller runs on a worker: the UI thread must remain free while WebView2
// creates or destroys a controller. Serialize rapid close/reopen requests too.
static GATE: Mutex<()> = Mutex::new(());
static BOUNDS: Mutex<BTreeMap<String,(tauri::PhysicalSize<u32>,tauri::PhysicalPosition<i32>)>> = Mutex::new(BTreeMap::new());
fn secondary(label: &str) -> bool { matches!(label, "archive" | "dashboard") }
fn log(app: &tauri::AppHandle, event: &str, label: &str) {
    if app.config().identifier == "com.daybridge.window-check" { return; }
    let _ = super::append_runtime_event(app, event, &serde_json::json!({"window":label}).to_string());
}
pub fn get_or_create(app: &tauri::AppHandle, label: &str) -> Result<WebviewWindow, String> {
    if !secondary(label) { return Err("secondary_window_denied".into()); }
    let _guard = GATE.lock().map_err(|_| "window_busy")?;
    if let Some(window) = app.get_webview_window(label) { return Ok(window); }
    let config = app.config().app.windows.iter().find(|config| config.label == label).ok_or("window_config_missing")?;
    let window = WebviewWindowBuilder::from_config(app, config).map_err(|_| "window_create_failed")?.build().map_err(|_| "window_create_failed")?;
    if let Some((size,position))=BOUNDS.lock().map_err(|_|"window_busy")?.get(label).copied() {
        let _=window.set_size(size);let _=window.set_position(position);
    }
    if app.config().identifier != "com.daybridge.window-check" {
        if super::apply_taskbar_exclusion_style(&window).is_err() {log(app,"secondary_window_taskbar_style_error",label);}
    }
    log(app, "secondary_window_created", label);
    Ok(window)
}
pub fn release_now(window: WebviewWindow) -> Result<(), String> {
    if !secondary(window.label()) { return Err("secondary_window_denied".into()); }
    let _guard = GATE.lock().map_err(|_| "window_busy")?;
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    if let (Ok(size),Ok(position))=(window.inner_size(),window.outer_position()) {
        if let Ok(mut bounds)=BOUNDS.lock(){bounds.insert(label.clone(),(size,position));}
    }
    window.destroy().map_err(|_| "window_release_failed")?;
    let deadline = Instant::now() + Duration::from_secs(2);
    while app.get_webview_window(&label).is_some() {
        if Instant::now() >= deadline { return Err("window_release_pending".into()); }
        std::thread::sleep(Duration::from_millis(5));
    }
    log(&app, "secondary_window_released", &label);
    Ok(())
}
pub async fn release(window: WebviewWindow) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || release_now(window)).await.map_err(|_| "window_release_failed")?
}

// An owned, hidden native fixture exercises the real WebView2 lifecycle without
// startup registration, bridge traffic, hotkeys, user data or a visible window.
pub fn run_check_if_requested(args: &[std::ffi::OsString]) -> Option<Result<(), String>> {
    if args.first().and_then(|a|a.to_str())!=Some("--validate-window-lifecycle") { return None; }
    Some(run_check(args))
}
fn run_check(args: &[std::ffi::OsString]) -> Result<(), String> {
    use std::{fs, path::PathBuf};
    if args.len()!=3 { return Err("Invalid lifecycle fixture arguments".into()); }
    let token=args[2].to_str().ok_or("Invalid fixture token")?;
    let root=PathBuf::from(&args[1]);
    let temp=std::env::temp_dir().canonicalize().map_err(|e|e.to_string())?;
    if token.len()!=32 || !token.bytes().all(|b|b.is_ascii_hexdigit()) || !root.is_absolute()
        || root.parent().and_then(|p|p.canonicalize().ok()).as_ref()!=Some(&temp)
        || root.file_name().and_then(|s|s.to_str())!=Some(format!("daybridge-window-check-{token}").as_str()) {
        return Err("Lifecycle fixture must be an owned new temporary child".into());
    }
    fs::create_dir(&root).map_err(|e|e.to_string())?;
    fs::write(root.join("owner.json"),serde_json::json!({"token":token}).to_string()).map_err(|e|e.to_string())?;
    let html=root.join("fixture.html");
    fs::write(&html,"<!doctype html><title>Hidden lifecycle fixture</title><p>fixture</p>").map_err(|e|e.to_string())?;
    let mut context=tauri::generate_context!();
    context.config_mut().identifier="com.daybridge.window-check".into();
    for window in &mut context.config_mut().app.windows {
        window.create=false;window.visible=false;window.always_on_top=false;
        window.url=tauri::WebviewUrl::External(tauri::Url::from_file_path(&html).map_err(|_|"Fixture URL failed")?);
        window.data_directory=Some(root.join("webview"));
    }
    let output=root.join("result.json");
    tauri::Builder::default().setup(move |app| {
        let app=app.handle().clone();
        std::thread::spawn(move || {
            let result=(|| -> Result<(),String> {
                if !app.webview_windows().is_empty() {return Err("Fixture started with eager windows".into());}
                for _ in 0..3 {
                    for label in ["archive","dashboard"] {
                        let window=get_or_create(&app,label)?;
                        if window.is_visible().map_err(|e|e.to_string())? {return Err("Fixture became visible".into());}
                        if get_or_create(&app,label)?.label()!=label {return Err("Window reuse failed".into());}
                    }
                    if app.webview_windows().len()!=2 {return Err("Unexpected window count".into());}
                    for label in ["archive","dashboard"] {release_now(app.get_webview_window(label).ok_or("Missing fixture window")?)?;}
                    if !app.webview_windows().is_empty() {return Err("Window release did not complete".into());}
                }
                Ok(())
            })();
            let _=fs::write(&output,serde_json::json!({"success":result.is_ok(),"cycles":3,"createdAndReleased":6,"error":result.err(),"startupRegistrationTouched":false,"userDataTouched":false}).to_string());
            app.exit(if fs::read(&output).ok().and_then(|bytes|serde_json::from_slice::<serde_json::Value>(&bytes).ok()).is_some_and(|v|v["success"]==true){0}else{2});
        });
        Ok(())
    }).build(context).map_err(|e|e.to_string())?.run(|_,event| {
        if let tauri::RunEvent::ExitRequested{code:None,api,..}=event {api.prevent_exit();}
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_persistent_widget_can_never_be_released_as_a_secondary_window() {
        assert!(!secondary("overlay")); assert!(!secondary("memo"));
        assert!(secondary("archive")); assert!(secondary("dashboard"));
    }
}
