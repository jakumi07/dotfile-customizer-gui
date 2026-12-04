use std::collections::HashSet;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const SAMPLE_SIZE: u64 = 8192;
const MAX_VISITS: usize = 100_000;
const MAX_APP_ROOT_ENTRIES: usize = 10_000;

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub scan_id: String,
    pub visited: usize,
    pub found: usize,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub app: String,
    pub name: String,
    pub path: String,
    pub format: String,
    pub support: String,
    pub location: String,
}

#[derive(Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanWarnings {
    pub inaccessible: usize,
    pub outside_boundary: usize,
    pub non_utf8_paths: usize,
    pub invalid_xdg_paths: usize,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub files: Vec<Candidate>,
    pub warnings: ScanWarnings,
    pub cancelled: bool,
    pub limited: bool,
    pub visited: usize,
}

struct Root {
    path: PathBuf,
    app: Option<String>,
    required: bool,
}

struct Scanner<'a, F: FnMut(usize, usize)> {
    home: PathBuf,
    etc: PathBuf,
    allowed_roots: Vec<PathBuf>,
    directories: HashSet<PathBuf>,
    files_seen: HashSet<PathBuf>,
    files: Vec<Candidate>,
    warnings: ScanWarnings,
    visited: usize,
    max_visits: usize,
    limited: bool,
    cancelled: &'a AtomicBool,
    config: &'a crate::app_config::AppConfig,
    progress: F,
    last_progress: Instant,
}

// Directories holding caches, logs, history and browser/Electron storage rather than settings.
fn is_noise_dir(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    matches!(
        name.as_str(),
        "cache"
            | ".cache"
            | "caches"
            | "code cache"
            | "gpucache"
            | "shadercache"
            | "cachedprofilesdata"
            | "cacheddata"
            | "history"
            | "logs"
            | "log"
            | "crashpad"
            | "leveldb"
            | "local storage"
            | "session storage"
            | "indexeddb"
            | "service worker"
            | "blob_storage"
            | "databases"
            | "sync data"
            | "shared_proto_db"
            | "partitions"
            | "node_modules"
            | ".git"
            | "extensions"
            | "trash"
            | "optguidepredictionmodels"
            | "workspacestorage"
            | "globalstorage"
            | "file system"
            | "datareporting"
            | "storage"
            | "sessionstore-backups"
            | "crash reports"
            | "minidumps"
            | "backups"
    )
}

fn is_candidate_name(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    let name = name.to_ascii_lowercase();
    if matches!(
        name.as_str(),
        ".netrc" | ".npmrc" | ".pypirc" | ".git-credentials"
    ) || name.starts_with(".dottinker-backup-")
        || name.starts_with(".dottinker-stage-")
        || name.starts_with(".dottinker-config-")
        || name.starts_with(".dotfile-customizer-backup-")
        || name.starts_with(".dotfile-customizer-stage-")
        || ["credential", "password", "secret", "token", "cookie"]
            .iter()
            .any(|term| name.contains(term))
    {
        return false;
    }
    if name.starts_with("readme") || name.starts_with("license") || name.starts_with("copying") {
        return false;
    }
    if matches!(name.as_str(), "log" | "lock" | "current" | "identity")
        || name.starts_with("log.")
        || name.starts_with("manifest-")
        || name.ends_with("_history")
        || name.ends_with(".pb.txt")
    {
        return false;
    }
    !matches!(
        path.extension()
            .and_then(|ext| ext.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some(
            "xml"
                | "html"
                | "css"
                | "js"
                | "ts"
                | "py"
                | "lua"
                | "md"
                | "log"
                | "sh"
                | "bash"
                | "rs"
                | "c"
                | "h"
                | "frag"
                | "vert"
                | "svg"
                | "cache"
                | "pb"
                | "sqlite"
                | "db"
                | "lock"
                | "bak"
                | "old"
                | "pem"
                | "key"
                | "crt"
        )
    )
}

fn looks_text(sample: &[u8]) -> bool {
    if sample
        .iter()
        .any(|byte| *byte == 0 || (*byte < 32 && !matches!(*byte, b'\n' | b'\r' | b'\t')))
    {
        return false;
    }
    // A sample may end partway through a UTF-8 character.
    let text = match std::str::from_utf8(sample) {
        Ok(text) => text,
        Err(error) if error.error_len().is_none() => {
            std::str::from_utf8(&sample[..error.valid_up_to()]).unwrap_or("")
        }
        Err(_) => return false,
    };
    let _ = text;
    true
}

fn looks_editable(sample: &[u8]) -> bool {
    if !looks_text(sample) {
        return false;
    }
    let text = String::from_utf8_lossy(sample);
    text.lines().any(|line| {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            return false;
        }
        if let Some((key, _)) = line.split_once('=') {
            return !key.trim().is_empty();
        }
        line.find(char::is_whitespace)
            .is_some_and(|index| index > 0)
    })
}

fn classify<'a>(path: &Path, config: &'a crate::app_config::AppConfig) -> (&'a str, &'static str) {
    let standard = match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("json") => ("JSON", "text and syntax check"),
        Some("toml") => ("TOML", "text and syntax check"),
        Some("jsonc") => ("JSONC", "unvalidated text"),
        Some("yaml" | "yml") => ("YAML", "unvalidated text"),
        _ => ("Unknown", "unvalidated text"),
    };
    match config.format_for_path(path.to_str().unwrap_or("")) {
        Some(format) => (
            format.scan_label.as_str(),
            if format.options.is_empty() {
                standard.1
            } else {
                "guided options"
            },
        ),
        None => standard,
    }
}

impl<F: FnMut(usize, usize)> Scanner<'_, F> {
    fn visit(&mut self) -> bool {
        if self.visited >= self.max_visits {
            self.limited = true;
            return false;
        }
        self.visited += 1;
        self.report_progress(false);
        true
    }

    fn report_progress(&mut self, force: bool) {
        if force
            || self.visited % 1024 == 0
            || self.last_progress.elapsed() >= Duration::from_millis(200)
        {
            (self.progress)(self.visited, self.files.len());
            self.last_progress = Instant::now();
        }
    }

    fn within_scan_boundary(&self, path: &Path) -> bool {
        if path == self.home || path == Path::new("/") {
            return false;
        }
        path.starts_with(&self.home)
            || path.starts_with(&self.etc)
            || self.allowed_roots.iter().any(|root| path.starts_with(root))
    }

    fn add_file(&mut self, path: &Path, app: String) {
        let Some(path_str) = path.to_str() else {
            self.warnings.non_utf8_paths += 1;
            return;
        };
        if !is_candidate_name(path) {
            return;
        }
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            self.warnings.non_utf8_paths += 1;
            return;
        };
        let canonical = match fs::canonicalize(path) {
            Ok(path) => path,
            Err(_) => {
                self.warnings.inaccessible += 1;
                return;
            }
        };
        if !self.within_scan_boundary(&canonical) {
            self.warnings.outside_boundary += 1;
            return;
        }
        if self.files_seen.contains(&canonical) {
            return;
        }
        match fs::metadata(path) {
            Ok(metadata) if !metadata.is_file() => return,
            Ok(_) => {}
            Err(_) => {
                self.warnings.inaccessible += 1;
                return;
            }
        }
        let file = match crate::file_session::open_regular(&canonical) {
            Ok((file, _)) => file,
            Err(_) => {
                self.warnings.inaccessible += 1;
                return;
            }
        };
        let mut sample = Vec::new();
        if file.take(SAMPLE_SIZE).read_to_end(&mut sample).is_err() {
            self.warnings.inaccessible += 1;
            return;
        }
        let profile = self
            .config
            .profiles
            .iter()
            .filter(|profile| {
                !profile.path_suffix.is_empty() && path_str.ends_with(&profile.path_suffix)
            })
            .max_by_key(|profile| profile.path_suffix.len());
        let (format, support) = match profile {
            Some(profile) => (
                profile.name.as_str(),
                if profile.settings.iter().any(|setting| setting.guided) {
                    "guided options"
                } else if matches!(
                    path.extension()
                        .and_then(|ext| ext.to_str())
                        .map(str::to_ascii_lowercase)
                        .as_deref(),
                    Some("json" | "toml")
                ) {
                    "text and syntax check"
                } else {
                    "unvalidated text"
                },
            ),
            None => classify(path, self.config),
        };
        let structured = matches!(
            path.extension().and_then(|ext| ext.to_str()),
            Some("json" | "jsonc" | "yaml" | "yml" | "toml")
        );
        if looks_editable(&sample)
            || (profile.is_some() && looks_text(&sample))
            || ((support == "guided options" || structured) && looks_text(&sample))
        {
            let location = if canonical.starts_with(&self.home) {
                "user"
            } else if canonical.starts_with(&self.etc) {
                "system"
            } else {
                "external"
            };
            self.files_seen.insert(canonical);
            self.files.push(Candidate {
                app: profile.map(|profile| profile.name.clone()).unwrap_or(app),
                name: name.to_string(),
                path: path_str.to_string(),
                format: format.to_string(),
                support: support.to_string(),
                location: location.to_string(),
            });
        }
    }

    fn scan_root(&mut self, root: &Root) {
        let mut stack = vec![root.path.clone()];
        while let Some(dir) = stack.pop() {
            if self.cancelled.load(Ordering::Relaxed) {
                return;
            }
            let canonical = match fs::canonicalize(&dir) {
                Ok(path) => path,
                Err(error)
                    if error.kind() == io::ErrorKind::NotFound
                        && dir == root.path
                        && !root.required =>
                {
                    if fs::symlink_metadata(&dir).is_ok() {
                        self.warnings.inaccessible += 1;
                    }
                    continue;
                }
                Err(_) => {
                    self.warnings.inaccessible += 1;
                    continue;
                }
            };
            if !self.within_scan_boundary(&canonical) {
                self.warnings.outside_boundary += 1;
                continue;
            }
            // Track resolved paths to avoid both symlink cycles and duplicate scans.
            if !self.directories.insert(canonical) {
                continue;
            }
            let entries = match fs::read_dir(&dir) {
                Ok(entries) => entries,
                Err(_) => {
                    self.warnings.inaccessible += 1;
                    continue;
                }
            };
            for entry in entries {
                if self.cancelled.load(Ordering::Relaxed) {
                    return;
                }
                if !self.visit() {
                    return;
                }
                let entry = match entry {
                    Ok(entry) => entry,
                    Err(_) => {
                        self.warnings.inaccessible += 1;
                        continue;
                    }
                };
                let path = entry.path();
                if path.to_str().is_none() {
                    self.warnings.non_utf8_paths += 1;
                    continue;
                }
                let metadata = match fs::metadata(&path) {
                    Ok(metadata) => metadata,
                    Err(_) => {
                        self.warnings.inaccessible += 1;
                        continue;
                    }
                };
                if metadata.is_dir() {
                    if !path
                        .file_name()
                        .and_then(|name| name.to_str())
                        .is_some_and(is_noise_dir)
                    {
                        stack.push(path);
                    }
                } else if metadata.is_file() {
                    let app = root.app.clone().unwrap_or_else(|| {
                        let relative = path.strip_prefix(&root.path).unwrap_or(&path);
                        let mut parts = relative.components();
                        let first = parts.next().and_then(|part| part.as_os_str().to_str());
                        if parts.next().is_some() {
                            first.unwrap_or("Other").to_string()
                        } else {
                            inferred_name(&path)
                        }
                    });
                    self.add_file(&path, app);
                }
            }
        }
    }
}

fn inferred_name(path: &Path) -> String {
    path.file_stem()
        .and_then(|name| name.to_str())
        .map(|name| name.trim_start_matches('.').trim_end_matches("rc"))
        .filter(|name| !name.is_empty())
        .unwrap_or("Other")
        .to_string()
}

fn add_app_roots(
    base: &Path,
    suffixes: &[&str],
    roots: &mut Vec<Root>,
    warnings: &mut ScanWarnings,
    cancelled: &AtomicBool,
    limited: &mut bool,
) {
    let entries = match fs::read_dir(base) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return,
        Err(_) => {
            warnings.inaccessible += 1;
            return;
        }
    };
    for (count, entry) in entries.enumerate() {
        if count >= MAX_APP_ROOT_ENTRIES {
            *limited = true;
            break;
        }
        if cancelled.load(Ordering::Relaxed) {
            return;
        }
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => {
                warnings.inaccessible += 1;
                continue;
            }
        };
        let Some(app) = entry.file_name().to_str().map(str::to_owned) else {
            warnings.non_utf8_paths += 1;
            continue;
        };
        for suffix in suffixes {
            roots.push(Root {
                path: entry.path().join(suffix),
                app: Some(app.clone()),
                required: false,
            });
        }
    }
}

fn absolute_xdg(value: Option<&str>, default: &Path, warnings: &mut ScanWarnings) -> PathBuf {
    match value.filter(|value| !value.is_empty()) {
        Some(value) if Path::new(value).is_absolute() => PathBuf::from(value),
        Some(_) => {
            warnings.invalid_xdg_paths += 1;
            default.to_path_buf()
        }
        None => default.to_path_buf(),
    }
}

fn scan(
    home: PathBuf,
    etc: PathBuf,
    xdg_home: Option<&str>,
    xdg_dirs: Option<&str>,
    xdg_data_home: Option<&str>,
    include_system: bool,
    max_visits: usize,
    cancelled: &AtomicBool,
    config: &crate::app_config::AppConfig,
    progress: impl FnMut(usize, usize),
) -> Result<ScanResult, String> {
    // System locations are opt-in: most users only want their own settings.
    let xdg_dirs = xdg_dirs.filter(|_| include_system);
    let home = fs::canonicalize(&home)
        .map_err(|error| format!("Cannot access home directory: {error}"))?;
    let etc = fs::canonicalize(&etc).unwrap_or(etc);
    let mut warnings = ScanWarnings::default();
    let config_home = absolute_xdg(xdg_home, &home.join(".config"), &mut warnings);
    let explicit_home =
        xdg_home.filter(|value| !value.is_empty() && Path::new(value).is_absolute());
    let mut roots = vec![Root {
        path: config_home.clone(),
        app: None,
        required: explicit_home.is_some(),
    }];
    let data_home = absolute_xdg(xdg_data_home, &home.join(".local/share"), &mut warnings);
    roots.push(Root {
        path: data_home.join("konsole"),
        app: Some("konsole".to_string()),
        required: false,
    });
    // Legacy ~/.config remains useful when XDG_CONFIG_HOME points elsewhere.
    if config_home != home.join(".config") {
        roots.push(Root {
            path: home.join(".config"),
            app: None,
            required: false,
        });
    }
    let mut roots_limited = false;
    add_app_roots(
        &home.join(".var/app"),
        &["config"],
        &mut roots,
        &mut warnings,
        cancelled,
        &mut roots_limited,
    );
    add_app_roots(
        &home.join("snap"),
        &["current/.config", "common/.config"],
        &mut roots,
        &mut warnings,
        cancelled,
        &mut roots_limited,
    );
    if include_system {
        let dirs = xdg_dirs
            .filter(|value| !value.is_empty())
            .unwrap_or("/etc/xdg");
        for dir in dirs.split(':') {
            if Path::new(dir).is_absolute() {
                roots.push(Root {
                    path: PathBuf::from(dir),
                    app: None,
                    required: xdg_dirs.is_some_and(|value| !value.is_empty()),
                });
            } else {
                warnings.invalid_xdg_paths += 1;
            }
        }
        roots.push(Root {
            path: etc.clone(),
            app: None,
            required: true,
        });
    }
    let mut allowed_roots = Vec::new();
    let explicit_dirs = xdg_dirs.filter(|value| !value.is_empty()).unwrap_or("");
    for path in explicit_home
        .into_iter()
        .chain(xdg_data_home.filter(|value| !value.is_empty() && Path::new(value).is_absolute()))
        .chain(
            explicit_dirs
                .split(':')
                .filter(|value| Path::new(value).is_absolute()),
        )
        .map(Path::new)
    {
        if let Ok(canonical) = fs::canonicalize(path) {
            if !home.starts_with(&canonical) {
                allowed_roots.push(canonical);
            } else {
                warnings.outside_boundary += 1;
            }
        }
    }
    let mut scanner = Scanner {
        home: home.clone(),
        etc,
        allowed_roots,
        directories: HashSet::new(),
        files_seen: HashSet::new(),
        files: Vec::new(),
        warnings,
        visited: 0,
        max_visits,
        limited: false,
        cancelled,
        config,
        progress,
        last_progress: Instant::now(),
    };
    match fs::read_dir(&home) {
        Ok(entries) => {
            for entry in entries {
                if cancelled.load(Ordering::Relaxed) {
                    break;
                }
                if !scanner.visit() {
                    break;
                }
                match entry {
                    Ok(entry)
                        if entry.file_name().to_string_lossy().starts_with('.')
                            && entry.path() != home.join(".config") =>
                    {
                        scanner.add_file(&entry.path(), inferred_name(&entry.path()));
                    }
                    Ok(_) => {}
                    Err(_) => scanner.warnings.inaccessible += 1,
                }
            }
        }
        Err(_) => scanner.warnings.inaccessible += 1,
    }
    for (relative, app) in [
        (".atuin/config.toml", "atuin"),
        (".cargo/config.toml", "cargo"),
        (".cargo/config", "cargo"),
    ] {
        if cancelled.load(Ordering::Relaxed) || !scanner.visit() {
            break;
        }
        let path = home.join(relative);
        match fs::symlink_metadata(&path) {
            Ok(_) => scanner.add_file(&path, app.to_string()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => scanner.warnings.inaccessible += 1,
        }
    }
    for root in &roots {
        if cancelled.load(Ordering::Relaxed) || scanner.limited {
            break;
        }
        scanner.scan_root(root);
    }
    scanner.files.sort_by(|a, b| {
        a.app
            .to_lowercase()
            .cmp(&b.app.to_lowercase())
            .then_with(|| a.path.cmp(&b.path))
    });
    scanner.report_progress(true);
    Ok(ScanResult {
        files: scanner.files,
        warnings: scanner.warnings,
        cancelled: cancelled.load(Ordering::Relaxed),
        limited: scanner.limited || roots_limited,
        visited: scanner.visited,
    })
}

pub fn scan_system(
    include_system: bool,
    cancelled: &AtomicBool,
    config: &crate::app_config::AppConfig,
    progress: impl FnMut(usize, usize),
) -> Result<ScanResult, String> {
    let home = std::env::var_os("HOME")
        .ok_or("HOME is not set; cannot find user configuration locations.")?;
    let home = PathBuf::from(home);
    if !home.is_absolute() {
        return Err("HOME must be an absolute path.".to_string());
    }
    if home.to_str().is_none() {
        return Err("HOME contains a non-UTF-8 path that the editor cannot open.".to_string());
    }
    let mut invalid_xdg = 0;
    let mut read_xdg = |name| match std::env::var(name) {
        Ok(value) => Some(value),
        Err(std::env::VarError::NotPresent) => None,
        Err(std::env::VarError::NotUnicode(_)) => {
            invalid_xdg += 1;
            None
        }
    };
    let xdg_home = read_xdg("XDG_CONFIG_HOME");
    let xdg_dirs = read_xdg("XDG_CONFIG_DIRS");
    let xdg_data_home = read_xdg("XDG_DATA_HOME");
    let mut result = scan(
        home,
        PathBuf::from("/etc"),
        xdg_home.as_deref(),
        xdg_dirs.as_deref(),
        xdg_data_home.as_deref(),
        include_system,
        MAX_VISITS,
        cancelled,
        config,
        progress,
    )?;
    result.warnings.invalid_xdg_paths += invalid_xdg;
    Ok(result)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::ffi::OsString;
    use std::os::unix::ffi::OsStringExt;
    use std::os::unix::fs::symlink;

    struct Fixture {
        _temp: tempfile::TempDir,
        base: PathBuf,
        home: PathBuf,
        etc: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let temp = tempfile::tempdir().unwrap();
            let base = temp.path().to_path_buf();
            let home = base.join("home");
            let etc = base.join("etc");
            fs::create_dir_all(&home).unwrap();
            fs::create_dir_all(etc.join("xdg")).unwrap();
            Self {
                _temp: temp,
                base,
                home,
                etc,
            }
        }

        fn write(&self, path: &Path, content: &[u8]) {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, content).unwrap();
        }

        fn run(&self, xdg_home: Option<&str>, dirs: Option<&str>) -> ScanResult {
            self.run_with(xdg_home, dirs, true)
        }

        fn run_with(
            &self,
            xdg_home: Option<&str>,
            dirs: Option<&str>,
            include_system: bool,
        ) -> ScanResult {
            let default_dirs = self.etc.join("xdg").to_str().unwrap().to_string();
            scan(
                self.home.clone(),
                self.etc.clone(),
                xdg_home,
                Some(dirs.unwrap_or(&default_dirs)),
                None,
                include_system,
                MAX_VISITS,
                &AtomicBool::new(false),
                &crate::app_config::AppConfig::defaults().unwrap(),
                |_, _| {},
            )
            .unwrap()
        }
    }

    #[test]
    fn custom_profiles_find_text_without_bypassing_filename_exclusions() {
        let fixture = Fixture::new();
        let candidate = fixture.home.join(".config/example/settings.special");
        let excluded = fixture.home.join(".config/example/private.key");
        let builtin = fixture.home.join(".config/kitty/kitty.conf");
        fixture.write(&candidate, b"# empty settings\n");
        fixture.write(&excluded, b"# sensitive\n");
        fixture.write(&builtin, b"# empty settings\n");
        let profile = |id: &str, suffix: &str| crate::app_config::Profile {
            id: id.into(),
            path_suffix: suffix.into(),
            name: "Example".into(),
            about: String::new(),
            what: String::new(),
            impact: String::new(),
            template: crate::app_config::Template::None,
            settings: vec![],
        };
        let mut config = crate::app_config::AppConfig::empty();
        config.profiles = vec![
            profile("special", ".special"),
            profile("key", ".key"),
            profile("override", "/kitty/kitty.conf"),
        ];
        let result = scan(
            fixture.home.clone(),
            fixture.etc.clone(),
            None,
            None,
            None,
            false,
            MAX_VISITS,
            &AtomicBool::new(false),
            &config,
            |_, _| {},
        )
        .unwrap();
        let item = result
            .files
            .iter()
            .find(|item| item.path == candidate.to_str().unwrap())
            .unwrap();
        assert_eq!(item.format, "Example");
        assert_eq!(item.support, "unvalidated text");
        assert_eq!(
            result
                .files
                .iter()
                .find(|item| item.path == builtin.to_str().unwrap())
                .unwrap()
                .support,
            "unvalidated text"
        );
        assert!(!result
            .files
            .iter()
            .any(|item| item.path == excluded.to_str().unwrap()));
        config.profiles[0].template = crate::app_config::Template::FlatEquals;
        config.profiles[0]
            .settings
            .push(crate::app_config::Setting {
                key: "size".into(),
                label: "Size".into(),
                description: "".into(),
                example: "1".into(),
                choices: vec![],
                guided: true,
            });
        let result = scan(
            fixture.home.clone(),
            fixture.etc.clone(),
            None,
            None,
            None,
            false,
            MAX_VISITS,
            &AtomicBool::new(false),
            &config,
            |_, _| {},
        )
        .unwrap();
        assert_eq!(
            result
                .files
                .iter()
                .find(|item| item.path == candidate.to_str().unwrap())
                .unwrap()
                .support,
            "guided options"
        );
    }

    #[test]
    fn discovers_user_sandbox_and_system_candidates_and_filters_non_config() {
        let fixture = Fixture::new();
        let cases = [
            (fixture.home.join(".bashrc"), "bash"),
            (fixture.home.join(".config/kitty/kitty.conf"), "kitty"),
            (fixture.home.join(".config/kitty/settings.json"), "kitty"),
            (
                fixture.home.join(".local/share/konsole/Example.profile"),
                "konsole",
            ),
            (
                fixture
                    .home
                    .join(".var/app/org.example.App/config/example/config"),
                "org.example.App",
            ),
            (
                fixture
                    .home
                    .join("snap/editor/current/.config/editor/config"),
                "editor",
            ),
            (fixture.etc.join("xdg/example/config.ini"), "example"),
            (fixture.etc.join("service/service.conf"), "service"),
        ];
        for (path, _) in &cases {
            fixture.write(path, b"# configuration\nsetting = value\n");
        }
        fixture.write(
            &fixture.home.join(".config/kitty/binary.conf"),
            b"key=\0binary",
        );
        fixture.write(
            &fixture.home.join(".config/kitty/README"),
            b"not a configuration file",
        );
        fixture.write(
            &fixture.home.join(".config/kitty/settings.json"),
            b"{\"setting\": true}",
        );
        fixture.write(
            &fixture.home.join("Documents/unrelated.conf"),
            b"key=value\n",
        );

        fixture.write(
            &fixture.home.join(".config/kitty/Cache/entry.conf"),
            b"key=value\n",
        );
        fixture.write(
            &fixture.home.join(".config/kitty/Local Storage/leveldb/LOG"),
            b"key=value\n",
        );

        let result = fixture.run(None, None);
        assert_eq!(result.files.len(), cases.len());
        for (path, app) in cases {
            assert!(result
                .files
                .iter()
                .any(|file| file.path == path.to_str().unwrap() && file.app == app));
        }
        assert!(!result.cancelled);
        assert_eq!(result.warnings.inaccessible, 0);
    }

    #[test]
    fn scan_stops_at_visit_limit_and_reports_incomplete_results() {
        let fixture = Fixture::new();
        fixture.write(&fixture.home.join(".config/app/one.conf"), b"a=b\n");
        fixture.write(&fixture.home.join(".config/app/two.conf"), b"c=d\n");
        let result = scan(
            fixture.home.clone(),
            fixture.etc.clone(),
            None,
            None,
            None,
            false,
            1,
            &AtomicBool::new(false),
            &crate::app_config::AppConfig::defaults().unwrap(),
            |_, _| {},
        )
        .unwrap();
        assert!(result.limited);
        assert_eq!(result.visited, 1);
        assert!(!result.cancelled);
    }

    #[test]
    fn discovers_empty_terminal_files_and_structured_configs() {
        let fixture = Fixture::new();
        let kitty = fixture.home.join(".config/kitty/kitty.conf");
        let profile = fixture.home.join(".local/share/konsole/Example.profile");
        let yaml = fixture.home.join(".config/app/settings.yaml");
        fixture.write(&kitty, b"# example only\n");
        fixture.write(&profile, b"");
        fixture.write(&yaml, b"theme: dark\n");
        fixture.write(
            &fixture.home.join(".config/app/credentials.json"),
            b"{\"token\": \"example\"}\n",
        );
        fixture.write(
            &fixture.home.join(".config/app/.dottinker-backup-example"),
            b"key=value\n",
        );
        fixture.write(
            &fixture
                .home
                .join(".config/app/.dotfile-customizer-backup-legacy"),
            b"key=value\n",
        );
        let result = fixture.run(None, None);
        for path in [kitty, profile, yaml] {
            assert!(result
                .files
                .iter()
                .any(|file| file.path == path.to_str().unwrap()));
        }

        assert!(result.files.iter().any(|file| file.name == "kitty.conf"
            && file.support == "guided options"
            && file.location == "user"));
        assert!(result
            .files
            .iter()
            .any(|file| file.name == "settings.yaml" && file.support == "unvalidated text"));
        assert!(!result
            .files
            .iter()
            .any(|file| file.name == "credentials.json"));
        assert!(!result
            .files
            .iter()
            .any(|file| file.name.starts_with(".dottinker-backup-")
                || file.name.starts_with(".dotfile-customizer-backup-")));
    }

    #[test]
    fn discovers_new_guided_formats_even_when_empty() {
        let fixture = Fixture::new();
        let paths = [
            fixture.home.join(".gitconfig"),
            fixture.home.join(".config/git/config"),
            fixture.home.join(".config/starship.toml"),
            fixture.home.join(".config/dunst/dunstrc"),
            fixture.home.join(".atuin/config.toml"),
            fixture.home.join(".cargo/config.toml"),
        ];
        for path in &paths {
            fixture.write(path, b"");
        }

        let result = fixture.run(None, None);
        for path in paths {
            assert!(
                result
                    .files
                    .iter()
                    .any(|file| file.path == path.to_str().unwrap()
                        && file.support == "guided options"),
                "Missing {}",
                path.display()
            );
        }
    }

    #[test]
    fn classifies_additional_formats() {
        let paths = [
            "/home/u/.config/helix/config.toml",
            "/home/u/.config/yazi/yazi.toml",
            "/home/u/.atuin/config.toml",
            "/home/u/rustfmt.toml",
            "/home/u/.cargo/config.toml",
            "/etc/systemd/journald.conf",
            "/etc/systemd/logind.conf",
            "/etc/systemd/resolved.conf",
            "/etc/systemd/timesyncd.conf",
            "/etc/systemd/coredump.conf",
            "/home/u/.config/gtk-4.0/settings.ini",
            "/home/u/.config/foot/foot.ini",
            "/home/u/.editorconfig",
            "/home/u/.config/mako/config",
            "/home/u/.config/mpv/mpv.conf",
        ];
        for path in paths {
            assert_eq!(
                classify(
                    Path::new(path),
                    &crate::app_config::AppConfig::defaults().unwrap()
                )
                .1,
                "guided options",
                "{path}"
            );
        }
        assert_eq!(
            classify(
                Path::new("/home/u/.config/other/config"),
                &crate::app_config::AppConfig::defaults().unwrap()
            )
            .1,
            "unvalidated text"
        );
    }

    #[test]
    fn classifies_using_modified_format_definitions() {
        let mut config = crate::app_config::AppConfig::defaults().unwrap();
        config.formats[0].matches[0].suffix = "/custom.conf".into();
        config.formats[0].scan_label = "Custom terminal".into();
        assert_eq!(
            classify(Path::new("/home/u/kitty/custom.conf"), &config),
            ("Custom terminal", "guided options")
        );
        assert_eq!(
            classify(Path::new("/home/u/kitty/kitty.conf"), &config).1,
            "unvalidated text"
        );
        config.formats[0].options.clear();
        assert_eq!(
            classify(Path::new("/home/u/kitty/custom.conf"), &config).1,
            "unvalidated text"
        );
    }

    #[test]
    fn json_format_classification_respects_custom_profile_precedence() {
        let fixture = Fixture::new();
        let candidate = fixture.home.join(".config/example/claude.json");
        fixture.write(&candidate, b"{\"enabled\":true}");
        let mut config = crate::app_config::AppConfig::defaults().unwrap();
        let mut format = config.formats[0].clone();
        format.syntax = crate::app_config::Syntax::Json;
        format.scan_label = "JSON guided".into();
        format.matches = vec![crate::app_config::FormatMatch {
            suffix: "/claude.json".into(),
            component: None,
        }];
        config.formats.push(format);
        assert_eq!(
            classify(&candidate, &config),
            ("JSON guided", "guided options")
        );
        config.profiles.push(crate::app_config::Profile {
            id: "override".into(),
            path_suffix: "/claude.json".into(),
            name: "Custom".into(),
            about: String::new(),
            what: String::new(),
            impact: String::new(),
            template: crate::app_config::Template::None,
            settings: vec![],
        });
        let result = scan(
            fixture.home.clone(),
            fixture.etc.clone(),
            None,
            None,
            None,
            false,
            MAX_VISITS,
            &AtomicBool::new(false),
            &config,
            |_, _| {},
        )
        .unwrap();
        let file = result
            .files
            .iter()
            .find(|file| file.path == candidate.to_str().unwrap())
            .unwrap();
        assert_eq!(
            (file.format.as_str(), file.support.as_str()),
            ("Custom", "text and syntax check")
        );
    }

    #[test]
    fn respects_xdg_overrides_and_reports_invalid_values() {
        let fixture = Fixture::new();
        let custom = fixture.base.join("custom-config");
        let extra = fixture.base.join("extra-config");
        fixture.write(&custom.join("app/config"), b"enabled=true");
        fixture.write(&extra.join("other/config"), b"option value");
        fixture.write(&fixture.home.join(".config/legacy/config"), b"enabled=true");
        let dirs = format!("{}:relative", extra.display());
        let result = fixture.run(custom.to_str(), Some(&dirs));
        assert_eq!(result.files.len(), 3);
        assert_eq!(result.warnings.invalid_xdg_paths, 1);
        let result = fixture.run(Some("relative"), None);
        assert_eq!(result.warnings.invalid_xdg_paths, 1);
        assert!(result.files.iter().any(|file| file.app == "legacy"));
    }

    #[test]
    fn follows_allowed_links_and_rejects_external_links() {
        let fixture = Fixture::new();
        let config = fixture.home.join(".config/app");
        fixture.write(&config.join("config.conf"), b"key=value\n");
        fixture.write(&fixture.home.join("shared/settings.conf"), b"setting=yes\n");
        fixture.write(&fixture.base.join("outside/hidden.conf"), b"outside=yes\n");
        fixture.write(&fixture.base.join("outside/linked.conf"), b"linked=yes\n");
        symlink(&config, config.join("cycle")).unwrap();
        symlink(fixture.home.join("shared"), config.join("shared")).unwrap();
        symlink(fixture.base.join("outside"), config.join("outside")).unwrap();
        symlink(
            fixture.base.join("outside/linked.conf"),
            config.join("linked.conf"),
        )
        .unwrap();
        symlink(&fixture.home, config.join("entire-home")).unwrap();
        symlink(config.join("config.conf"), config.join("alias.conf")).unwrap();

        let result = fixture.run(None, None);
        assert_eq!(result.files.len(), 2);
        assert_eq!(result.warnings.outside_boundary, 3);
        assert!(result.files.iter().any(|file| file.name == "settings.conf"));
        assert!(!result.files.iter().any(|file| file.name == "linked.conf"));
        assert!(!result.files.iter().any(|file| file.name == "hidden.conf"));
    }

    #[test]
    fn does_not_follow_implicit_config_root_outside_home_but_allows_explicit_xdg_root() {
        let fixture = Fixture::new();
        let external = fixture.base.join("external");
        fixture.write(&external.join("app/config.conf"), b"key=value\n");
        symlink(&external, fixture.home.join(".config")).unwrap();
        let result = fixture.run(None, None);
        assert!(result.files.is_empty());
        assert_eq!(result.warnings.outside_boundary, 1);
        let result = fixture.run(external.to_str(), None);
        assert_eq!(result.files.len(), 1);
    }

    #[test]
    fn reports_non_utf8_paths_and_dangling_links() {
        let fixture = Fixture::new();
        let config = fixture.home.join(".config/app");
        fs::create_dir_all(&config).unwrap();
        let invalid = OsString::from_vec(b"invalid-\xff.conf".to_vec());
        fixture.write(&config.join(invalid), b"key=value\n");
        symlink(config.join("missing"), config.join("broken.conf")).unwrap();
        let result = fixture.run(None, None);
        assert_eq!(result.warnings.non_utf8_paths, 1);
        assert_eq!(result.warnings.inaccessible, 1);
    }

    #[test]
    fn reports_missing_explicit_roots_but_not_missing_optional_roots() {
        let fixture = Fixture::new();
        let missing = fixture.base.join("missing");
        let result = fixture.run(missing.to_str(), None);
        assert_eq!(result.warnings.inaccessible, 1);
        assert_eq!(fixture.run(None, None).warnings.inaccessible, 0);
        symlink(&missing, fixture.home.join(".config")).unwrap();
        assert_eq!(fixture.run(None, None).warnings.inaccessible, 1);
    }

    #[test]
    fn cancellation_returns_partial_results_and_progress() {
        let fixture = Fixture::new();
        let config = fixture.home.join(".config/app");
        for index in 0..1100 {
            fixture.write(&config.join(format!("{index}.conf")), b"key=value\n");
        }
        let cancelled = AtomicBool::new(false);
        let mut updates = Vec::new();
        let dirs = fixture.etc.join("xdg");
        let result = scan(
            fixture.home.clone(),
            fixture.etc.clone(),
            None,
            dirs.to_str(),
            None,
            true,
            MAX_VISITS,
            &cancelled,
            &crate::app_config::AppConfig::defaults().unwrap(),
            |visited, found| {
                updates.push((visited, found));
                if visited >= 1024 {
                    cancelled.store(true, Ordering::Relaxed);
                }
            },
        )
        .unwrap();
        assert!(result.cancelled);
        assert!(!result.files.is_empty());
        assert!(result.files.len() < 1100);
        assert!(!updates.is_empty());
    }

    #[test]
    fn excludes_system_locations_unless_requested() {
        let fixture = Fixture::new();
        fixture.write(&fixture.home.join(".config/app/config"), b"key=value\n");
        fixture.write(&fixture.etc.join("service/service.conf"), b"key=value\n");
        fixture.write(&fixture.etc.join("xdg/other/config"), b"key=value\n");
        let user_only = fixture.run_with(None, None, false);
        assert_eq!(user_only.files.len(), 1);
        assert_eq!(user_only.files[0].app, "app");
        assert_eq!(fixture.run_with(None, None, true).files.len(), 3);
    }
}
