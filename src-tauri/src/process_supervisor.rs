use std::{path::{Path, PathBuf}, time::Duration};

#[derive(Debug, PartialEq)]
enum Action { Wait, Relaunch, Stop(&'static str) }
#[derive(Default)]
struct Policy { misses: u8 }
impl Policy {
    fn tick(&mut self, owner: Option<bool>, explicit_exit: Option<bool>, running: Option<bool>) -> Action {
        if explicit_exit == Some(true) { return Action::Stop("explicit_exit"); }
        if owner == Some(false) { return Action::Stop("startup_owner_changed"); }
        if owner != Some(true) || explicit_exit != Some(false) || running != Some(false) { self.misses=0; return Action::Wait; }
        self.misses+=1;
        if self.misses < 3 { Action::Wait } else { self.misses=0; Action::Relaunch }
    }
}

#[cfg(windows)]
mod native {
    use super::*;
    use crate::startup_schedule::{current_session_fingerprint, read_exit_marker};
    use windows::{core::{PCWSTR, w}, Win32::{Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, ERROR_FILE_NOT_FOUND, HANDLE}, System::Threading::{CreateMutexW, OpenMutexW, SYNCHRONIZATION_ACCESS_RIGHTS}}};
    struct Handle(HANDLE);
    impl Drop for Handle { fn drop(&mut self) { unsafe { let _=CloseHandle(self.0); } } }
    fn singleton(name: PCWSTR) -> Result<Option<Handle>,String> {
        let handle=Handle(unsafe { CreateMutexW(None,false,name) }.map_err(|_|"supervisor_lock_failed")?);
        if unsafe { GetLastError() }==ERROR_ALREADY_EXISTS {Ok(None)} else {Ok(Some(handle))}
    }
    // The application owns this kernel object for its entire lifetime. Opening
    // it is a read-only liveness probe; the supervisor never acquires its lock.
    fn application_running(name: PCWSTR) -> Result<bool,String> {
        match unsafe { OpenMutexW(SYNCHRONIZATION_ACCESS_RIGHTS(0x00100000),false,name) } {
            Ok(handle)=>{drop(Handle(handle));Ok(true)}
            Err(_) if unsafe {GetLastError()}==ERROR_FILE_NOT_FOUND=>Ok(false),
            Err(_)=>Err("application_probe_failed".into()),
        }
    }
    fn registered_owner(exe:&Path) -> Result<bool,String> {
        use winreg::{RegKey,enums::HKEY_CURRENT_USER};
        let key=RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run").map_err(|_|"startup_read_failed")?;
        match key.get_value::<String,_>(super::super::WINDOWS_STARTUP_VALUE) {
            Ok(value)=>Ok(value.eq_ignore_ascii_case(&format!("\"{}\"",exe.display()))),
            Err(error) if error.kind()==std::io::ErrorKind::NotFound=>Ok(false),
            Err(_)=>Err("startup_read_failed".into()),
        }
    }
    fn event(path:&Path, name:&str, details:serde_json::Value) {
        use std::io::Write;
        let now=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis();
        let record=serde_json::json!({"schemaVersion":1,"occurredAtUnixMs":now,"event":name,"source":"keep_alive","details":details});
        if let Some(parent)=path.parent(){let _=std::fs::create_dir_all(parent);}
        if let Ok(mut file)=std::fs::OpenOptions::new().create(true).append(true).open(path) {let _=writeln!(file,"{record}");let _=file.sync_data();}
    }
    pub fn start_monitor(app:tauri::AppHandle)->Result<(),String> {
        use tauri::Manager;
        let executable=std::env::current_exe().map_err(|_|"supervisor_executable_missing")?;
        let directory=app.path().app_data_dir().map_err(|_|"supervisor_data_missing")?;
        std::thread::spawn(move || {
            let marker=directory.join(super::super::EXPLICIT_EXIT_MARKER_FILE);
            let exit_requested = || read_exit_marker(&marker, current_session_fingerprint()).ok();
            let mut witness:Option<super::super::process_lifecycle::Witness>=None;
            let mut last_launch:Option<std::time::Instant>=None;
            let mut last_error:Option<String>=None;
            loop {
                match exit_requested() {
                    Some(true) => return,
                    None => { std::thread::sleep(Duration::from_secs(3)); continue; }
                    Some(false) => {}
                }
                match registered_owner(&executable) {
                    Ok(true)=>{},
                    Ok(false)=>{let _=super::super::append_runtime_event(&app,"process_watchdog_monitor_stopped",&serde_json::json!({"reason":"startup_owner_changed"}).to_string());return;}
                    Err(error)=>{
                        if last_error.as_ref()!=Some(&error){let _=super::super::append_runtime_event(&app,"process_watchdog_probe_error",&serde_json::json!({"error":error}).to_string());}
                        last_error=Some(error);std::thread::sleep(Duration::from_secs(3));continue;
                    }
                }
                if let Some(peer)=witness.as_ref() {
                    if let Some(code)=peer.exit_code() {
                        let _=super::super::append_runtime_event(&app,"supervisor_process_exited",&serde_json::json!({"pid":peer.pid,"exitCode":code,"unexpected":exit_requested().map(|exit| !exit)}).to_string());
                        witness=None;
                    }
                }
                match application_running(w!("Local\\DaybridgeWidgetKeepAlive")) {
                    Ok(true)=>{last_error=None;if witness.is_none(){witness=super::super::process_lifecycle::Witness::open(&directory,"supervisor",&executable);}}
                    Ok(false) if last_launch.map_or(true,|time|time.elapsed()>=Duration::from_secs(15))=>{
                        if exit_requested()!=Some(false){continue;}
                        last_launch=Some(std::time::Instant::now());
                        let result=super::super::desktop_launch::launch(&executable,"--process-supervisor");
                        let _=super::super::append_runtime_event(&app,"process_watchdog_launch_requested",&serde_json::json!({"mechanism":"desktop_shell","success":result.is_ok(),"error":result.err()}).to_string());
                    }
                    Err(error) if last_error.as_ref()!=Some(&error)=>{let _=super::super::append_runtime_event(&app,"process_watchdog_probe_error",&serde_json::json!({"error":error}).to_string());last_error=Some(error);}
                    _=>{}
                }
                std::thread::sleep(Duration::from_secs(3));
            }
        });
        Ok(())
    }
    pub fn run() -> Result<(),String> {
        let exe=std::env::current_exe().map_err(|_|"supervisor_executable_missing")?;
        let installed=super::super::startup_identity::installed_executable().ok_or("supervisor_installation_missing")?;
        if super::super::startup_identity::launch_role(&exe,Some(&installed))!=super::super::startup_identity::LaunchRole::Installed {return Err("supervisor_not_installed".into());}
        let Some(_guard)=singleton(w!("Local\\DaybridgeWidgetKeepAlive"))? else {return Ok(());};
        let data=PathBuf::from(std::env::var_os("APPDATA").ok_or("supervisor_data_missing")?).join("com.daybridge.widget");
        let marker=data.join(super::super::EXPLICIT_EXIT_MARKER_FILE);
        let exit_requested = || read_exit_marker(&marker, current_session_fingerprint()).ok();
        let log=data.join("logs/keep-alive-events.ndjson");
        let mut policy=Policy::default();
        let mut probe_failed=false;
        let identity=super::super::process_lifecycle::publish(&data,"supervisor");
        event(&log,"process_watchdog_started",serde_json::json!({"implementation":"desktop_shell","intervalSeconds":3,"process":identity.as_ref().ok(),"identityError":identity.as_ref().err()}));
        let mut witness:Option<super::super::process_lifecycle::Witness>=None;
        let mut heartbeat=std::time::Instant::now();
        loop {
            if let Some(peer)=witness.as_ref() {
                if let Some(code)=peer.exit_code(){event(&log,"app_process_exited",serde_json::json!({"pid":peer.pid,"exitCode":code,"unexpected":exit_requested().map(|exit| !exit)}));witness=None;}
            }
            let owner=registered_owner(&exe);
            let running=application_running(w!("Local\\DaybridgeWidgetApplication"));
            if running==Ok(true)&&witness.is_none(){witness=super::super::process_lifecycle::Witness::open(&data,"ui",&exe);}
            if heartbeat.elapsed()>=Duration::from_secs(60){event(&log,"process_watchdog_heartbeat",serde_json::json!({"pid":std::process::id(),"uiPid":witness.as_ref().map(|p|p.pid),"applicationRunning":running.as_ref().ok()}));heartbeat=std::time::Instant::now();}
            let failed=owner.is_err() || running.is_err();
            if failed && !probe_failed {event(&log,"process_watchdog_query_error",serde_json::json!({"error":"liveness_or_owner_probe_failed"}));}
            probe_failed=failed;
            match policy.tick(owner.ok(),exit_requested(),running.ok()) {
                Action::Stop(reason)=>{event(&log,"process_watchdog_stopped",serde_json::json!({"reason":reason}));return Ok(());}
                Action::Relaunch=>{
                    // Recheck immediately before spawning so an intentional exit
                    // or ownership change cannot race the three-miss delay.
                    if exit_requested()!=Some(false) || registered_owner(&exe)!=Ok(true) {continue;}
                    if application_running(w!("Local\\DaybridgeWidgetApplication"))!=Ok(false) {continue;}
                    event(&log,"process_relaunch_requested",serde_json::json!({"reason":"widget_process_missing","consecutiveMisses":3,"mechanism":"desktop_shell"}));
                    match super::super::desktop_launch::launch(&exe,"--desktop-ui") {
                        Ok(())=>event(&log,"process_relaunch_started",serde_json::json!({"mechanism":"desktop_shell"})),
                        Err(error)=>event(&log,"process_relaunch_error",serde_json::json!({"error":error})),
                    }
                }
                Action::Wait=>{}
            }
            std::thread::sleep(Duration::from_secs(3));
        }
    }
    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn kernel_liveness_does_not_count_the_supervisor_and_disappears_after_exit() {
            let name=format!("Local\\DaybridgeSupervisorTest-{}",std::process::id()).encode_utf16().chain(Some(0)).collect::<Vec<_>>();
            let name=PCWSTR(name.as_ptr());
            assert_eq!(application_running(name),Ok(false));
            let guard=singleton(name).unwrap().unwrap();
            assert_eq!(application_running(name),Ok(true));
            assert!(singleton(name).unwrap().is_none());
            drop(guard);
            assert_eq!(application_running(name),Ok(false));
        }
    }
}

#[cfg(windows)]
pub use native::start_monitor;

pub fn run_if_requested(args:&[std::ffi::OsString])->Option<Result<(),String>> {
    if args.first().and_then(|s|s.to_str())!=Some("--process-supervisor"){return None;}
    if args.len()!=1{return Some(Err("invalid_supervisor_arguments".into()));}
    #[cfg(windows)] {Some(native::run())}
    #[cfg(not(windows))] {Some(Ok(()))}
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn relaunch_requires_three_consecutive_confirmed_misses() {
        let mut p=Policy::default();
        assert_eq!(p.tick(Some(true),Some(false),Some(false)),Action::Wait);
        assert_eq!(p.tick(Some(true),Some(false),Some(false)),Action::Wait);
        assert_eq!(p.tick(Some(true),Some(false),None),Action::Wait);
        assert_eq!(p.tick(Some(true),Some(false),Some(false)),Action::Wait);
        assert_eq!(p.tick(Some(true),Some(false),Some(false)),Action::Wait);
        assert_eq!(p.tick(Some(true),Some(false),Some(false)),Action::Relaunch);
        assert_eq!(p.tick(Some(true),Some(false),Some(true)),Action::Wait);
    }
    #[test]
    fn explicit_exit_and_changed_owner_never_relaunch() {
        for (owner,exit,reason) in [(Some(true),true,"explicit_exit"),(Some(false),false,"startup_owner_changed")] {
            let mut p=Policy::default();
            for _ in 0..5{assert_eq!(p.tick(owner,Some(exit),Some(false)),Action::Stop(reason));}
        }
    }
    #[cfg(windows)]
    #[test]
    fn a_real_sharing_violation_pauses_watchdog_until_the_marker_can_be_read() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = std::env::temp_dir().join(format!("daybridge-watchdog-share-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let marker = root.join("explicit-exit.flag");
        let fingerprint = (10_000, 3);
        let read = || crate::startup_schedule::read_exit_marker(&marker, fingerprint).ok();
        let mut policy = Policy::default();
        assert_eq!(policy.tick(Some(true), read(), Some(false)), Action::Wait);
        assert_eq!(policy.tick(Some(true), read(), Some(false)), Action::Wait);
        let exclusive = std::fs::OpenOptions::new().write(true).create_new(true)
            .share_mode(0).open(&marker).unwrap();
        assert_eq!(read(), None);
        assert_eq!(policy.tick(Some(true), read(), Some(false)), Action::Wait);
        drop(exclusive);
        assert_eq!(policy.tick(Some(true), read(), Some(false)), Action::Stop("explicit_exit"));
        std::fs::remove_file(&marker).unwrap();
        assert_eq!(policy.tick(Some(true), read(), Some(false)), Action::Wait);
        assert_eq!(policy.tick(Some(true), read(), Some(false)), Action::Wait);
        assert_eq!(policy.tick(Some(true), read(), Some(false)), Action::Relaunch);
        std::fs::remove_dir(root).unwrap();
    }

    #[test]
    fn failed_owner_probe_does_not_launch_and_resets_misses() {
        let mut p=Policy::default();
        p.tick(Some(true),Some(false),Some(false));p.tick(Some(true),Some(false),Some(false));
        assert_eq!(p.tick(None,Some(false),Some(false)),Action::Wait);
        assert_eq!(p.tick(Some(true),Some(false),Some(false)),Action::Wait);
    }
}
