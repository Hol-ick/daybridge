use std::path::{Path, PathBuf};

pub fn bootstrap_event(event:&str,details:serde_json::Value) {
    use std::io::Write;
    let Some(root)=std::env::var_os("APPDATA").map(PathBuf::from) else{return;};
    let directory=root.join("com.daybridge.widget/logs");
    if std::fs::create_dir_all(&directory).is_err(){return;}
    let now=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis();
    let value=serde_json::json!({"schemaVersion":1,"source":"launcher","event":event,"occurredAtUnixMs":now,"pid":std::process::id(),"details":details});
    if let Ok(mut file)=std::fs::OpenOptions::new().create(true).append(true).open(directory.join("launch-events.ndjson")){let _=writeln!(file,"{value}");let _=file.sync_data();}
}

#[cfg(windows)]
pub fn identity() -> serde_json::Value {
    use windows::Win32::{
        Foundation::CloseHandle,
        System::{
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
            JobObjects::IsProcessInJob,
            RemoteDesktop::ProcessIdToSessionId,
            Threading::{GetCurrentProcess, GetCurrentProcessId},
        },
    };
    unsafe {
        let pid = GetCurrentProcessId();
        let mut parent = 0;
        if let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) {
            let mut entry = PROCESSENTRY32W {
                dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };
            let mut found = Process32FirstW(snapshot, &mut entry).is_ok();
            while found {
                if entry.th32ProcessID == pid {
                    parent = entry.th32ParentProcessID;
                    break;
                }
                found = Process32NextW(snapshot, &mut entry).is_ok();
            }
            let _ = CloseHandle(snapshot);
        }
        let mut session = 0;
        let _ = ProcessIdToSessionId(pid, &mut session);
        let mut in_job = windows::core::BOOL::default();
        let job_known = IsProcessInJob(GetCurrentProcess(), None, &mut in_job).is_ok();
        serde_json::json!({"pid":pid,"parentPid":parent,"sessionId":session,"inJob":if job_known {Some(in_job.as_bool())} else {None},"createdAt100ns":creation_time(GetCurrentProcess()).ok()})
    }
}

#[cfg(windows)]
unsafe fn creation_time(handle: windows::Win32::Foundation::HANDLE) -> Result<u64, String> {
    use windows::Win32::{Foundation::FILETIME, System::Threading::GetProcessTimes};
    let (mut created, mut exit, mut kernel, mut user) = (
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
    );
    GetProcessTimes(handle, &mut created, &mut exit, &mut kernel, &mut user)
        .map_err(|e| format!("process_time: {}", e.code()))?;
    Ok((created.dwHighDateTime as u64) << 32 | created.dwLowDateTime as u64)
}

pub fn publish(directory: &Path, role: &str) -> Result<serde_json::Value, String> {
    #[cfg(windows)]
    let value = identity();
    #[cfg(not(windows))]
    let value = serde_json::json!({"pid":std::process::id()});
    std::fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    let destination = directory.join(format!("{role}-process.json"));
    let temporary = directory.join(format!(".{role}-{}.tmp", std::process::id()));
    let bytes = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
    std::fs::write(&temporary, bytes).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::{
            core::PCWSTR,
            Win32::Storage::FileSystem::{
                MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
            },
        };
        let from = temporary
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        let to = destination
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        unsafe {
            MoveFileExW(
                PCWSTR(from.as_ptr()),
                PCWSTR(to.as_ptr()),
                MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
            )
        }
        .map_err(|e| format!("process_identity_publish: {}", e.code()))?;
    }
    #[cfg(not(windows))]
    std::fs::rename(temporary, destination).map_err(|e| e.to_string())?;
    Ok(value)
}

#[cfg(windows)]
pub struct Witness {
    handle: windows::Win32::Foundation::HANDLE,
    pub pid: u32,
}
#[cfg(windows)]
impl Drop for Witness {
    fn drop(&mut self) {
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(self.handle);
        }
    }
}
#[cfg(windows)]
impl Witness {
    pub fn open(directory: &Path, role: &str, executable: &Path) -> Option<Self> {
        use windows::Win32::{
            Foundation::CloseHandle,
            System::Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
            },
        };
        let value: serde_json::Value = serde_json::from_slice(
            &std::fs::read(directory.join(format!("{role}-process.json"))).ok()?,
        )
        .ok()?;
        let pid = u32::try_from(value["pid"].as_u64()?).ok()?;
        unsafe {
            let handle = OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                false,
                pid,
            )
            .ok()?;
            let mut buffer = vec![0u16; 32768];
            let mut length = buffer.len() as u32;
            let valid = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                windows::core::PWSTR(buffer.as_mut_ptr()),
                &mut length,
            )
            .is_ok()
                && PathBuf::from(String::from_utf16_lossy(&buffer[..length as usize]))
                    .as_os_str()
                    .to_string_lossy()
                    .eq_ignore_ascii_case(&executable.as_os_str().to_string_lossy())
                && creation_time(handle).ok() == value["createdAt100ns"].as_u64();
            if valid {
                Some(Self { handle, pid })
            } else {
                let _ = CloseHandle(handle);
                None
            }
        }
    }
    pub fn exit_code(&self) -> Option<u32> {
        use windows::Win32::{
            Foundation::WAIT_OBJECT_0,
            System::Threading::{GetExitCodeProcess, WaitForSingleObject},
        };
        unsafe {
            if WaitForSingleObject(self.handle, 0) != WAIT_OBJECT_0 {
                return None;
            }
            let mut code = 0;
            GetExitCodeProcess(self.handle, &mut code)
                .ok()
                .map(|_| code)
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn witness_rejects_stale_pid_identity_and_other_executable() {
        let dir =
            std::env::temp_dir().join(format!("daybridge-lifecycle-test-{}", std::process::id()));
        let exe = std::env::current_exe().unwrap();
        let mut value = publish(&dir, "test").unwrap();
        assert!(Witness::open(&dir, "test", &exe)
            .unwrap()
            .exit_code()
            .is_none());
        assert!(Witness::open(&dir, "test", Path::new("other.exe")).is_none());
        value["createdAt100ns"] = serde_json::json!(0);
        std::fs::write(
            dir.join("test-process.json"),
            serde_json::to_vec(&value).unwrap(),
        )
        .unwrap();
        assert!(Witness::open(&dir, "test", &exe).is_none());
        let crash_residue = dir.join(".test-crashed.tmp");
        std::fs::write(&crash_residue, b"{\"pid\":").unwrap();
        assert!(Witness::open(&dir, "test", &exe).is_none());
        publish(&dir, "test").unwrap();
        assert!(Witness::open(&dir, "test", &exe).is_some());
        assert_eq!(std::fs::read(&crash_residue).unwrap(), b"{\"pid\":");
        let _ = std::fs::remove_dir_all(dir);
    }
}
