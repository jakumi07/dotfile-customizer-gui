use crate::file_session::{FileSession, MAX_BYTES};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Write;
#[cfg(target_os = "linux")]
use std::os::fd::AsRawFd;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppConfig {
    pub version: u8,
    #[serde(default)]
    pub formats: Vec<Format>,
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
pub struct Format {
    pub id: String,
    pub label: String,
    pub reference: String,
    pub scan_label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
    pub syntax: Syntax,
    pub matches: Vec<FormatMatch>,
    pub options: Vec<FormatOption>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FormatMatch {
    pub suffix: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub component: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Syntax {
    Kitty,
    Section,
    SectionComment,
    SectionSystemd,
    Git,
    Toml,
    Json,
    Mako,
    Mpv,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FormatOption {
    pub key: String,
    pub label: String,
    pub description: String,
    pub example: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub choices: Vec<String>,
    #[serde(rename = "type", default, skip_serializing_if = "Option::is_none")]
    pub input_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step: Option<String>,
    pub value_type: ValueType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allowed_chars: Option<AllowedChars>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ValueType {
    String,
    Integer,
    Number,
    Boolean,
    Color,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AllowedChars {
    Name,
    GtkName,
    Font,
    Host,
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
    #[cfg(test)]
    pub fn empty() -> Self {
        Self {
            version: 2,
            ..Self::default()
        }
    }

    pub fn defaults() -> Result<Self, String> {
        let config: Self = serde_json::from_str(include_str!("../../src/defaultConfig.json"))
            .map_err(|error| format!("Invalid bundled app configuration: {error}"))?;
        config.validate()?;
        Ok(config)
    }

    pub fn format_for_path(&self, path: &str) -> Option<&Format> {
        self.formats.iter().find(|format| {
            format.matches.iter().any(|rule| {
                !rule.suffix.is_empty()
                    && path.ends_with(&rule.suffix)
                    && rule
                        .component
                        .as_ref()
                        .map_or(true, |part| path.split('/').any(|value| value == part))
            })
        })
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.version != 2 {
            return Err("Unsupported DotTinker configuration version.".into());
        }
        if self.formats.len() > 256 {
            return Err("App settings support at most 256 provided configuration types.".into());
        }
        let mut format_ids = HashSet::new();
        for format in &self.formats {
            if format.id.is_empty()
                || format.id == "none"
                || !format
                    .id
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
                || !format_ids.insert(&format.id)
                || format.label.trim().is_empty()
                || format.scan_label.trim().is_empty()
                || format.options.len() > 512
                || format.matches.len() > 128
            {
                return Err("Invalid or duplicate provided format definition.".into());
            }
            if format.matches.iter().any(|rule| {
                rule.suffix.is_empty()
                    || rule.suffix.contains(['\0', '\r', '\n'])
                    || rule.component.as_ref().is_some_and(|part| {
                        part.is_empty() || part.contains(['/', '\0', '\r', '\n'])
                    })
            }) {
                return Err(format!("Invalid path matching rule for {}.", format.label));
            }
            let mut keys = HashSet::new();
            for option in &format.options {
                if option.key.is_empty()
                    || option.key.split('.').any(|part| part.is_empty())
                    || !option
                        .key
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.'))
                    || !keys.insert(&option.key)
                    || option.label.trim().is_empty()
                    || option.section.as_ref().is_some_and(|value| {
                        value.is_empty() || value.contains(['[', ']', '\0', '\r', '\n'])
                    })
                    || option.field.as_ref().is_some_and(|value| {
                        value.is_empty()
                            || !value.bytes().all(|c| {
                                c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.')
                            })
                    })
                    || option.min.is_some_and(|n| !n.is_finite())
                    || option.max.is_some_and(|n| !n.is_finite())
                    || matches!((option.min, option.max), (Some(min), Some(max)) if min > max)
                {
                    return Err(format!("Invalid or duplicate option in {}.", format.label));
                }
                if matches!(
                    format.syntax,
                    Syntax::Section | Syntax::SectionComment | Syntax::SectionSystemd
                ) && option.section.is_none()
                {
                    return Err(format!("A section is required for {}.", option.key));
                }
                if format.syntax == Syntax::Git {
                    let parts: Vec<_> = option.key.split('.').collect();
                    if parts.len() != 2
                        || !parts[0]
                            .bytes()
                            .next()
                            .is_some_and(|c| c.is_ascii_alphabetic())
                        || !parts[1]
                            .bytes()
                            .next()
                            .is_some_and(|c| c.is_ascii_alphabetic())
                        || parts.iter().any(|part| {
                            !part.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
                        })
                    {
                        return Err(format!(
                            "Git setting {} needs a valid section and field.",
                            option.key
                        ));
                    }
                }
                if format.syntax == Syntax::Json
                    && (option.section.is_some()
                        || option.field.is_some()
                        || option.value_type == ValueType::Color)
                {
                    return Err(format!("Invalid JSON option metadata for {}.", option.key));
                }
                if option
                    .input_type
                    .as_deref()
                    .is_some_and(|input| !matches!(input, "text" | "number" | "color"))
                    || option.input_type.as_deref() == Some("number")
                        && !matches!(option.value_type, ValueType::Integer | ValueType::Number)
                    || option.input_type.as_deref() == Some("color")
                        && option.value_type != ValueType::Color
                    || (option.min.is_some() || option.max.is_some())
                        && !matches!(option.value_type, ValueType::Integer | ValueType::Number)
                    || option.step.as_ref().is_some_and(|step| {
                        step != "any"
                            && !step.parse::<f64>().is_ok_and(|n| n.is_finite() && n > 0.0)
                    })
                {
                    return Err(format!("Invalid input metadata for {}.", option.key));
                }
                crate::guided::validate_configured_value(format.syntax, option, &option.example)
                    .map_err(|error| format!("Invalid example for {}: {error}", option.key))?;
                let mut unrestricted = option.clone();
                unrestricted.choices.clear();
                for choice in &option.choices {
                    crate::guided::validate_configured_value(format.syntax, &unrestricted, choice)
                        .map_err(|error| format!("Invalid choice for {}: {error}", option.key))?;
                }
            }
            if format.syntax == Syntax::Json {
                for key in &keys {
                    if key
                        .match_indices('.')
                        .any(|(index, _)| keys.contains(&key[..index].to_string()))
                    {
                        return Err(format!("Conflicting JSON option path: {key}."));
                    }
                }
            }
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
        let (config, migrated) = if let Some((_, view)) = &opened {
            let raw: serde_json::Value = serde_json::from_str(&view.content)
                .map_err(|error| format!("Invalid app configuration: {error}"))?;
            if raw.get("version").and_then(|value| value.as_u64()) == Some(2)
                && [
                    "formats",
                    "profiles",
                    "fileHelp",
                    "settingHelp",
                    "extensionHelp",
                ]
                .iter()
                .any(|key| raw.get(key).is_none())
            {
                return Err(
                    "Invalid app configuration: version 2 requires all catalog fields.".into(),
                );
            }
            let mut parsed: AppConfig = serde_json::from_value(raw)
                .map_err(|error| format!("Invalid app configuration: {error}"))?;
            if parsed.version == 1 {
                let mut defaults = AppConfig::defaults()?;
                defaults.profiles = parsed.profiles;
                for override_entry in parsed.file_help {
                    if let Some(entry) = defaults
                        .file_help
                        .iter_mut()
                        .find(|entry| entry.pattern == override_entry.pattern)
                    {
                        *entry = override_entry;
                    } else {
                        defaults.file_help.push(override_entry);
                    }
                }
                for override_entry in parsed.extension_help {
                    if let Some(entry) = defaults
                        .extension_help
                        .iter_mut()
                        .find(|entry| entry.extension == override_entry.extension)
                    {
                        *entry = override_entry;
                    } else {
                        defaults.extension_help.push(override_entry);
                    }
                }
                for override_entry in parsed.setting_help {
                    if let Some(option) = defaults
                        .formats
                        .iter_mut()
                        .find(|format| format.id == override_entry.kind)
                        .and_then(|format| {
                            format
                                .options
                                .iter_mut()
                                .find(|option| option.key == override_entry.key)
                        })
                    {
                        option.label = override_entry.label;
                        option.description = override_entry.description;
                    } else {
                        defaults.setting_help.push(override_entry);
                    }
                }
                parsed = defaults;
                parsed.validate()?;
                (parsed, true)
            } else {
                parsed.validate()?;
                (parsed, false)
            }
        } else {
            (AppConfig::defaults()?, false)
        };
        let mut store = Self {
            path,
            config: config.clone(),
            session: opened.map(|(session, _)| session),
        };
        if migrated {
            let content =
                serde_json::to_string_pretty(&config).map_err(|error| error.to_string())? + "\n";
            store
                .session
                .as_mut()
                .ok_or("Missing app configuration session.")?
                .save(&content, true, true)?;
        } else if store.session.is_none() {
            store.save(config)?;
        }
        Ok(store)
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
            #[cfg(target_os = "linux")]
            let anchored = PathBuf::from(format!("/proc/self/fd/{}", directory.as_raw_fd()));
            #[cfg(target_os = "linux")]
            let mut temp = tempfile::Builder::new()
                .prefix(".dottinker-config-")
                .tempfile_in(&anchored)
                .map_err(|e| format!("Cannot stage app configuration: {e}"))?;
            #[cfg(target_os = "macos")]
            let mut temp = crate::file_session::AnchoredTempFile::create(
                &directory,
                parent,
                ".dottinker-config-",
            )
            .map_err(|e| format!("Cannot stage app configuration: {e}"))?;
            temp.as_file_mut()
                .write_all(content.as_bytes())
                .and_then(|_| temp.as_file().sync_all())
                .map_err(|e| format!("Cannot write app configuration: {e}"))?;
            check_directory()?;
            let name = self
                .path
                .file_name()
                .ok_or("Configuration has no file name.")?;
            #[cfg(target_os = "linux")]
            temp.persist_noclobber(anchored.join(name)).map_err(|e| {
                format!(
                    "Cannot create app configuration (it may have appeared since loading): {}",
                    e.error
                )
            })?;
            #[cfg(target_os = "macos")]
            temp.persist_noclobber(name).map_err(|e| {
                format!("Cannot create app configuration (it may have appeared since loading): {e}")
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
    fn initializes_full_catalog_on_disk_and_persists_edits() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dottinker/config.json");
        let mut store = ConfigStore::load(path.clone()).unwrap();
        let disk: AppConfig = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert!(disk.formats.len() > 20);
        assert!(!disk.file_help.is_empty());
        let mut config = store.config().clone();
        let kitty = config.formats.iter_mut().find(|f| f.id == "kitty").unwrap();
        kitty.matches[0].suffix = "/custom.conf".into();
        let size = kitty
            .options
            .iter_mut()
            .find(|o| o.key == "font_size")
            .unwrap();
        size.max = Some(20.0);
        size.description = "Custom size".into();
        store.save(config).unwrap();
        let reloaded = ConfigStore::load(path).unwrap();
        assert_eq!(
            reloaded
                .config()
                .format_for_path("/u/kitty/custom.conf")
                .unwrap()
                .id,
            "kitty"
        );
        assert!(reloaded
            .config()
            .format_for_path("/u/kitty/kitty.conf")
            .is_none());
        assert!(crate::guided::set_configured_option(
            reloaded.config(),
            "kitty",
            "font_size",
            "21",
            ""
        )
        .is_err());
        assert!(crate::guided::set_configured_option(
            reloaded.config(),
            "kitty",
            "font_size",
            "19",
            ""
        )
        .is_ok());
        assert_eq!(
            reloaded.config().formats[0].options[1].description,
            "Custom size"
        );
    }

    #[test]
    fn migrates_version_one_and_backs_up_original() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        let defaults = AppConfig::defaults().unwrap();
        let original = serde_json::json!({
            "version": 1,
            "profiles": [{
                "id": "example", "pathSuffix": ".example", "name": "Example",
                "about": "", "what": "", "impact": "", "template": "none", "settings": []
            }],
            "fileHelp": [{
                "pattern": defaults.file_help[0].pattern, "app": "Changed app",
                "about": "", "what": "Changed file", "impact": ""
            }],
            "settingHelp": [{
                "kind": "kitty", "key": "font_size", "label": "Changed size",
                "description": "Changed setting"
            }],
            "extensionHelp": [{ "extension": defaults.extension_help[0].extension, "description": "Changed extension" }]
        }).to_string();
        fs::write(&path, &original).unwrap();
        let store = ConfigStore::load(path.clone()).unwrap();
        assert_eq!(store.config().version, 2);
        assert_eq!(store.config().profiles[0].id, "example");
        assert_eq!(store.config().file_help[0].what, "Changed file");
        assert_eq!(
            store.config().extension_help[0].description,
            "Changed extension"
        );
        let kitty = store
            .config()
            .formats
            .iter()
            .find(|f| f.id == "kitty")
            .unwrap();
        assert_eq!(
            kitty
                .options
                .iter()
                .find(|o| o.key == "font_size")
                .unwrap()
                .description,
            "Changed setting"
        );
        assert_eq!(ConfigStore::load(path).unwrap().config().version, 2);
        assert!(fs::read_dir(dir.path()).unwrap().any(|entry| {
            let entry = entry.unwrap();
            entry
                .file_name()
                .to_string_lossy()
                .starts_with(".dottinker-backup-")
                && fs::read_to_string(entry.path()).unwrap() == original
        }));
    }

    #[test]
    fn rejects_invalid_guided_metadata_without_saving() {
        let mut config = AppConfig::defaults().unwrap();
        config.formats[0].id = "none".into();
        assert!(config.validate().is_err());
        config.formats[0].id = "kitty".into();
        let option = &mut config.formats[0].options[1];
        option.example = "invalid".into();
        assert!(config.validate().is_err());
        let option = &mut config.formats[0].options[1];
        option.example = "12".into();
        option.choices = vec!["12".into(), "999".into()];
        assert!(config.validate().is_err());
    }

    #[test]
    fn saves_and_reloads_and_detects_external_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dottinker/config.json");
        let mut store = ConfigStore::load(path.clone()).unwrap();
        let config = AppConfig::empty();
        store.save(config.clone()).unwrap();
        assert_eq!(ConfigStore::load(path.clone()).unwrap().config.version, 2);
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
    fn refuses_to_overwrite_a_file_that_appears_before_initial_save() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        let mut store = ConfigStore {
            path: path.clone(),
            config: AppConfig::empty(),
            session: None,
        };
        fs::write(&path, "external").unwrap();

        assert!(store
            .save(AppConfig::empty())
            .unwrap_err()
            .contains("may have appeared"));
        assert_eq!(fs::read_to_string(path).unwrap(), "external");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        assert!(store.session.is_none());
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
