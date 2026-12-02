use crate::file_session::{FileSession, MAX_BYTES};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Write;
use std::os::fd::AsRawFd;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppConfig {
    pub version: u8,
    #[serde(default)]
    pub profiles: Vec<Profile>,
    #[serde(default)]
    pub file_help: Vec<FileHelpOverride>,
    #[serde(default)]
    pub setting_help: Vec<SettingHelpOverride>,
    #[serde(default)]
    pub extension_help: Vec<ExtensionHelpOverride>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Profile {
    pub id: String,
    pub path_suffix: String,
    pub name: String,
    pub about: String,
    pub what: String,
    pub impact: String,
    pub template: Template,
    pub settings: Vec<Setting>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Template {
    None,
    FlatEquals,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Setting {
    pub key: String,
    pub label: String,
    pub description: String,
    pub example: String,
    pub choices: Vec<String>,
    pub guided: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileHelpOverride {
    pub pattern: String,
    pub app: String,
    pub about: String,
    pub what: String,
    pub impact: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingHelpOverride {
    pub kind: String,
    pub key: String,
    pub label: String,
    pub description: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtensionHelpOverride {
    pub extension: String,
    pub description: String,
}

impl AppConfig {
    pub fn empty() -> Self {
        Self {
            version: 1,
            ..Self::default()
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.version != 1 {
            return Err("Unsupported DotTinker configuration version.".into());
        }
        if self.profiles.len() > 256 {
            return Err("App settings support at most 256 custom configuration types.".into());
        }
        let mut ids = HashSet::new();
        let mut suffixes = HashSet::new();
        for profile in &self.profiles {
            if profile.settings.len() > 512 {
                return Err(format!(
                    "{} has more than 512 custom settings.",
                    profile.name
                ));
            }
            if profile.id.is_empty()
                || !profile
                    .id
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
                || !ids.insert(&profile.id)
            {
                return Err(
                    "Profile IDs must be unique and use lowercase letters, digits or hyphens."
                        .into(),
                );
            }
            if profile.path_suffix.contains(['\0', '\n', '\r'])
                || (!profile.path_suffix.is_empty() && !suffixes.insert(&profile.path_suffix))
                || profile.name.trim().is_empty()
            {
                return Err(
                    "Profiles need a name and, when specified, a unique path suffix.".into(),
                );
            }
            if profile.path_suffix.is_empty()
                && !profile.settings.iter().any(|setting| setting.guided)
            {
                return Err(format!(
                    "Add a path suffix or a guided setting for {}.",
                    profile.name
                ));
            }
            let mut keys = HashSet::new();
            for setting in &profile.settings {
                if setting.key.is_empty()
                    || !setting
                        .key
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.'))
                    || !keys.insert(&setting.key)
                    || setting.label.trim().is_empty()
                {
                    return Err(format!(
                        "Profile {} contains an invalid or duplicate setting key.",
                        profile.name
                    ));
                }
                if setting.guided && profile.template == Template::None {
                    return Err(format!("Choose a guided template for {}.", profile.name));
                }
                if setting.guided {
                    if matches!(
                        setting.key.to_ascii_lowercase().as_str(),
                        "include" | "source"
                    ) {
                        return Err(
                            "Include directives are not supported by the flat template.".into()
                        );
                    }
                    validate_value(&setting.example)?;
                    for choice in &setting.choices {
                        validate_value(choice)?;
                    }
                    if !setting.choices.is_empty() && !setting.choices.contains(&setting.example) {
                        return Err(format!(
                            "The example for {} must be one of its choices.",
                            setting.key
                        ));
                    }
                }
            }
        }
        let mut patterns = HashSet::new();
        if self
            .file_help
            .iter()
            .any(|entry| entry.pattern.is_empty() || !patterns.insert(&entry.pattern))
        {
            return Err("File help overrides must have unique patterns.".into());
        }
        let mut settings = HashSet::new();
        if self.setting_help.iter().any(|entry| {
            entry.kind.is_empty()
                || entry.key.is_empty()
                || !settings.insert((&entry.kind, &entry.key))
        }) {
            return Err("Setting help overrides must have unique type and key pairs.".into());
        }
        let mut extensions = HashSet::new();
        if self
            .extension_help
            .iter()
            .any(|entry| entry.extension.is_empty() || !extensions.insert(&entry.extension))
        {
            return Err("Extension help overrides must have unique extension names.".into());
        }
        Ok(())
    }
}

pub fn validate_value(value: &str) -> Result<(), String> {
    if value.is_empty()
        || value.trim() != value
        || !value.chars().all(|c| {
            c.is_alphanumeric()
                || matches!(c, ' ' | '_' | '-' | '.' | '/' | ':' | ',' | '+' | '@' | '%')
        })
    {
        return Err(
            "Use a non-empty single-line value without special syntax or surrounding spaces."
                .into(),
        );
    }
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigView {
    pub path: String,
    pub config: AppConfig,
}

pub struct ConfigStore {
    path: PathBuf,
    config: AppConfig,
    session: Option<FileSession>,
}

impl ConfigStore {
    pub fn load(path: PathBuf) -> Result<Self, String> {
        let opened = match fs::symlink_metadata(&path) {
            Ok(_) => Some(FileSession::open(path.to_string_lossy().into_owned())?),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(format!("Cannot inspect app configuration: {error}")),
        };
        let config = if let Some((_, view)) = &opened {
            let parsed: AppConfig = serde_json::from_str(&view.content)
                .map_err(|error| format!("Invalid app configuration: {error}"))?;
            parsed.validate()?;
            parsed
        } else {
            AppConfig::empty()
        };
        Ok(Self {
            path,
            config,
            session: opened.map(|(session, _)| session),
        })
    }

    pub fn view(&self) -> ConfigView {
        ConfigView {
            path: self.path.to_string_lossy().into_owned(),
            config: self.config.clone(),
        }
    }

    pub fn config(&self) -> &AppConfig {
        &self.config
    }

    pub fn save(&mut self, config: AppConfig) -> Result<ConfigView, String> {
        config.validate()?;
        let content = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())? + "\n";
        if content.len() as u64 > MAX_BYTES {
            return Err("App configuration is too large.".into());
        }
        if let Some(session) = &mut self.session {
            session.save(&content, false, true)?;
        } else {
            let parent = self
                .path
                .parent()
                .ok_or("Configuration has no parent directory.")?;
            fs::create_dir_all(parent)
                .map_err(|e| format!("Cannot create configuration directory: {e}"))?;
            let directory = File::open(parent)
                .map_err(|e| format!("Cannot open configuration directory: {e}"))?;
            let metadata = directory
                .metadata()
                .map_err(|e| format!("Cannot inspect configuration directory: {e}"))?;
            crate::file_session::check_directory_safety(&metadata)?;
            let check_directory = || -> Result<(), String> {
                let current = fs::metadata(parent)
                    .map_err(|e| format!("Cannot inspect configuration directory: {e}"))?;
                if current.dev() != metadata.dev() || current.ino() != metadata.ino() {
                    return Err("The configuration directory changed; reload settings.".into());
                }
                crate::file_session::check_directory_safety(&current)
            };
            check_directory()?;
            let anchored = PathBuf::from(format!("/proc/self/fd/{}", directory.as_raw_fd()));
            let mut temp = tempfile::Builder::new()
                .prefix(".dottinker-config-")
                .tempfile_in(&anchored)
                .map_err(|e| format!("Cannot stage app configuration: {e}"))?;
            temp.write_all(content.as_bytes())
                .and_then(|_| temp.as_file().sync_all())
                .map_err(|e| format!("Cannot write app configuration: {e}"))?;
            check_directory()?;
            let name = self
                .path
                .file_name()
                .ok_or("Configuration has no file name.")?;
            temp.persist_noclobber(anchored.join(name)).map_err(|e| {
                format!(
                    "Cannot create app configuration (it may have appeared since loading): {}",
                    e.error
                )
            })?;
            check_directory().map_err(|e| format!("App configuration was created, but {e}"))?;
            directory.sync_all().map_err(|e| {
                format!("App configuration was created, but its directory could not be synced: {e}")
            })?;
            let (session, opened) = FileSession::open(self.path.to_string_lossy().into_owned())
                .map_err(|e| {
                    format!("App configuration was created but could not be reopened: {e}")
                })?;
            if opened.content != content {
                return Err("App configuration was created but changed before it could be reopened; reload settings.".into());
            }
            self.session = Some(session);
        }
        self.config = config;
        Ok(self.view())
    }
}

pub fn config_path() -> Result<PathBuf, String> {
    let xdg =
        std::env::var_os("XDG_CONFIG_HOME").filter(|p| !p.is_empty() && Path::new(p).is_absolute());
    let root = match xdg {
        Some(path) => PathBuf::from(path),
        None => {
            let home = std::env::var_os("HOME").ok_or("HOME is not set.")?;
            if !Path::new(&home).is_absolute() {
                return Err("HOME must be absolute.".into());
            }
            PathBuf::from(home).join(".config")
        }
    };
    let path = root.join("dottinker").join("config.json");
    if path.to_str().is_none() {
        return Err("The app configuration path is not valid UTF-8.".into());
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_and_reloads_and_detects_external_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dottinker/config.json");
        let mut store = ConfigStore::load(path.clone()).unwrap();
        let config = AppConfig::empty();
        store.save(config.clone()).unwrap();
        assert_eq!(ConfigStore::load(path.clone()).unwrap().config.version, 1);
        fs::write(&path, "{}").unwrap();
        assert!(store.save(config).unwrap_err().contains("changed"));
        assert!(ConfigStore::load(path).is_err());
    }

    #[test]
    fn rejects_invalid_profiles_and_values() {
        let mut config = AppConfig::empty();
        config.profiles.push(Profile {
            id: "bad id".into(),
            path_suffix: "/a".into(),
            name: "A".into(),
            about: "".into(),
            what: "".into(),
            impact: "".into(),
            template: Template::None,
            settings: vec![],
        });
        assert!(config.validate().is_err());
        assert!(validate_value("value\ninjected=true").is_err());
        assert!(validate_value("value # comment").is_err());
    }

    #[test]
    fn refuses_to_overwrite_a_file_created_after_load() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        let mut store = ConfigStore::load(path.clone()).unwrap();
        fs::write(&path, "external").unwrap();
        assert!(store.save(AppConfig::empty()).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "external");
    }

    #[test]
    fn persists_profiles_and_rejects_invalid_edits_without_changing_active_config() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        let mut store = ConfigStore::load(path.clone()).unwrap();
        let mut config = AppConfig::empty();
        config.profiles.push(Profile {
            id: "example".into(),
            path_suffix: ".example".into(),
            name: "Example".into(),
            about: "Application".into(),
            what: "Settings".into(),
            impact: "Effect".into(),
            template: Template::FlatEquals,
            settings: vec![Setting {
                key: "size".into(),
                label: "Size".into(),
                description: "A size".into(),
                example: "small".into(),
                choices: vec!["small".into(), "large".into()],
                guided: true,
            }],
        });
        store.save(config.clone()).unwrap();
        assert_eq!(
            ConfigStore::load(path.clone()).unwrap().config.profiles[0].settings[0].choices,
            vec!["small", "large"]
        );
        config.profiles[0].settings[0].example = "other".into();
        assert!(store.save(config).is_err());
        assert_eq!(store.config().profiles[0].settings[0].example, "small");
        assert_eq!(
            ConfigStore::load(path).unwrap().config.profiles[0].settings[0].example,
            "small"
        );
    }

    #[test]
    fn manual_only_profiles_need_guided_settings() {
        let mut config = AppConfig::empty();
        config.profiles.push(Profile {
            id: "manual".into(),
            path_suffix: "".into(),
            name: "Manual".into(),
            about: "".into(),
            what: "".into(),
            impact: "".into(),
            template: Template::FlatEquals,
            settings: vec![],
        });
        assert!(config.validate().is_err());
        config.profiles[0].settings.push(Setting {
            key: "size".into(),
            label: "Size".into(),
            description: "".into(),
            example: "1".into(),
            choices: vec![],
            guided: true,
        });
        assert!(config.validate().is_ok());
    }

    #[test]
    fn limits_number_of_profiles() {
        let mut config = AppConfig::empty();
        config.profiles = (0..257)
            .map(|index| Profile {
                id: format!("type-{index}"),
                path_suffix: format!(".type-{index}"),
                name: format!("Type {index}"),
                about: "".into(),
                what: "".into(),
                impact: "".into(),
                template: Template::None,
                settings: vec![],
            })
            .collect();
        assert!(config.validate().is_err());
        config.profiles.pop();
        assert!(config.validate().is_ok());
    }

    #[test]
    fn limits_settings_per_profile() {
        let mut config = AppConfig::empty();
        config.profiles.push(Profile {
            id: "example".into(),
            path_suffix: ".example".into(),
            name: "Example".into(),
            about: "".into(),
            what: "".into(),
            impact: "".into(),
            template: Template::None,
            settings: (0..513)
                .map(|index| Setting {
                    key: format!("option{index}"),
                    label: "Option".into(),
                    description: "".into(),
                    example: "".into(),
                    choices: vec![],
                    guided: false,
                })
                .collect(),
        });
        assert!(config.validate().is_err());
        config.profiles[0].settings.pop();
        assert!(config.validate().is_ok());
    }
}
