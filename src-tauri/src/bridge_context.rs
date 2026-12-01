use serde_json::Value;
use std::path::{Path, PathBuf};

pub struct Context {
    pub data: PathBuf,
    pub pointer: PathBuf,
    pub profile: PathBuf,
    pub runtime: PathBuf,
}

fn same(left: &str, right: &Path) -> bool {
    let normalize = |path: &Path| {
        super::bridge_runtime::node_path(path).to_string_lossy()
            .trim_start_matches(r"\\?\").replace('/', "\\").to_lowercase()
    };
    normalize(Path::new(left)) == normalize(right)
}

impl Context {
    pub fn load(local: &Path, runtime: &Path) -> Result<Self, String> {
        let pointer = super::runtime_location::pointer_path(local);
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
        let profile = super::runtime_location::profile_path(local);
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

    #[cfg(windows)]
    #[test]
    fn pointer_sharing_violation_does_not_select_the_default_store() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = std::env::temp_dir().join(format!("daybridge-context-share-{}", std::process::id()));
        std::fs::create_dir_all(root.join("Daybridge")).unwrap();
        let pointer = root.join("Daybridge/storage-location.json");
        let selected = root.join("selected");
        let bytes = json!({"dataDirectory": selected}).to_string();
        std::fs::write(&pointer, &bytes).unwrap();
        let exclusive = std::fs::OpenOptions::new().read(true).share_mode(0).open(&pointer).unwrap();
        assert!(matches!(Context::load(&root, &root), Err(code) if code == "bridge_pointer_unreadable"));
        drop(exclusive);
        assert_eq!(Context::load(&root, &root).unwrap().data, selected);
        assert_eq!(std::fs::read_to_string(pointer).unwrap(), bytes);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn health_accepts_the_same_unc_share_in_win32_and_verbatim_forms() {
        assert!(same(r"\\server\share\data", Path::new(r"\\?\UNC\SERVER\share\data")));
        assert!(!same(r"\\server\other\data", Path::new(r"\\?\UNC\SERVER\share\data")));
    }
}
