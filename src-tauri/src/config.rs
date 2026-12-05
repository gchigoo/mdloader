use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

const MAX_RECENT_FILES: usize = 15;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub theme: String,
    pub sidebar_open: bool,
    pub sidebar_tab: String,
    pub recent_files: Vec<String>,
    pub last_folder: Option<String>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            theme: "light".to_string(),
            sidebar_open: true,
            sidebar_tab: "outline".to_string(),
            recent_files: Vec::new(),
            last_folder: None,
        }
    }
}

impl AppConfig {
    pub fn record_recent_file(&mut self, path: &str) {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return;
        }
        self.recent_files
            .retain(|existing| !existing.eq_ignore_ascii_case(trimmed));
        self.recent_files.insert(0, trimmed.to_string());
        if self.recent_files.len() > MAX_RECENT_FILES {
            self.recent_files.truncate(MAX_RECENT_FILES);
        }
    }

    pub fn apply_ui_preferences(&mut self, theme: String, sidebar_open: bool, sidebar_tab: String) {
        self.theme = theme;
        self.sidebar_open = sidebar_open;
        self.sidebar_tab = sidebar_tab;
    }
}

pub fn default_config_path() -> Option<PathBuf> {
    dirs::config_dir().map(|dir| dir.join("mdloader").join("config.json"))
}

pub fn load_config_from(path: &Path) -> AppConfig {
    match fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str::<AppConfig>(&raw).unwrap_or_default(),
        Err(_) => AppConfig::default(),
    }
}

pub fn save_config_to(path: &Path, config: &AppConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create config dir: {e}"))?;
    }
    let json =
        serde_json::to_string_pretty(config).map_err(|e| format!("Failed to serialize config: {e}"))?;
    fs::write(path, json).map_err(|e| format!("Failed to write config: {e}"))
}

pub fn load_config() -> AppConfig {
    match default_config_path() {
        Some(path) => load_config_from(&path),
        None => AppConfig::default(),
    }
}

pub fn save_config(config: &AppConfig) -> Result<(), String> {
    let path = default_config_path().ok_or_else(|| "Could not determine config directory".to_string())?;
    save_config_to(&path, config)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_config_file(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir()
            .join(format!("mdloader_test_{name}_{nanos}"))
            .join("config.json")
    }

    #[test]
    fn default_when_missing() {
        let path = temp_config_file("missing");
        let cfg = load_config_from(&path);
        assert_eq!(cfg, AppConfig::default());
    }

    #[test]
    fn roundtrip_save_and_load() {
        let path = temp_config_file("roundtrip");
        let mut cfg = AppConfig {
            theme: "dark".to_string(),
            sidebar_open: false,
            sidebar_tab: "files".to_string(),
            recent_files: vec![],
            last_folder: Some("D:\\notes".to_string()),
        };
        cfg.record_recent_file("D:\\notes\\a.md");
        save_config_to(&path, &cfg).expect("save should succeed");
        let loaded = load_config_from(&path);
        assert_eq!(loaded, cfg);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn recent_files_dedup_and_cap() {
        let mut cfg = AppConfig::default();
        for i in 0..20 {
            cfg.record_recent_file(&format!("C:\\docs\\file_{i}.md"));
        }
        assert_eq!(cfg.recent_files.len(), MAX_RECENT_FILES);
        assert_eq!(cfg.recent_files[0], "C:\\docs\\file_19.md");

        cfg.record_recent_file("c:\\docs\\file_10.md");
        assert_eq!(cfg.recent_files.len(), MAX_RECENT_FILES);
        assert_eq!(cfg.recent_files[0], "c:\\docs\\file_10.md");
    }

    #[test]
    fn ui_preferences_preserve_recent_files_and_folder() {
        let mut cfg = AppConfig::default();
        cfg.record_recent_file("D:\\notes\\keep.md");
        cfg.last_folder = Some("D:\\notes".to_string());

        cfg.apply_ui_preferences("dark".to_string(), false, "files".to_string());

        assert_eq!(cfg.theme, "dark");
        assert!(!cfg.sidebar_open);
        assert_eq!(cfg.sidebar_tab, "files");
        assert_eq!(cfg.recent_files, vec!["D:\\notes\\keep.md".to_string()]);
        assert_eq!(cfg.last_folder.as_deref(), Some("D:\\notes"));
    }
}
