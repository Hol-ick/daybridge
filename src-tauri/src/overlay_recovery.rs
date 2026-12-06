use serde_json::{json, Value};
use std::{path::Path, sync::Mutex};

pub const FILE_NAME: &str = "overlay-recovery.json";

pub const DEFAULT_WORK_START_MINUTES: u16 = 9 * 60;
pub const DEFAULT_WORK_END_MINUTES: u16 = 18 * 60;

pub fn parse_hhmm(value: &str) -> Option<u16> {
    let trimmed = value.trim();
    let (h_str, m_str) = trimmed.split_once(':')?;
    if h_str.len() != 2 || m_str.len() != 2 { return None; }
    let hour: u16 = h_str.parse().ok()?;
    let minute: u16 = m_str.parse().ok()?;
    if hour > 23 || minute > 59 { return None; }
    Some(hour * 60 + minute)
}

pub fn format_hhmm(minutes: u16) -> String {
    let clamped = minutes.min(23 * 60 + 59);
    format!("{:02}:{:02}", clamped / 60, clamped % 60)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Config {
    pub enabled: bool,
    pub delay_seconds: u64,
    pub hide_outside_work_hours: bool,
    pub work_start_minutes: u16,
    pub work_end_minutes: u16,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            enabled: true,
            delay_seconds: 10,
            hide_outside_work_hours: true,
            work_start_minutes: DEFAULT_WORK_START_MINUTES,
            work_end_minutes: DEFAULT_WORK_END_MINUTES,
        }
    }
}
impl Config {
    pub fn from_json(value: &Value) -> Result<Self, String> {
        let enabled = value["enabled"].as_bool().ok_or("자동 전면 복구 설정을 확인해 주세요.")?;
        let delay_seconds = value["delaySeconds"].as_u64().filter(|n| (1..=300).contains(n))
            .ok_or("복구 대기는 1~300초로 입력해 주세요.")?;
        let hide_outside_work_hours = match value.get("hideOutsideWorkHours") {
            None | Some(Value::Null) => true,
            Some(v) => v.as_bool().ok_or("업무 외 시간 숨김 설정을 확인해 주세요.")?,
        };
        let work_start_minutes = match value.get("workStart") {
            None | Some(Value::Null) => DEFAULT_WORK_START_MINUTES,
            Some(v) => v.as_str().and_then(parse_hhmm).ok_or("근무 시작 시간을 확인해 주세요.")?,
        };
        let work_end_minutes = match value.get("workEnd") {
            None | Some(Value::Null) => DEFAULT_WORK_END_MINUTES,
            Some(v) => v.as_str().and_then(parse_hhmm).ok_or("근무 종료 시간을 확인해 주세요.")?,
        };
        if work_start_minutes >= work_end_minutes {
            return Err("근무 시작 시간은 종료 시간보다 빨라야 합니다.".into());
        }
        Ok(Self {
            enabled,
            delay_seconds,
            hide_outside_work_hours,
            work_start_minutes,
            work_end_minutes,
        })
    }
    pub fn json(self) -> Value {
        json!({
            "enabled": self.enabled,
            "delaySeconds": self.delay_seconds,
            "hideOutsideWorkHours": self.hide_outside_work_hours,
            "workStart": format_hhmm(self.work_start_minutes),
            "workEnd": format_hhmm(self.work_end_minutes),
        })
    }
    pub fn load(path: &Path) -> Result<Self, String> {
        match std::fs::read(path) {
            Ok(bytes) => Self::from_json(&serde_json::from_slice(&bytes).map_err(|_| "위젯 복구 설정을 읽지 못했습니다.")?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(_) => Err("위젯 복구 설정을 읽지 못했습니다.".into()),
        }
    }
}

/// Returns true when the overlay should stay hidden because the local clock is
/// outside configured weekday work hours (Saturday/Sunday or before work_start / at-or-after work_end).
pub fn is_outside_work_hours(config: Config, day_of_week: u16, hour: u16, minute: u16) -> bool {
    if !config.hide_outside_work_hours {
        return false;
    }
    // Windows SYSTEMTIME::wDayOfWeek: 0 = Sunday, 6 = Saturday.
    if day_of_week == 0 || day_of_week == 6 {
        return true;
    }
    let now_minutes = hour.saturating_mul(60).saturating_add(minute);
    now_minutes < config.work_start_minutes || now_minutes >= config.work_end_minutes
}

#[cfg(windows)]
pub fn is_currently_outside_work_hours(config: Config) -> bool {
    if !config.hide_outside_work_hours {
        return false;
    }
    use windows::Win32::System::SystemInformation::GetLocalTime;
    let local = unsafe { GetLocalTime() };
    is_outside_work_hours(config, local.wDayOfWeek, local.wHour, local.wMinute)
}

#[cfg(not(windows))]
pub fn is_currently_outside_work_hours(_config: Config) -> bool {
    false
}
#[derive(Default)]
pub struct Settings(pub Mutex<Config>);
impl Settings {
    pub fn save(&self, path: &Path, value: &Value) -> Result<Config, String> {
        let next = Config::from_json(value)?;
        let mut current = self.0.lock().map_err(|_| "위젯 복구 설정 잠금 오류")?;
        let parent = path.parent().ok_or("위젯 복구 설정 경로 오류")?;
        std::fs::create_dir_all(parent).map_err(|_| "위젯 복구 설정을 저장하지 못했습니다.")?;
        let temporary = path.with_extension("json.tmp");
        let result = (|| -> std::io::Result<()> {
            use std::io::Write;
            let mut file = std::fs::File::create(&temporary)?;
            file.write_all(next.json().to_string().as_bytes())?;
            file.sync_all()?;
            drop(file);
            std::fs::rename(&temporary, path)
        })();
        if result.is_err() { let _ = std::fs::remove_file(temporary); return Err("위젯 복구 설정을 저장하지 못했습니다.".into()); }
        *current = next;
        Ok(next)
    }
}

#[derive(Clone, Copy, Default, Debug)]
pub struct Observation {
    pub needs_repair: bool,
    pub blocked: bool,
    pub activity: (u32, usize),
}
#[derive(Default)]
pub struct Policy { pending_since: Option<u64>, config: Option<Config>, activity: Option<(u32, usize)>,
    last_diagnostic: Option<Value>, last_diagnostic_at: u64 }
impl Policy {
    pub fn diagnostic(&mut self, now_ms: u64, state: Value) -> Option<Value> {
        if self.last_diagnostic.as_ref() != Some(&state) || now_ms.saturating_sub(self.last_diagnostic_at) >= 60_000 {
            self.last_diagnostic = Some(state.clone()); self.last_diagnostic_at = now_ms; Some(state)
        } else { None }
    }
    pub fn tick(&mut self, now_ms: u64, config: Config, seen: Observation) -> bool {
        if self.config != Some(config) || self.activity != Some(seen.activity) {
            self.pending_since = None;
        }
        self.config = Some(config);
        self.activity = Some(seen.activity);
        if !config.enabled || !seen.needs_repair || seen.blocked {
            self.pending_since = None;
            return false;
        }
        let since = *self.pending_since.get_or_insert(now_ms);
        if now_ms.saturating_sub(since) < config.delay_seconds * 1000 { return false; }
        self.pending_since = None;
        true
    }
}

#[cfg(windows)]
pub mod native {
    use super::Observation;
    use windows::{core::BOOL, Win32::{Foundation::{HWND, LPARAM, RECT}, Graphics::{Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED}, Gdi::{GetWindowRgnBox, GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST}}, UI::{Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO}, WindowsAndMessaging::*}}};

    fn fullscreen_foreground(hwnd: HWND) -> bool {
        if hwnd.is_invalid() { return false; }
        let mut pid=0;
        unsafe { GetWindowThreadProcessId(hwnd,Some(&mut pid)); }
        if pid==std::process::id() { return false; }
        let mut rect=RECT::default();
        let mut monitor=MONITORINFO { cbSize:std::mem::size_of::<MONITORINFO>() as u32,..Default::default() };
        unsafe {
            if GetWindowRect(hwnd,&mut rect).is_err() || !GetMonitorInfoW(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&mut monitor).as_bool() { return false; }
        }
        rect.left<=monitor.rcMonitor.left && rect.top<=monitor.rcMonitor.top
            && rect.right>=monitor.rcMonitor.right && rect.bottom>=monitor.rcMonitor.bottom
    }

    fn intersects(a: RECT, b: RECT) -> bool {
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    }
    fn bounds(hwnd: HWND) -> Option<RECT> {
        let mut rect = RECT::default();
        unsafe { GetWindowRect(hwnd, &mut rect).ok()?; }
        let mut region = RECT::default();
        if unsafe { GetWindowRgnBox(hwnd, &mut region) }.0 >= 2 {
            rect = RECT { left: rect.left + region.left, top: rect.top + region.top,
                right: rect.left + region.right, bottom: rect.top + region.bottom };
        }
        Some(rect)
    }
    struct Scan { overlay: HWND, own_pid: u32, bounds: RECT, before_overlay: bool, blocked: bool, occluded: bool }
    unsafe extern "system" fn inspect(hwnd: HWND, context: LPARAM) -> BOOL {
        let scan = &mut *(context.0 as *mut Scan);
        if hwnd == scan.overlay { scan.before_overlay = false; return true.into(); }
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() { return true.into(); }
        let mut cloaked = 0u32;
        let _ = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, (&mut cloaked as *mut u32).cast(), 4);
        if cloaked != 0 { return true.into(); }
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if scan.before_overlay && pid != scan.own_pid && bounds(hwnd).is_some_and(|b| intersects(scan.bounds, b)) {
            scan.occluded = true;
            // Notifications and nonactivating/tool windows keep priority. Ordinary
            // application windows must not permanently prevent topmost repair.
            let notification_styles=(WS_EX_TOPMOST.0 | WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) as isize;
            if GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & notification_styles != 0 { scan.blocked = true; }
        }
        true.into()
    }
    fn scan(hwnd: HWND, own_pid: u32) -> Result<Scan, String> {
        let rect = bounds(hwnd).ok_or("위젯 영역을 확인하지 못했습니다.")?;
        let mut state = Scan { overlay: hwnd, own_pid, bounds: rect, before_overlay: true, blocked: false, occluded: false };
        unsafe { EnumWindows(Some(inspect), LPARAM((&mut state as *mut Scan) as isize)).map_err(|e| e.to_string())?; }
        Ok(state)
    }
    pub fn observe(hwnd: HWND, off_screen: bool, settings_open: bool) -> Result<Observation, String> {
        Ok(observe_detailed(hwnd, off_screen, settings_open)?.0)
    }
    pub fn observe_detailed(hwnd: HWND, off_screen: bool, settings_open: bool) -> Result<(Observation, serde_json::Value), String> {
        let mut input = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, ..Default::default() };
        let input_known = unsafe { GetLastInputInfo(&mut input).as_bool() };
        let foreground = unsafe { GetForegroundWindow() };
        let minimized = unsafe { IsIconic(hwnd).as_bool() };
        let topmost = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } & WS_EX_TOPMOST.0 as isize != 0;
        let visible = unsafe { IsWindowVisible(hwnd).as_bool() };
        let scanned = scan(hwnd, std::process::id())?;
        let mut cloaked=0u32;
        unsafe { let _=DwmGetWindowAttribute(hwnd,DWMWA_CLOAKED,(&mut cloaked as *mut u32).cast(),4); }
        let needs_repair = !visible || !topmost || off_screen || scanned.occluded;
        let fullscreen=fullscreen_foreground(foreground);
        let blocked = settings_open || minimized || !input_known || foreground.is_invalid() || cloaked != 0 || scanned.blocked || fullscreen;
        let state=serde_json::json!({"visible":visible,"topmost":topmost,"minimized":minimized,"offScreen":off_screen,
            "cloaked":cloaked!=0,"occluded":scanned.occluded,"notificationBlocked":scanned.blocked,
            "settingsOpen":settings_open,"fullscreenBlocked":fullscreen,"inputKnown":input_known,"needsRepair":needs_repair,"blocked":blocked});
        Ok((Observation { needs_repair, blocked, activity: (input.dwTime, foreground.0 as usize) },state))
    }
    pub fn restore(hwnd: HWND) -> Result<bool, String> {
        restore_for_process(hwnd, std::process::id())
    }
    fn restore_for_process(hwnd: HWND, own_pid: u32) -> Result<bool, String> {
        let before = scan(hwnd, own_pid)?;
        if before.blocked || unsafe { IsIconic(hwnd).as_bool() } { return Ok(false); }
        let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW;
        // Overlapping notifications have already deferred recovery. Never place
        // the widget after an arbitrary topmost HWND: shell/helper windows can
        // occupy another window band below ordinary applications.
        unsafe { SetWindowPos(hwnd,Some(HWND_TOPMOST),0,0,0,0,flags).map_err(|e|e.to_string())?; }
        if unsafe { GetWindowLongPtrW(hwnd,GWL_EXSTYLE) } & WS_EX_TOPMOST.0 as isize == 0 || scan(hwnd,own_pid)?.occluded {
            // Background SetWindowPos can return success without changing bands.
            // Windows guarantees that an owned window stays above its topmost
            // owner. Use a hidden, nonactivating owner only for that transition,
            // restore the original owner, and verify the resulting native flag.
            promote_via_owner(hwnd)?;
        }
        if unsafe { GetWindowLongPtrW(hwnd,GWL_EXSTYLE) } & WS_EX_TOPMOST.0 as isize == 0 {
            return Err("위젯 맨 위 표시 속성 복구를 확인하지 못했습니다.".into());
        }
        let after=scan(hwnd,own_pid)?;
        if after.blocked { return Ok(false); }
        if after.occluded { return Err("위젯 앞쪽 표시 복구를 확인하지 못했습니다.".into()); }
        Ok(true)
    }

    fn promote_via_owner(hwnd: HWND) -> Result<(), String> {
        use windows::core::w;
        unsafe {
            let previous = GetWindow(hwnd, GW_OWNER).unwrap_or_default();
            let owner = CreateWindowExW(WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                w!("STATIC"), w!(""), WS_POPUP, 0, 0, 0, 0, None, None, None, None)
                .map_err(|error| error.to_string())?;
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, owner.0 as isize);
            let attached = GetWindow(hwnd, GW_OWNER).ok() == Some(owner);
            let transition = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, previous.0 as isize);
            let restored = GetWindow(hwnd, GW_OWNER).unwrap_or_default() == previous;
            // Never destroy a temporary owner while the actual widget is owned
            // by it: destruction would also destroy its owned window.
            if restored { let _ = DestroyWindow(owner); }
            if !attached || !restored { return Err("위젯 창 소유권 복구를 확인하지 못했습니다.".into()); }
            transition.map_err(|error| error.to_string())?;
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use windows::core::w;
        unsafe extern "system" fn fixture_proc(hwnd: HWND, msg: u32, wp: windows::Win32::Foundation::WPARAM, lp: LPARAM) -> windows::Win32::Foundation::LRESULT {
            DefWindowProcW(hwnd, msg, wp, lp)
        }
        fn fixture_class() -> windows::core::PCWSTR {
            static CLASS: std::sync::Once = std::sync::Once::new();
            CLASS.call_once(|| unsafe {
                let class = WNDCLASSW { lpfnWndProc: Some(fixture_proc), lpszClassName: w!("DaybridgeRecoveryFixture"), ..Default::default() };
                assert_ne!(RegisterClassW(&class), 0);
            });
            w!("DaybridgeRecoveryFixture")
        }
        #[test]
        fn ordinary_occlusion_does_not_permanently_block_topmost_repair() {
            unsafe {
                let overlay=CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW,fixture_class(),w!("Isolated widget"),WS_POPUP,
                    -28000,-28000,100,100,None,None,None,None).unwrap();
                let ordinary=CreateWindowExW(WINDOW_EX_STYLE::default(),fixture_class(),w!("Isolated ordinary window"),WS_POPUP,
                    -28000,-28000,100,100,None,None,None,None).unwrap();
                SetWindowPos(overlay,Some(HWND_TOP),0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_SHOWWINDOW).unwrap();
                SetWindowPos(ordinary,Some(HWND_TOP),0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_SHOWWINDOW).unwrap();
                let foreground=GetForegroundWindow();
                let before=scan(overlay,0).unwrap();
                let permitted=before.occluded&&!before.blocked;
                let restored=restore_for_process(overlay,0).unwrap();
                let topmost=GetWindowLongPtrW(overlay,GWL_EXSTYLE)&WS_EX_TOPMOST.0 as isize!=0;
                let no_occlusion=!scan(overlay,0).unwrap().occluded;
                let owner_unchanged=GetWindow(overlay,GW_OWNER).unwrap_or_default().is_invalid();
                let focus_unchanged=GetForegroundWindow()==foreground;
                let _=DestroyWindow(ordinary);let _=DestroyWindow(overlay);
                assert!(permitted&&restored&&topmost&&no_occlusion&&owner_unchanged&&focus_unchanged,"permitted={permitted}, restored={restored}, topmost={topmost}, noOcclusion={no_occlusion}, owner={owner_unchanged}, focus={focus_unchanged}");
            }
        }
        #[test]
        fn non_topmost_notification_also_defers_a_lost_band_repair() {
            unsafe {
                let overlay=CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW,fixture_class(),w!("Isolated lost widget"),WS_POPUP,
                    -31000,-31000,100,100,None,None,None,None).unwrap();
                let toast=CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW,fixture_class(),w!("Isolated notification"),WS_POPUP,
                    -31000,-31000,100,100,None,None,None,None).unwrap();
                for hwnd in [overlay,toast] { SetWindowPos(hwnd,Some(HWND_TOP),0,0,0,0,
                    SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_SHOWWINDOW).unwrap(); }
                let before=scan(overlay,0).unwrap();
                let deferred=!restore_for_process(overlay,0).unwrap();
                let _=DestroyWindow(toast);let _=DestroyWindow(overlay);
                assert!(before.occluded&&before.blocked&&deferred);
            }
        }
        #[test]
        fn nonactivating_notification_blocks_recovery_and_keeps_its_order() {
            unsafe {
                let overlay = CreateWindowExW(WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                    fixture_class(), w!("Daybridge isolated fixture"), WS_POPUP,
                    -30000, -30000, 100, 100, None, None, None, None).unwrap();
                let toast = CreateWindowExW(WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                    fixture_class(), w!("Notification fixture"), WS_POPUP,
                    -30000, -30000, 100, 100, None, None, None, None).unwrap();
                for hwnd in [overlay, toast] { SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW).unwrap(); }
                // Treat the off-screen fixture process as external; no real
                // notification, foreground activation, titles or content read.
                let before = scan(overlay, 0).unwrap();
                let blocked = before.blocked && !restore_for_process(overlay, 0).unwrap();
                let remained_above = scan(overlay, 0).unwrap().blocked;
                let _ = DestroyWindow(toast);
                let after = scan(overlay, 0).unwrap();
                let cleared = !after.blocked;
                let _ = DestroyWindow(overlay);
                assert!(blocked && remained_above && cleared);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn repair() -> Observation { Observation { needs_repair: true, ..Default::default() } }
    #[test]
    fn diagnostic_changes_and_quiet_heartbeats_do_not_change_recovery_timing() {
        let mut p=Policy::default();let state=json!({"visible":true,"topmost":false});
        assert!(p.diagnostic(0,state.clone()).is_some());
        assert!(p.diagnostic(1,state.clone()).is_none());
        assert!(!p.tick(0,Config::default(),repair()));
        assert!(p.diagnostic(60_000,state).is_some());
        assert!(p.tick(10_000,Config::default(),repair()));
        assert!(p.diagnostic(60_001,json!({"visible":true,"topmost":true})).is_some());
    }
    #[test]
    fn healthy_widget_never_moves_at_a_timer_boundary() {
        let mut policy = Policy::default();
        for now in [0, 9999, 10000, 20000, 300000] { assert!(!policy.tick(now, Config::default(), Observation::default())); }
    }
    #[test]
    fn notification_at_deadline_resets_the_entire_wait() {
        let mut policy = Policy::default(); let config = Config::default();
        assert!(!policy.tick(0, config, repair()));
        assert!(!policy.tick(10000, config, Observation { blocked: true, ..repair() }));
        assert!(!policy.tick(20000, config, repair()));
        assert!(!policy.tick(29999, config, repair()));
        assert!(policy.tick(30000, config, repair()));
        assert!(!policy.tick(30001, config, Observation::default()));
    }
    #[test]
    fn input_foreground_settings_and_disable_restart_the_wait() {
        let mut policy = Policy::default(); let config = Config::default();
        assert!(!policy.tick(0, config, repair()));
        let active = Observation { activity: (1, 42), ..repair() };
        assert!(!policy.tick(10000, config, active));
        assert!(policy.tick(20000, config, active));
        let disabled = Config { enabled: false, ..config };
        assert!(!policy.tick(90000, disabled, active));
        assert!(!policy.tick(100000, config, active));
        assert!(!policy.tick(110000, Config { delay_seconds: 30, ..config }, active));
    }
    #[test]
    fn settings_survive_reload_and_failure_preserves_acknowledged_state() {
        let root = std::env::temp_dir().join(format!("daybridge-recovery-settings-{}", std::process::id()));
        let path = root.join(FILE_NAME); let state = Settings::default();
        let config = state.save(&path, &json!({"enabled": false, "delaySeconds": 25})).unwrap();
        assert_eq!(Config::load(&path).unwrap(), config);
        assert!(state.save(&path, &json!({"enabled": true,"delaySeconds": 0})).is_err());
        assert_eq!(Config::load(&path).unwrap(), config);
        std::fs::write(root.join("not-a-folder"), b"fixture").unwrap();
        assert!(state.save(&root.join("not-a-folder").join(FILE_NAME), &Config::default().json()).is_err());
        assert_eq!(*state.0.lock().unwrap(), config);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn off_hours_policy_hides_on_weekends_and_outside_workday() {
        let config = Config::default(); // hide=true, 09:00..18:00
        // Weekday boundaries (Monday = 1)
        assert!(is_outside_work_hours(config, 1, 8, 59));
        assert!(!is_outside_work_hours(config, 1, 9, 0));
        assert!(!is_outside_work_hours(config, 3, 14, 30));
        assert!(!is_outside_work_hours(config, 5, 17, 59));
        assert!(is_outside_work_hours(config, 5, 18, 0));
        assert!(is_outside_work_hours(config, 5, 23, 12));
        // Weekends (Saturday = 6, Sunday = 0)
        assert!(is_outside_work_hours(config, 6, 11, 0));
        assert!(is_outside_work_hours(config, 0, 14, 0));
        // Disabled toggle never hides
        let disabled = Config { hide_outside_work_hours: false, ..config };
        assert!(!is_outside_work_hours(disabled, 0, 23, 12));
        assert!(!is_outside_work_hours(disabled, 5, 18, 0));
        // Custom hours via JSON
        let custom = Config::from_json(&json!({
            "enabled": true, "delaySeconds": 10, "hideOutsideWorkHours": true,
            "workStart": "08:30", "workEnd": "17:30"
        })).unwrap();
        assert!(!is_outside_work_hours(custom, 2, 8, 30));
        assert!(is_outside_work_hours(custom, 2, 17, 30));
    }
}
