//! Pin the same physical pointer/profile across packaged launchers and Explorer.
//! Windows can redirect the *same* AppData spelling to a package's LocalCache.
use std::{path::{Path, PathBuf}, sync::OnceLock};
use serde_json::Value;

#[derive(Clone, Debug)]
struct Location { pointer:PathBuf, profile:PathBuf }
static LOCATION:OnceLock<Option<Location>>=OnceLock::new();

fn parse(bytes:&[u8])->Result<Location,String> {
    if bytes.len()>16384{return Err("runtime_location_oversized".into());}
    let text=std::str::from_utf8(bytes).map_err(|_|"runtime_location_invalid")?;
    let value:Value=serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_|"runtime_location_invalid")?;
    if value["schemaVersion"]!=1{return Err("runtime_location_schema_invalid".into());}
    let path=|key:&str|->Result<PathBuf,String>{
        let p=PathBuf::from(value[key].as_str().ok_or("runtime_location_path_missing")?);
        if !p.is_absolute()||!p.is_file(){return Err("runtime_location_path_invalid".into());}Ok(p)
    };
    let pointer=path("pointerPath")?;let profile=path("profilePath")?;
    if pointer==profile{return Err("runtime_location_paths_overlap".into());}
    Ok(Location{pointer,profile})
}

fn read(path:&Path)->Result<Option<Location>,String> {
    match std::fs::read(path) {
        Ok(bytes)=>parse(&bytes).map(Some),
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(None),
        Err(_)=>Err("runtime_location_unreadable".into()),
    }
}

pub fn initialize()->Result<(),String> {
    if LOCATION.get().is_some(){return Ok(());}
    let home=std::env::var_os("USERPROFILE").or_else(||std::env::var_os("HOME")).ok_or("runtime_home_missing")?;
    let location=read(&PathBuf::from(home).join(".daybridge/runtime-location.json"))?;
    let _=LOCATION.set(location);Ok(())
}

pub fn pointer_path(local:&Path)->PathBuf {
    LOCATION.get().and_then(|v|v.as_ref()).map(|v|v.pointer.clone()).unwrap_or_else(||local.join("Daybridge/storage-location.json"))
}
pub fn profile_path(local:&Path)->PathBuf {
    LOCATION.get().and_then(|v|v.as_ref()).map(|v|v.profile.clone()).unwrap_or_else(||std::env::var_os("MARU_ENV_PROFILE").map(PathBuf::from).unwrap_or_else(||local.join("MARU/environment.json")))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn missing_hint_keeps_existing_default_and_corruption_never_falls_back() {
        let root=std::env::temp_dir().join(format!("daybridge-location-{}",std::process::id()));
        std::fs::create_dir_all(&root).unwrap();let path=root.join("location.json");
        assert!(read(&path).unwrap().is_none());
        std::fs::write(&path,b"{broken").unwrap();assert!(read(&path).is_err());
        let _=std::fs::remove_dir_all(root);
    }
    #[test]
    fn physical_files_are_preserved_and_relative_or_missing_paths_are_rejected() {
        let root=std::env::temp_dir().join(format!("daybridge-location-paths-{}",std::process::id()));std::fs::create_dir_all(&root).unwrap();
        let pointer=root.join("pointer.json");let profile=root.join("profile.json");
        std::fs::write(&pointer,b"original pointer").unwrap();std::fs::write(&profile,b"original profile").unwrap();
        let mut value=serde_json::json!({"schemaVersion":1,"pointerPath":pointer,"profilePath":profile});
        let location=parse(&serde_json::to_vec(&value).unwrap()).unwrap();assert_eq!(location.pointer,pointer);assert_eq!(location.profile,profile);
        for invalid in [PathBuf::from("relative.json"),root.join("missing.json")] {value["pointerPath"]=serde_json::json!(invalid);assert!(parse(&serde_json::to_vec(&value).unwrap()).is_err());}
        assert_eq!(std::fs::read(&pointer).unwrap(),b"original pointer");assert_eq!(std::fs::read(&profile).unwrap(),b"original profile");let _=std::fs::remove_dir_all(root);
    }
}
