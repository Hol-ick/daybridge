use serde_json::Value;
use std::path::{Path, PathBuf};

pub struct Context {
    pub data: PathBuf,
    pub pointer: PathBuf,
    pub profile: PathBuf,
    pub runtime: PathBuf,
}

fn same(left: &str, right: &Path) -> bool {
    let normalize = |text: &str| text.trim_start_matches(r"\\?\").replace('/', "\\").to_lowercase();
    normalize(left) == normalize(&right.to_string_lossy())
}

impl Context {
    pub fn load(local: &Path, runtime: &Path) -> Result<Self, String> {
        let pointer = local.join("Daybridge/storage-location.json");
        let data = match std::fs::read(&pointer) {
            Ok(bytes) => {
                let text = String::from_utf8(bytes).map_err(|_| "bridge_pointer_invalid")?;
                let value: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| "bridge_pointer_invalid")?;
                let path = value["dataDirectory"].as_str().filter(|s| !s.trim().is_empty()).ok_or("bridge_pointer_invalid")?;
                let path = PathBuf::from(path);
                if !path.is_absolute() { return Err("bridge_pointer_invalid".into()); }
                path
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => local.join("Daybridge"),
            Err(_) => return Err("bridge_pointer_unreadable".into()),
        };
        let profile = std::env::var_os("MARU_ENV_PROFILE").map(PathBuf::from)
            .unwrap_or_else(|| local.join("MARU/environment.json"));
        if !profile.is_absolute() { return Err("bridge_profile_invalid".into()); }
        Ok(Self { data, pointer, profile, runtime: runtime.to_path_buf() })
    }

    pub fn matches(&self, health: &Value) -> bool {
        [(&self.data, "dataDir"), (&self.pointer, "locationPath"),
         (&self.profile, "profilePath"), (&self.runtime, "sourceRoot")].into_iter()
            .all(|(expected, field)| health[field].as_str().is_some_and(|actual| same(actual, expected)))
            && !health["configurationMismatch"]["codes"].as_array().is_some_and(|codes|
                codes.iter().any(|code| matches!(code.as_str(), Some("pointer_runtime_mismatch" | "pointer_invalid" | "pointer_unreadable"))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn identity_alone_cannot_accept_another_data_root_or_profile() {
        let c = Context { data: r"C:\fixture\data".into(), pointer: r"C:\fixture\pointer.json".into(),
            profile: r"C:\fixture\profile.json".into(), runtime: r"C:\fixture\runtime".into() };
        let mut h=json!({"dataDir":"C:/fixture/data","locationPath":"C:/fixture/pointer.json",
            "profilePath":"C:/fixture/profile.json","sourceRoot":"C:/fixture/runtime","configurationMismatch":{"codes":[]}});
        assert!(c.matches(&h));
        for key in ["dataDir","profilePath","locationPath","sourceRoot"] {
            let old=h[key].clone();h[key]=json!("C:/other");assert!(!c.matches(&h));h[key]=old;
        }
        h["configurationMismatch"]["codes"]=json!(["pointer_runtime_mismatch"]);
        assert!(!c.matches(&h));
    }
    #[test]
    fn malformed_pointer_is_never_an_empty_default_store() {
        let root=std::env::temp_dir().join(format!("daybridge-context-{}",std::process::id()));
        std::fs::create_dir_all(root.join("Daybridge")).unwrap();
        let path=root.join("Daybridge/storage-location.json");
        for bytes in ["{broken", "{}", "{\"dataDirectory\":\"relative\"}"] {
            std::fs::write(&path,bytes).unwrap();assert!(Context::load(&root,&root).is_err());
            assert_eq!(std::fs::read_to_string(&path).unwrap(),bytes);
        }
        std::fs::remove_dir_all(root).unwrap();
    }
}
