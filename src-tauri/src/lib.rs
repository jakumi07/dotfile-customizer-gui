use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
#[cfg(test)]
use std::{fs, io, path::Path};
use tauri::{Emitter, State};

mod app_config;
mod docs;
pub mod document;
mod file_session;
mod guided;
mod scanner;

#[derive(Default)]
struct ScanState(Mutex<Option<(String, Arc<AtomicBool>)>>);

#[derive(Default)]
struct EditorState(Mutex<Option<file_session::FileSession>>);

#[derive(Default)]
struct AppConfigState(Mutex<Option<app_config::ConfigStore>>);

fn with_config<T>(
    state: &AppConfigState,
    f: impl FnOnce(&mut app_config::ConfigStore) -> Result<T, String>,
) -> Result<T, String> {
    let mut store = state
        .0
        .lock()
        .map_err(|e| format!("App configuration state error: {e}"))?;
    if store.is_none() {
        let path = app_config::config_path()?;
        *store = Some(
            app_config::ConfigStore::load(path.clone())
                .map_err(|error| format!("{}: {error}", path.display()))?,
        );
    }
    f(store.as_mut().ok_or("App configuration is not loaded.")?)
}

#[tauri::command]
fn load_app_config(state: State<'_, AppConfigState>) -> Result<app_config::ConfigView, String> {
    with_config(&state, |store| Ok(store.view()))
}

#[tauri::command]
fn reload_app_config(state: State<'_, AppConfigState>) -> Result<app_config::ConfigView, String> {
    let mut guard = state
        .0
        .lock()
        .map_err(|e| format!("App configuration state error: {e}"))?;
    let path = app_config::config_path()?;
    let store = app_config::ConfigStore::load(path.clone())
        .map_err(|error| format!("{}: {error}", path.display()))?;
    let view = store.view();
    *guard = Some(store);
    Ok(view)
}

#[tauri::command]
fn save_app_config(
    state: State<'_, AppConfigState>,
    config: app_config::AppConfig,
) -> Result<app_config::ConfigView, String> {
    with_config(&state, |store| store.save(config))
}

#[tauri::command]
fn export_app_config(state: State<'_, AppConfigState>) -> Result<app_config::ConfigExport, String> {
    with_config(&state, |store| store.export_config())
}

#[tauri::command]
async fn save_app_config_export(
    state: State<'_, AppConfigState>,
    baseline_id: u64,
) -> Result<Option<String>, String> {
    let selected = rfd::AsyncFileDialog::new()
        .set_title("Export DotTinker configuration")
        .set_file_name("dottinker-config.json")
        .add_filter("JSON", &["json"])
        .save_file()
        .await;
    let Some(file) = selected else {
        return Ok(None);
    };
    let path = file.path();
    let displayed = path
        .to_str()
        .ok_or("The selected export path is not valid UTF-8.")?
        .to_owned();
    with_config(&state, |store| store.save_export(baseline_id, path))?;
    Ok(Some(displayed))
}

#[tauri::command]
fn preview_app_config_import(
    state: State<'_, AppConfigState>,
    baseline_id: u64,
    content: String,
) -> Result<app_config::ImportPreview, String> {
    with_config(&state, |store| store.preview_import(baseline_id, &content))
}

#[tauri::command]
fn confirm_app_config_import(
    state: State<'_, AppConfigState>,
    baseline_id: u64,
    preview_id: u64,
) -> Result<app_config::ConfigView, String> {
    with_config(&state, |store| {
        store.confirm_import(baseline_id, preview_id)
    })
}

#[tauri::command]
fn cancel_app_config_import(
    state: State<'_, AppConfigState>,
    preview_id: u64,
) -> Result<(), String> {
    with_config(&state, |store| store.cancel_import(preview_id))
}

#[tauri::command]
fn open_editor_file(
    state: State<'_, EditorState>,
    path: String,
) -> Result<file_session::OpenedFile, String> {
    let (session, opened) = file_session::FileSession::open(path)?;
    *state
        .0
        .lock()
        .map_err(|e| format!("Editor state error: {e}"))? = Some(session);
    Ok(opened)
}

#[tauri::command]
fn save_editor_file(
    state: State<'_, EditorState>,
    content: String,
    backup: bool,
    validate: bool,
) -> Result<file_session::SaveResult, String> {
    let mut state = state
        .0
        .lock()
        .map_err(|e| format!("Editor state error: {e}"))?;
    state
        .as_mut()
        .ok_or("No file is open.")?
        .save(&content, backup, validate)
}

#[tauri::command]
fn validate_editor_content(state: State<'_, EditorState>, content: String) -> Result<(), String> {
    let state = state
        .0
        .lock()
        .map_err(|e| format!("Editor state error: {e}"))?;
    state.as_ref().ok_or("No file is open.")?.validate(&content)
}

#[tauri::command]
fn set_guided_option(
    state: State<'_, AppConfigState>,
    kind: String,
    key: String,
    value: String,
    content: String,
) -> Result<String, String> {
    if let Some(id) = kind.strip_prefix("custom:") {
        return with_config(&state, |store| {
            guided::set_custom_option(store.config(), id, &key, &value, &content)
        });
    }
    with_config(&state, |store| {
        guided::set_configured_option(store.config(), &kind, &key, &value, &content)
    })
}

#[tauri::command]
fn list_editor_backups(state: State<'_, EditorState>) -> Result<Vec<String>, String> {
    let state = state
        .0
        .lock()
        .map_err(|e| format!("Editor state error: {e}"))?;
    Ok(state.as_ref().ok_or("No file is open.")?.backups())
}

#[tauri::command]
fn read_editor_backup(state: State<'_, EditorState>, path: String) -> Result<String, String> {
    let state = state
        .0
        .lock()
        .map_err(|e| format!("Editor state error: {e}"))?;
    state.as_ref().ok_or("No file is open.")?.read_backup(&path)
}

#[tauri::command]
fn delete_editor_backup(state: State<'_, EditorState>, path: String) -> Result<(), String> {
    let mut state = state
        .0
        .lock()
        .map_err(|e| format!("Editor state error: {e}"))?;
    state
        .as_mut()
        .ok_or("No file is open.")?
        .delete_backup(&path)
}

#[tauri::command]
async fn scan_config_files(
    app: tauri::AppHandle,
    state: State<'_, ScanState>,
    config_state: State<'_, AppConfigState>,
    scan_id: String,
    include_system: bool,
) -> Result<scanner::ScanResult, String> {
    let config = with_config(&config_state, |store| Ok(store.config().clone()))?;
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut active = state
            .0
            .lock()
            .map_err(|error| format!("Scanner state error: {error}"))?;
        if active.is_some() {
            return Err("A scan is already running.".to_string());
        }
        *active = Some((scan_id.clone(), cancelled.clone()));
    }

    let result = tauri::async_runtime::spawn_blocking(move || {
        let emit_progress = |visited, found| {
            if let Err(error) = app.emit(
                "scan-progress",
                scanner::ScanProgress {
                    scan_id: scan_id.clone(),
                    visited,
                    found,
                },
            ) {
                eprintln!("Failed to send scan progress: {error}");
            }
        };
        emit_progress(0, 0);
        scanner::scan_system(include_system, &cancelled, &config, emit_progress)
    })
    .await;
    *state
        .0
        .lock()
        .map_err(|error| format!("Scanner state error: {error}"))? = None;
    result.map_err(|error| format!("Scanner task failed: {error}"))?
}

#[tauri::command]
fn cancel_config_scan(state: State<'_, ScanState>, scan_id: String) -> Result<(), String> {
    let active = state
        .0
        .lock()
        .map_err(|error| format!("Scanner state error: {error}"))?;
    if let Some((id, cancelled)) = active.as_ref() {
        if *id == scan_id {
            cancelled.store(true, Ordering::Relaxed);
        }
    }
    Ok(())
}

#[cfg(test)]
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(tag = "type")]
pub enum ConfigLine {
    Comment {
        text: String,
    },
    Empty,
    KeyValue {
        key: String,
        value: String,
        prefix: String,
        suffix: String,
    },
}

#[cfg(test)]
fn read_config_file(path_str: String) -> Result<Vec<ConfigLine>, String> {
    let path = Path::new(&path_str);
    if !path.is_absolute() {
        return Err(
            "Error: The path must be an absolute file path (e.g., /home/user/.config/app.conf)."
                .to_string(),
        );
    }

    // Try to open and read the file
    match fs::read_to_string(path) {
        Ok(content) => {
            let mut lines = Vec::new();
            for line in content.split('\n') {
                // If it's the last line and it's empty, we might want to preserve it
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    lines.push(ConfigLine::Empty);
                } else if trimmed.starts_with('#') || trimmed.starts_with(';') {
                    lines.push(ConfigLine::Comment {
                        text: line.to_string(),
                    });
                } else if let Some((key_part, val_part)) = line.split_once('=') {
                    let key = key_part.trim().to_string();

                    // Separate comments from the value
                    let mut clean_val = val_part;
                    let mut suffix = String::new();

                    if let Some(idx) = val_part.find(|c| c == '#' || c == ';') {
                        // Let's see if the comment character is preceded by a space or tab
                        // to avoid splitting at hex codes like #ffffff or urls without spaces.
                        let substring_before = &val_part[..idx];
                        if idx == 0 || substring_before.ends_with(char::is_whitespace) {
                            clean_val = substring_before;
                            suffix = val_part[idx..].to_string();
                        }
                    }

                    let key_leading_whitespace = key_part.len() - key_part.trim_start().len();
                    let leading = &key_part[..key_leading_whitespace];

                    let key_trimmed = key_part.trim();
                    let mid_spaces_before_eq =
                        &key_part[key_leading_whitespace + key_trimmed.len()..];

                    let val_trimmed = clean_val.trim();
                    let val_leading_whitespace = clean_val.len() - clean_val.trim_start().len();
                    let mid_spaces_after_eq = &clean_val[..val_leading_whitespace];

                    let prefix = format!(
                        "{}{}{}={}",
                        leading, key, mid_spaces_before_eq, mid_spaces_after_eq
                    );

                    let _val_trailing_whitespace =
                        clean_val.len() - val_leading_whitespace - val_trimmed.len();
                    let spaces_after_val = &clean_val[val_leading_whitespace + val_trimmed.len()..];
                    let full_suffix = format!("{}{}", spaces_after_val, suffix);

                    lines.push(ConfigLine::KeyValue {
                        key,
                        value: val_trimmed.to_string(),
                        prefix,
                        suffix: full_suffix,
                    });
                } else if let Some(first_ws_idx) = trimmed.find(char::is_whitespace) {
                    // Space/Tab-separated fallback (like kitty.conf)
                    let key = trimmed[..first_ws_idx].to_string();
                    let val_part = &trimmed[first_ws_idx..];

                    // Separate comments from the value
                    let mut clean_val = val_part;
                    let mut suffix = String::new();

                    if let Some(idx) = val_part.find(|c| c == '#' || c == ';') {
                        let substring_before = &val_part[..idx];
                        if idx == 0 || substring_before.ends_with(char::is_whitespace) {
                            clean_val = substring_before;
                            suffix = val_part[idx..].to_string();
                        }
                    }

                    let key_leading_whitespace = line.len() - line.trim_start().len();
                    let leading = &line[..key_leading_whitespace];

                    let val_trimmed = clean_val.trim();
                    let val_leading_whitespace = clean_val.len() - clean_val.trim_start().len();
                    let separator_spaces = &clean_val[..val_leading_whitespace];

                    let prefix = format!("{}{}{}", leading, key, separator_spaces);

                    let _val_trailing_whitespace =
                        clean_val.len() - val_leading_whitespace - val_trimmed.len();
                    let spaces_after_val = &clean_val[val_leading_whitespace + val_trimmed.len()..];
                    let full_suffix = format!("{}{}", spaces_after_val, suffix);

                    lines.push(ConfigLine::KeyValue {
                        key,
                        value: val_trimmed.to_string(),
                        prefix,
                        suffix: full_suffix,
                    });
                } else {
                    // Raw unrecognized line - preserve as comment
                    lines.push(ConfigLine::Comment {
                        text: line.to_string(),
                    });
                }
            }

            // Remove the last line if it's empty and was just created by split('\n') ending on newline
            if let Some(ConfigLine::Empty) = lines.last() {
                if content.ends_with('\n') {
                    lines.pop();
                }
            }

            Ok(lines)
        }
        Err(err) => {
            let err_msg = match err.kind() {
                io::ErrorKind::PermissionDenied => {
                    format!(
                        "Permission Denied: You do not have permission to read the file at '{}'.\nThis file might require root/sudo privileges.",
                        path_str
                    )
                }
                io::ErrorKind::NotFound => {
                    format!("File Not Found: The file at '{}' does not exist.", path_str)
                }
                _ => format!("Failed to read file '{}': {}", path_str, err),
            };
            Err(err_msg)
        }
    }
}

#[cfg(test)]
fn save_config_file(path_str: String, lines: Vec<ConfigLine>) -> Result<(), String> {
    let path = Path::new(&path_str);
    if !path.is_absolute() {
        return Err(
            "Error: The path must be an absolute file path (e.g., /home/user/.config/app.conf)."
                .to_string(),
        );
    }

    // Reconstruct file content
    let mut content = String::new();
    for (i, line) in lines.iter().enumerate() {
        match line {
            ConfigLine::Comment { text } => {
                content.push_str(text);
            }
            ConfigLine::Empty => {
                // Empty line
            }
            ConfigLine::KeyValue {
                value,
                prefix,
                suffix,
                ..
            } => {
                content.push_str(&format!("{}{}{}", prefix, value, suffix));
            }
        }
        if i < lines.len() {
            content.push('\n');
        }
    }

    // Attempt to write the file
    match fs::write(path, content) {
        Ok(_) => Ok(()),
        Err(err) => {
            let err_msg = match err.kind() {
                io::ErrorKind::PermissionDenied => {
                    format!(
                        "Permission Denied: You do not have permission to write to '{}'.\nSaving changes to this location requires root/sudo privileges.",
                        path_str
                    )
                }
                _ => format!("Failed to write file '{}': {}", path_str, err),
            };
            Err(err_msg)
        }
    }
}

#[tauri::command]
async fn lookup_setting_doc(
    state: State<'_, docs::DocCache>,
    path: String,
    key: String,
) -> Result<Option<String>, String> {
    let cache = state.clone_handle();
    tauri::async_runtime::spawn_blocking(move || docs::lookup(&cache, &path, &key))
        .await
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ScanState::default())
        .manage(EditorState::default())
        .manage(AppConfigState::default())
        .manage(docs::DocCache::default())
        .invoke_handler(tauri::generate_handler![
            open_editor_file,
            load_app_config,
            reload_app_config,
            save_app_config,
            export_app_config,
            save_app_config_export,
            preview_app_config_import,
            confirm_app_config_import,
            cancel_app_config_import,
            save_editor_file,
            validate_editor_content,
            set_guided_option,
            list_editor_backups,
            read_editor_backup,
            delete_editor_backup,
            scan_config_files,
            cancel_config_scan,
            lookup_setting_doc
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parsing_and_saving() {
        let temp_dir = tempfile::tempdir().unwrap();
        let test_file = temp_dir.path().join("test_config.conf");
        let path_str = test_file.to_string_lossy().to_string();

        let original_content = "\
# Test Config
port = 8080
host = 127.0.0.1  # Localhost only

max_connections  =  500  ; Max connections
";

        fs::write(&test_file, original_content).unwrap();

        // Test read
        let parsed = read_config_file(path_str.clone()).unwrap();
        assert_eq!(parsed.len(), 5);

        // Verify KeyValues
        match &parsed[1] {
            ConfigLine::KeyValue {
                key,
                value,
                prefix,
                suffix,
            } => {
                assert_eq!(key, "port");
                assert_eq!(value, "8080");
                assert_eq!(prefix, "port = ");
                assert_eq!(suffix, "");
            }
            _ => panic!("Expected KeyValue"),
        }

        match &parsed[2] {
            ConfigLine::KeyValue {
                key,
                value,
                prefix,
                suffix,
            } => {
                assert_eq!(key, "host");
                assert_eq!(value, "127.0.0.1");
                assert_eq!(prefix, "host = ");
                assert_eq!(suffix, "  # Localhost only");
            }
            _ => panic!("Expected KeyValue"),
        }

        match &parsed[4] {
            ConfigLine::KeyValue {
                key,
                value,
                prefix,
                suffix,
            } => {
                assert_eq!(key, "max_connections");
                assert_eq!(value, "500");
                assert_eq!(prefix, "max_connections  =  ");
                assert_eq!(suffix, "  ; Max connections");
            }
            _ => panic!("Expected KeyValue"),
        }

        // Test modification and save
        let mut modified = parsed.clone();
        if let ConfigLine::KeyValue { value, .. } = &mut modified[1] {
            *value = "9090".to_string();
        }
        if let ConfigLine::KeyValue { value, .. } = &mut modified[4] {
            *value = "1000".to_string();
        }

        save_config_file(path_str.clone(), modified).unwrap();

        let saved_content = fs::read_to_string(&test_file).unwrap();
        let expected_content = "\
# Test Config
port = 9090
host = 127.0.0.1  # Localhost only

max_connections  =  1000  ; Max connections
";
        assert_eq!(saved_content, expected_content);

        // Cleanup
        let _ = fs::remove_file(test_file);
    }

    #[test]
    fn test_parsing_whitespace_separated() {
        let temp_dir = tempfile::tempdir().unwrap();
        let test_file = temp_dir.path().join("test_kitty_config.conf");
        let path_str = test_file.to_string_lossy().to_string();

        let original_content = "\
# Kitty Terminal Configuration
background_image /home/jakumi/Pictures/bluewin11.jpg
background_opacity 1.0  # Set opacity to 100%

window_padding_width 10
";

        fs::write(&test_file, original_content).unwrap();

        let parsed = read_config_file(path_str.clone()).unwrap();
        assert_eq!(parsed.len(), 5);

        match &parsed[1] {
            ConfigLine::KeyValue {
                key,
                value,
                prefix,
                suffix,
            } => {
                assert_eq!(key, "background_image");
                assert_eq!(value, "/home/jakumi/Pictures/bluewin11.jpg");
                assert_eq!(prefix, "background_image ");
                assert_eq!(suffix, "");
            }
            _ => panic!("Expected KeyValue for background_image"),
        }

        match &parsed[2] {
            ConfigLine::KeyValue {
                key,
                value,
                prefix,
                suffix,
            } => {
                assert_eq!(key, "background_opacity");
                assert_eq!(value, "1.0");
                assert_eq!(prefix, "background_opacity ");
                assert_eq!(suffix, "  # Set opacity to 100%");
            }
            _ => panic!("Expected KeyValue for background_opacity"),
        }

        match &parsed[4] {
            ConfigLine::KeyValue {
                key,
                value,
                prefix,
                suffix,
            } => {
                assert_eq!(key, "window_padding_width");
                assert_eq!(value, "10");
                assert_eq!(prefix, "window_padding_width ");
                assert_eq!(suffix, "");
            }
            _ => panic!("Expected KeyValue for window_padding_width"),
        }

        // Test modification and save
        let mut modified = parsed.clone();
        if let ConfigLine::KeyValue { value, .. } = &mut modified[2] {
            *value = "0.85".to_string();
        }

        save_config_file(path_str.clone(), modified).unwrap();

        let saved_content = fs::read_to_string(&test_file).unwrap();
        let expected_content = "\
# Kitty Terminal Configuration
background_image /home/jakumi/Pictures/bluewin11.jpg
background_opacity 0.85  # Set opacity to 100%

window_padding_width 10
";
        assert_eq!(saved_content, expected_content);

        // Cleanup
        let _ = fs::remove_file(test_file);
    }
}
