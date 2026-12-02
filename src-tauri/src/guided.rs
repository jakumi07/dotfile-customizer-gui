use crate::document::SourceDocument;

fn validate(kind: &str, key: &str, value: &str) -> Result<Option<&'static str>, String> {
    if value.trim() != value
        || value.is_empty()
        || value
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
    {
        return Err("Enter a non-empty, single-line value without surrounding spaces.".into());
    }
    let number = |min: f64, max: f64| {
        value
            .parse::<f64>()
            .ok()
            .filter(|n| n.is_finite() && *n >= min && *n <= max)
            .is_some()
    };
    let valid = match (kind, key) {
        ("kitty", "font_family") => true,
        ("kitty", "font_size") => number(1.0, 100.0),
        ("kitty", "background_opacity") => number(0.0, 1.0),
        ("kitty", "window_padding_width") => number(0.0, 100.0),
        ("kitty", "scrollback_lines") => value
            .parse::<i32>()
            .is_ok_and(|n| (-1..=1_000_000).contains(&n)),
        ("kitty", "foreground" | "background") => {
            value.len() == 7
                && value.starts_with('#')
                && value[1..].bytes().all(|c| c.is_ascii_hexdigit())
        }
        ("kitty", "detect_urls" | "enable_audio_bell") => matches!(value, "yes" | "no"),
        ("kitty", "cursor_shape") => matches!(value, "block" | "beam" | "underline"),
        ("konsole", "ColorScheme") => value
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '_' | '-')),
        ("konsole", "AntiAliasFonts" | "BoldIntense" | "BlinkingCursorEnabled") => {
            matches!(value, "true" | "false")
        }
        ("konsole", "HistorySize") => value.parse::<u32>().is_ok_and(|n| n <= 1_000_000),
        (
            "gtk3" | "gtk4",
            "gtk-theme-name" | "gtk-icon-theme-name" | "gtk-font-name" | "gtk-cursor-theme-name",
        ) => value
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '_' | '-' | '.')),
        ("gtk3" | "gtk4", "gtk-application-prefer-dark-theme" | "gtk-enable-animations") => {
            matches!(value, "true" | "false")
        }
        ("foot", "cursor.style") => matches!(value, "block" | "beam" | "underline"),
        ("foot", "cursor.blink") => matches!(value, "yes" | "no"),
        ("foot", "scrollback.lines") => value.parse::<u32>().is_ok_and(|n| n <= 1_000_000),
        ("editorconfig", "indent_style") => matches!(value, "space" | "tab"),
        ("editorconfig", "indent_size") => {
            value.parse::<u32>().is_ok_and(|n| (1..=16).contains(&n))
        }
        ("editorconfig", "end_of_line") => matches!(value, "lf" | "crlf" | "cr"),
        ("editorconfig", "trim_trailing_whitespace" | "insert_final_newline") => {
            matches!(value, "true" | "false")
        }
        ("journald", "Storage") => matches!(value, "auto" | "persistent" | "volatile" | "none"),
        ("journald", "Compress" | "ForwardToSyslog") => matches!(value, "yes" | "no"),
        ("logind", "HandleLidSwitch" | "IdleAction") => matches!(
            value,
            "ignore" | "suspend" | "hibernate" | "poweroff" | "lock"
        ),
        ("resolved", "DNSSEC") => matches!(value, "yes" | "no" | "allow-downgrade"),
        ("resolved", "DNSStubListener") => matches!(value, "yes" | "no" | "udp" | "tcp"),
        ("timesyncd", "RootDistanceMaxSec") => {
            value.parse::<u32>().is_ok_and(|n| (1..=86400).contains(&n))
        }
        ("timesyncd", "NTP") => value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '.' | '-' | ':')),
        ("coredump", "Storage") => matches!(value, "none" | "external" | "journal"),
        ("coredump", "Compress") => matches!(value, "yes" | "no"),
        ("mako", "default-timeout" | "border-size" | "max-visible") => {
            value.parse::<u32>().is_ok_and(|n| n <= 100_000)
        }
        ("mako", "icons") => matches!(value, "1" | "0"),
        ("mpv", "fullscreen" | "keep-open") => matches!(value, "yes" | "no"),
        ("mpv", "volume") => value.parse::<u32>().is_ok_and(|n| n <= 100),
        ("mpv", "hwdec") => matches!(value, "auto" | "no"),
        ("dunst", "font") => value
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '_' | '-' | '.' | ',')),
        ("dunst", "width" | "height" | "notification_limit" | "padding" | "frame_width") => {
            value.parse::<u32>().is_ok_and(|n| n <= 10_000)
        }
        ("dunst", "transparency") => value.parse::<u32>().is_ok_and(|n| n <= 100),
        ("dunst", "word_wrap" | "progress_bar") => matches!(value, "true" | "false"),
        ("dunst", "origin") => matches!(
            value,
            "top-left"
                | "top-center"
                | "top-right"
                | "bottom-left"
                | "bottom-center"
                | "bottom-right"
                | "left-center"
                | "center"
                | "right-center"
        ),
        _ => return Err("This guided setting is not supported.".into()),
    };
    if !valid {
        return Err("The value is not valid for this guided setting.".into());
    }
    Ok(match (kind, key) {
        ("konsole", "ColorScheme" | "AntiAliasFonts" | "BoldIntense") => Some("Appearance"),
        ("konsole", "BlinkingCursorEnabled") => Some("Terminal Features"),
        ("konsole", "HistorySize") => Some("Scrolling"),
        ("gtk3" | "gtk4", _) => Some("Settings"),
        ("dunst", _) => Some("global"),
        ("foot", "cursor.style" | "cursor.blink") => Some("cursor"),
        ("foot", "scrollback.lines") => Some("scrollback"),
        ("editorconfig", _) => Some("*"),
        ("journald", _) => Some("Journal"),
        ("logind", _) => Some("Login"),
        ("resolved", _) => Some("Resolve"),
        ("timesyncd", _) => Some("Time"),
        ("coredump", _) => Some("Coredump"),
        _ => None,
    })
}

fn append(input: &str, addition: &str, newline: &str) -> String {
    if input.is_empty() {
        addition.to_string()
    } else if input.ends_with('\n') {
        format!("{input}{addition}{newline}")
    } else {
        format!("{input}{newline}{addition}")
    }
}

fn value_range(existing: &str, comment_chars: &[char]) -> Result<std::ops::Range<usize>, String> {
    let mut quoted = false;
    let mut escaped = false;
    let mut end = existing.len();
    for (i, c) in existing.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if c == '\\' {
            escaped = true;
            continue;
        }
        if c == '"' {
            quoted = !quoted;
        }
        if !quoted && comment_chars.contains(&c) {
            end = i;
            break;
        }
    }
    if quoted || escaped {
        return Err("Cannot safely parse the existing value; use direct text editing.".into());
    }
    let leading = existing[..end].len() - existing[..end].trim_start().len();
    let trailing = existing[..end].trim_end().len();
    if leading > trailing {
        return Err("The existing setting has no value; use direct text editing.".into());
    }
    Ok(leading..trailing)
}

fn set_flat_option(
    kind: &str,
    key: &str,
    value: &str,
    input: &str,
    newline: &str,
) -> Result<String, String> {
    let mut offset = 0;
    let mut root_end = None;
    let mut found = None;
    for piece in input.split_inclusive('\n') {
        let line = piece.trim_end_matches(['\r', '\n']);
        let trimmed = line.trim();
        if trimmed.starts_with('#') || trimmed.is_empty() {
            offset += piece.len();
            continue;
        }
        if trimmed.starts_with('[') {
            if !trimmed.ends_with(']') {
                return Err("Unsupported section syntax; use direct text editing.".into());
            }
            if kind == "mpv" && trimmed.eq_ignore_ascii_case("[default]") {
                return Err("An explicit default profile requires direct text editing.".into());
            }
            root_end.get_or_insert(offset);
        } else if root_end.is_none() {
            let (name, existing) = match line.split_once('=') {
                Some(parts) => parts,
                None if trimmed == key || (kind == "mpv" && trimmed == format!("no-{key}")) => {
                    return Err("An implicit setting requires direct text editing.".into());
                }
                None => {
                    offset += piece.len();
                    continue;
                }
            };
            if kind == "mpv" && matches!(name.trim(), "include" | "profile") {
                return Err(
                    "Includes or profiles can override settings; use direct text editing.".into(),
                );
            }
            if name.trim() == key {
                if found.is_some() {
                    return Err(
                        "This option occurs more than once; use direct text editing.".into(),
                    );
                }
                let start = line.find('=').unwrap() + 1;
                let range = value_range(existing, &['#'])?;
                found = Some(offset + start + range.start..offset + start + range.end);
            }
        }
        offset += piece.len();
    }
    let mut doc = SourceDocument::new(input.to_owned());
    if let Some(range) = found {
        doc.replace(range, value.to_owned())?;
        return Ok(doc.render());
    }
    if let Some(at) = root_end {
        doc.replace(at..at, format!("{key}={value}{newline}"))?;
        Ok(doc.render())
    } else {
        Ok(append(input, &format!("{key}={value}"), newline))
    }
}

pub fn set_custom_option(
    config: &crate::app_config::AppConfig,
    id: &str,
    key: &str,
    value: &str,
    input: &str,
) -> Result<String, String> {
    let profile = config
        .profiles
        .iter()
        .find(|profile| profile.id == id)
        .ok_or("Custom configuration type no longer exists.")?;
    let setting = profile
        .settings
        .iter()
        .find(|setting| setting.key == key && setting.guided)
        .ok_or("This custom guided setting is not enabled.")?;
    if profile.template != crate::app_config::Template::FlatEquals {
        return Err("This configuration type has no guided editing template.".into());
    }
    crate::app_config::validate_value(value)?;
    if !setting.choices.is_empty() && !setting.choices.iter().any(|choice| choice == value) {
        return Err("Choose one of the configured values.".into());
    }
    set_custom_flat_option(key, value, input)
}

fn set_custom_flat_option(key: &str, value: &str, input: &str) -> Result<String, String> {
    if input.len() as u64 > crate::file_session::MAX_BYTES
        || input.contains('\0')
        || input.contains('\r') && (input.replace("\r\n", "").contains(['\r', '\n']))
    {
        return Err("Guided editing requires a text file with consistent line endings within the size limit.".into());
    }
    for line in input.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (name, existing) = line
            .split_once('=')
            .ok_or("This file is not a simple flat key=value document; use direct editing.")?;
        if name.trim().is_empty()
            || !name
                .trim()
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.'))
            || matches!(
                name.trim().to_ascii_lowercase().as_str(),
                "include" | "source"
            )
            || line.ends_with('\\')
        {
            return Err(
                "This file is not a simple flat key=value document; use direct editing.".into(),
            );
        }
        if name.trim() == key {
            let range = value_range(existing, &['#'])?;
            crate::app_config::validate_value(&existing[range])
                .map_err(|_| "The existing value uses unsupported syntax; use direct editing.")?;
        }
    }
    let newline = if input.contains("\r\n") { "\r\n" } else { "\n" };
    set_flat_option("custom", key, value, input, newline)
}

fn set_git_option(key: &str, value: &str, input: &str) -> Result<String, String> {
    if value.trim() != value
        || value.is_empty()
        || value
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
    {
        return Err("Enter a non-empty, single-line value without surrounding spaces.".into());
    }
    let (section, field) = match key {
        "user.name" => ("user", "name"),
        "user.email" => ("user", "email"),
        "core.editor" => ("core", "editor"),
        "core.autocrlf" if matches!(value, "true" | "false" | "input") => ("core", "autocrlf"),
        "pull.rebase" if matches!(value, "true" | "false" | "merges") => ("pull", "rebase"),
        "color.ui" if matches!(value, "auto" | "always" | "never") => ("color", "ui"),
        "init.defaultBranch" if matches!(value, "main" | "master") => ("init", "defaultBranch"),
        "core.autocrlf" | "pull.rebase" | "color.ui" | "init.defaultBranch" => {
            return Err("Choose a supported Git value.".into());
        }
        _ => return Err("This guided Git setting is not supported.".into()),
    };
    if input.contains('\0')
        || input.contains('\r') && input.replace("\r\n", "").contains(['\r', '\n'])
    {
        return Err("Guided editing requires consistent LF or CRLF line endings.".into());
    }
    let newline = if input.contains("\r\n") { "\r\n" } else { "\n" };
    let encoded = format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""));
    let mut doc = SourceDocument::new(input.to_owned());
    let mut offset = 0;
    let mut in_section = false;
    let mut section_start = None;
    let mut section_end = None;
    let mut match_range = None;
    for piece in input.split_inclusive('\n') {
        let line = piece
            .strip_suffix('\n')
            .unwrap_or(piece)
            .strip_suffix('\r')
            .unwrap_or(piece.strip_suffix('\n').unwrap_or(piece));
        let trimmed = line.trim();
        if !trimmed.starts_with(['#', ';']) && trimmed.ends_with('\\') {
            return Err("Git continued lines require direct text editing.".into());
        }
        if trimmed.starts_with('[') {
            let end = trimmed
                .find(']')
                .ok_or("Unsupported Git section syntax; use direct text editing.")?;
            let tail = trimmed[end + 1..].trim_start();
            if !tail.is_empty() && !tail.starts_with(['#', ';']) {
                return Err("Unsupported Git section syntax; use direct text editing.".into());
            }
            if in_section && section_end.is_none() {
                section_end = Some(offset);
            }
            in_section = trimmed[1..end].trim().eq_ignore_ascii_case(section);
            if in_section {
                if section_start.is_some() {
                    return Err(
                        "The target Git section is repeated; use direct text editing.".into(),
                    );
                }
                section_start = Some(offset + piece.len());
            }
        } else if in_section && !trimmed.starts_with(['#', ';']) && !trimmed.is_empty() {
            if let Some((name, existing)) = line.split_once('=') {
                if name.trim().eq_ignore_ascii_case(field) {
                    if match_range.is_some() {
                        return Err(
                            "This Git option occurs more than once; use direct text editing."
                                .into(),
                        );
                    }
                    let start = line.find('=').unwrap() + 1;
                    let range = value_range(existing, &['#', ';'])?;
                    match_range = Some(offset + start + range.start..offset + start + range.end);
                }
            } else if trimmed
                .split(['#', ';'])
                .next()
                .unwrap_or("")
                .trim()
                .eq_ignore_ascii_case(field)
            {
                return Err(
                    "The existing Git setting has an implicit value; use direct text editing."
                        .into(),
                );
            }
        }
        offset += piece.len();
    }
    if let Some(range) = match_range {
        doc.replace(range, encoded)?;
        return Ok(doc.render());
    }
    if section_start.is_some() {
        let at = section_end.unwrap_or(input.len());
        if at == input.len() {
            return Ok(append(input, &format!("{field} = {encoded}"), newline));
        }
        doc.replace(at..at, format!("{field} = {encoded}{newline}"))?;
        Ok(doc.render())
    } else {
        Ok(append(
            input,
            &format!("[{section}]{newline}{field} = {encoded}"),
            newline,
        ))
    }
}

pub fn set_option(kind: &str, key: &str, value: &str, input: &str) -> Result<String, String> {
    if input.len() as u64 > crate::file_session::MAX_BYTES {
        return Err("File exceeds the guided editing size limit.".into());
    }
    if matches!(
        kind,
        "alacritty" | "starship" | "helix" | "yazi" | "atuin" | "rustfmt" | "cargo"
    ) {
        return set_toml_option(kind, key, value, input);
    }
    if kind == "git" {
        return set_git_option(key, value, input);
    }
    let section = validate(kind, key, value)?;
    if input.contains('\0')
        || input.contains('\r')
            && (input.replace("\r\n", "").contains('\r')
                || input.replace("\r\n", "").contains('\n'))
    {
        return Err("Guided editing requires consistent LF or CRLF line endings.".into());
    }
    let newline = if input.contains("\r\n") { "\r\n" } else { "\n" };
    if matches!(kind, "mako" | "mpv") {
        return set_flat_option(kind, key, value, input, newline);
    }
    let key = if kind == "foot" {
        key.rsplit('.').next().unwrap_or(key)
    } else {
        key
    };
    let mut doc = SourceDocument::new(input.to_owned());
    let mut offset = 0;
    let mut group = "";
    let mut group_start = None;
    let mut group_end = None;
    let mut match_range = None;
    for piece in input.split_inclusive('\n') {
        let line = piece
            .strip_suffix('\n')
            .unwrap_or(piece)
            .strip_suffix('\r')
            .unwrap_or(piece.strip_suffix('\n').unwrap_or(piece));
        let trimmed = line.trim();
        if kind == "kitty" {
            if trimmed.starts_with('\\')
                || ["include", "globinclude", "envinclude", "geninclude"]
                    .iter()
                    .any(|directive| {
                        trimmed
                            .strip_prefix(directive)
                            .is_some_and(|tail| tail.starts_with(char::is_whitespace))
                    })
            {
                return Err("Kitty includes or continued lines make the effective setting ambiguous; use advanced editing.".into());
            }
            if let Some(tail) = trimmed.strip_prefix(key) {
                if tail.starts_with(char::is_whitespace) {
                    if match_range.is_some() {
                        return Err(
                            "This option occurs more than once; use advanced editing.".into()
                        );
                    }
                    let start = line.len() - line.trim_start().len() + key.len();
                    let value_start =
                        start + line[start..].len() - line[start..].trim_start().len();
                    let value_end = line.trim_end().len();
                    if value_start > value_end {
                        return Err(
                            "The existing setting has no value; use advanced editing.".into()
                        );
                    }
                    match_range = Some(offset + value_start..offset + value_end);
                } else if tail.is_empty() {
                    return Err("The existing setting has no value; use advanced editing.".into());
                }
            }
        } else {
            if matches!(
                kind,
                "journald" | "logind" | "resolved" | "timesyncd" | "coredump"
            ) && trimmed.ends_with('\\')
                && !trimmed.starts_with(['#', ';'])
            {
                return Err("Continued lines require direct text editing.".into());
            }
            if trimmed.starts_with('[') {
                if !trimmed.ends_with(']') || trimmed[1..trimmed.len() - 1].contains(['[', ']']) {
                    return Err("Unsupported section syntax; use advanced editing.".into());
                }
                if Some(group) == section && group_end.is_none() {
                    group_end = Some(offset);
                }
                group = &trimmed[1..trimmed.len() - 1];
                if Some(group) == section {
                    if group_start.is_some() {
                        return Err("The target section is repeated; use advanced editing.".into());
                    }
                    group_start = Some(offset + piece.len());
                }
            } else if Some(group) == section && !trimmed.starts_with(['#', ';']) {
                if let Some((name, _)) = line.split_once('=') {
                    if name
                        .trim()
                        .strip_prefix(key)
                        .is_some_and(|tail| tail.starts_with('['))
                    {
                        return Err(
                            "The setting has KConfig modifiers; use advanced editing.".into()
                        );
                    }
                    if name.trim() == key {
                        if match_range.is_some() {
                            return Err(
                                "This option occurs more than once; use advanced editing.".into()
                            );
                        }
                        let start = line.find('=').unwrap() + 1;
                        if kind == "dunst" {
                            let range = value_range(&line[start..], &['#'])?;
                            match_range =
                                Some(offset + start + range.start..offset + start + range.end);
                        } else {
                            match_range = Some(offset + start..offset + line.len());
                        }
                    }
                }
            }
        }
        offset += piece.len();
    }
    if let Some(range) = match_range {
        doc.replace(range, value.to_owned())?;
        return Ok(doc.render());
    }
    if kind == "kitty" {
        return Ok(append(input, &format!("{key} {value}"), newline));
    }
    let section = section.ok_or("Missing configuration section.")?;
    if group_start.is_some() {
        let at = group_end.unwrap_or(input.len());
        if at == input.len() {
            return Ok(append(input, &format!("{key}={value}"), newline));
        }
        doc.replace(at..at, format!("{key}={value}{newline}"))?;
        Ok(doc.render())
    } else {
        Ok(append(
            input,
            &format!("[{section}]{newline}{key}={value}"),
            newline,
        ))
    }
}

fn set_toml_option(kind: &str, key: &str, value: &str, input: &str) -> Result<String, String> {
    if value.trim() != value
        || value.is_empty()
        || value
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
    {
        return Err("Enter a non-empty, single-line value without surrounding spaces.".into());
    }
    if input.contains('\r') && input.replace("\r\n", "").contains(['\r', '\n']) {
        return Err("Guided editing requires consistent LF or CRLF line endings.".into());
    }
    let mut new_value = match (kind, key) {
        ("alacritty", "font.size") => {
            let n = value
                .parse::<f64>()
                .ok()
                .filter(|n| n.is_finite() && *n >= 1.0 && *n <= 100.0)
                .ok_or("Font size must be between 1 and 100.")?;
            toml_edit::value(n)
        }
        ("alacritty", "window.opacity") => {
            let n = value
                .parse::<f64>()
                .ok()
                .filter(|n| n.is_finite() && *n >= 0.0 && *n <= 1.0)
                .ok_or("Opacity must be between 0 and 1.")?;
            toml_edit::value(n)
        }
        ("alacritty", "window.dynamic_padding" | "selection.save_to_clipboard")
        | (
            "starship",
            "add_newline"
            | "follow_symlinks"
            | "directory.truncate_to_repo"
            | "git_status.disabled"
            | "package.disabled",
        )
        | ("helix", "editor.mouse" | "editor.auto-format")
        | ("yazi", "mgr.show_hidden" | "mgr.show_symlink")
        | ("atuin", "auto_sync" | "show_preview")
        | ("rustfmt", "hard_tabs")
        | ("cargo", "net.offline") => {
            let enabled = value.parse::<bool>().map_err(|_| "Choose true or false.")?;
            toml_edit::value(enabled)
        }
        ("alacritty", "scrolling.history") => {
            let n = value
                .parse::<i64>()
                .ok()
                .filter(|n| *n >= 0 && *n <= 100_000)
                .ok_or("History must be between 0 and 100000.")?;
            toml_edit::value(n)
        }
        ("starship", "scan_timeout" | "command_timeout" | "directory.truncation_length") => {
            let n = value
                .parse::<i64>()
                .ok()
                .filter(|n| (0..=60_000).contains(n))
                .ok_or("Enter an integer between 0 and 60000.")?;
            toml_edit::value(n)
        }
        ("rustfmt", "max_width" | "tab_spaces") | ("cargo", "build.jobs") => {
            let n = value
                .parse::<i64>()
                .ok()
                .filter(|n| (1..=1000).contains(n))
                .ok_or("Enter an integer between 1 and 1000.")?;
            toml_edit::value(n)
        }
        ("helix", "editor.line-number") if matches!(value, "absolute" | "relative") => {
            toml_edit::value(value)
        }
        ("cargo", "term.color") if matches!(value, "auto" | "always" | "never") => {
            toml_edit::value(value)
        }
        ("alacritty", "font.normal.family") => toml_edit::value(value),
        ("alacritty", "colors.primary.foreground" | "colors.primary.background") => {
            if value.len() != 7
                || !value.starts_with('#')
                || !value[1..].bytes().all(|c| c.is_ascii_hexdigit())
            {
                return Err("Choose a color in #RRGGBB format.".into());
            }
            toml_edit::value(value)
        }
        ("alacritty", "cursor.style.shape") if matches!(value, "Block" | "Beam" | "Underline") => {
            toml_edit::value(value)
        }
        ("alacritty", "cursor.style.blinking")
            if matches!(value, "Never" | "Off" | "On" | "Always") =>
        {
            toml_edit::value(value)
        }
        ("alacritty", "cursor.style.shape" | "cursor.style.blinking") => {
            return Err("Choose a supported cursor value.".into())
        }
        _ => return Err("This guided TOML setting is not supported.".into()),
    };
    let crlf = input.contains("\r\n");
    let normalized = if crlf {
        input.replace("\r\n", "\n")
    } else {
        input.to_owned()
    };
    let mut doc = normalized
        .parse::<toml_edit::DocumentMut>()
        .map_err(|e| format!("Cannot parse this TOML document: {e}"))?;
    // Refuse a guided edit if parsing alone would change unrelated source text.
    if doc.to_string() != normalized {
        return Err(
            "This TOML document cannot be round-tripped without changes; use advanced editing."
                .into(),
        );
    }
    let (path, field) = key.rsplit_once('.').unwrap_or(("", key));
    let mut item = doc.as_item_mut();
    for name in path.split('.').filter(|name| !name.is_empty()) {
        let inline = item.is_inline_table();
        let table = item
            .as_table_like_mut()
            .ok_or("The target is not a TOML table; use advanced editing.")?;
        if !table.contains_key(name) {
            let child = if inline {
                toml_edit::value(toml_edit::InlineTable::new())
            } else {
                toml_edit::Item::Table(toml_edit::Table::new())
            };
            table.insert(name, child);
        }
        item = table
            .get_mut(name)
            .ok_or("Could not access the TOML table.")?;
    }
    let table = item
        .as_table_like_mut()
        .ok_or("The target is not a TOML table; use advanced editing.")?;
    if let Some(old) = table.get(field) {
        let old = old
            .as_value()
            .ok_or("The existing setting is not a scalar value; use advanced editing.")?;
        if let Some(new) = new_value.as_value_mut() {
            *new.decor_mut() = old.decor().clone();
        }
    }
    table.insert(field, new_value);
    let result = doc.to_string();
    if crlf {
        Ok(result.replace("\r\n", "\n").replace('\n', "\r\n"))
    } else {
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn custom_flat_edits_preserve_comments_and_refuse_ambiguous_documents() {
        assert_eq!(
            set_custom_flat_option("volume", "20", "# header\r\nvolume = 10 # keep\r\n").unwrap(),
            "# header\r\nvolume = 20 # keep\r\n"
        );
        assert!(set_custom_flat_option("volume", "20", "volume=1\nvolume=2\n").is_err());
        assert!(set_custom_flat_option("volume", "20", "[section]\nvolume=1\n").is_err());
        assert!(set_custom_flat_option("volume", "20", "include=other\n").is_err());
        assert!(set_custom_flat_option("volume", "20", "volume=\"10\"\n").is_err());
        assert!(set_custom_flat_option("volume", "20", "volume=1\r\nx=2\n").is_err());
    }

    #[test]
    fn custom_guided_options_require_saved_enabled_settings_and_valid_choices() {
        use crate::app_config::{AppConfig, Profile, Setting, Template};
        let mut config = AppConfig::empty();
        config.profiles.push(Profile {
            id: "example".into(),
            path_suffix: ".special".into(),
            name: "Example".into(),
            about: "".into(),
            what: "".into(),
            impact: "".into(),
            template: Template::FlatEquals,
            settings: vec![Setting {
                key: "volume".into(),
                label: "Volume".into(),
                description: "".into(),
                example: "20".into(),
                choices: vec!["10".into(), "20".into()],
                guided: true,
            }],
        });
        assert_eq!(
            set_custom_option(&config, "example", "volume", "20", "volume=10\n").unwrap(),
            "volume=20\n"
        );
        assert!(set_custom_option(&config, "example", "volume", "30", "").is_err());
        assert!(set_custom_option(&config, "example", "volume", "20\nother=1", "").is_err());
        assert!(set_custom_option(&config, "example", "unknown", "20", "").is_err());
        config.profiles[0].settings[0].guided = false;
        assert!(set_custom_option(&config, "example", "volume", "20", "").is_err());
    }
    #[test]
    fn new_formats_stage_documented_settings() {
        let cases = [
            (
                "helix",
                "editor.mouse",
                "false",
                "[editor]\nmouse = true # keep\n",
                "[editor]\nmouse = false # keep\n",
            ),
            (
                "yazi",
                "mgr.show_hidden",
                "true",
                "[mgr]\nshow_hidden = false\n",
                "[mgr]\nshow_hidden = true\n",
            ),
            (
                "atuin",
                "show_preview",
                "false",
                "show_preview = true\n",
                "show_preview = false\n",
            ),
            (
                "rustfmt",
                "hard_tabs",
                "true",
                "hard_tabs = false\n",
                "hard_tabs = true\n",
            ),
            (
                "cargo",
                "net.offline",
                "true",
                "[net]\noffline = false\n",
                "[net]\noffline = true\n",
            ),
            (
                "journald",
                "Storage",
                "volatile",
                "[Journal]\nStorage=auto\n",
                "[Journal]\nStorage=volatile\n",
            ),
            (
                "logind",
                "IdleAction",
                "suspend",
                "[Login]\nIdleAction=ignore\n",
                "[Login]\nIdleAction=suspend\n",
            ),
            (
                "resolved",
                "DNSSEC",
                "no",
                "[Resolve]\nDNSSEC=yes\n",
                "[Resolve]\nDNSSEC=no\n",
            ),
            (
                "timesyncd",
                "RootDistanceMaxSec",
                "10",
                "[Time]\nRootDistanceMaxSec=5\n",
                "[Time]\nRootDistanceMaxSec=10\n",
            ),
            (
                "coredump",
                "Storage",
                "none",
                "[Coredump]\nStorage=external\n",
                "[Coredump]\nStorage=none\n",
            ),
            (
                "gtk4",
                "gtk-enable-animations",
                "false",
                "[Settings]\ngtk-enable-animations=true\n",
                "[Settings]\ngtk-enable-animations=false\n",
            ),
            (
                "foot",
                "cursor.style",
                "beam",
                "[cursor]\nstyle=block\n",
                "[cursor]\nstyle=beam\n",
            ),
            (
                "editorconfig",
                "indent_style",
                "tab",
                "[*]\nindent_style=space\n",
                "[*]\nindent_style=tab\n",
            ),
            (
                "mako",
                "border-size",
                "3",
                "border-size=2 # keep\n[urgency=high]\nborder-size=5\n",
                "border-size=3 # keep\n[urgency=high]\nborder-size=5\n",
            ),
            (
                "mpv",
                "fullscreen",
                "yes",
                "fullscreen=no # keep\n[custom]\nfullscreen=no\n",
                "fullscreen=yes # keep\n[custom]\nfullscreen=no\n",
            ),
        ];
        for (kind, key, value, input, expected) in cases {
            assert_eq!(
                set_option(kind, key, value, input).unwrap(),
                expected,
                "{kind}"
            );
            assert!(set_option(kind, key, "invalid", input).is_err(), "{kind}");
        }
    }

    #[test]
    fn new_formats_reject_ambiguous_edits() {
        assert!(set_option("mpv", "fullscreen", "yes", "fullscreen\n").is_err());
        assert!(set_option("mpv", "fullscreen", "yes", "include=other.conf\n").is_err());
        assert!(set_option("mpv", "fullscreen", "yes", "[default]\nfullscreen=no\n").is_err());
        assert!(set_option("mako", "border-size", "3", "border-size=1\nborder-size=2\n").is_err());
        assert!(set_option(
            "journald",
            "Storage",
            "auto",
            "[Journal]\nStorage=vol\\\n atile\n"
        )
        .is_err());
        assert!(set_option(
            "editorconfig",
            "indent_style",
            "tab",
            "[*]\nindent_style=space\n[*]\n"
        )
        .is_err());
        assert_eq!(
            set_option("mpv", "volume", "50", "[profile]\nvolume=10\n").unwrap(),
            "volume=50\n[profile]\nvolume=10\n"
        );
    }
    #[test]
    fn kitty_updates_and_adds_without_touching_other_lines() {
        assert_eq!(
            set_option(
                "kitty",
                "font_size",
                "14",
                "# hello\r\nfont_size  11.0\r\nbackground #ffffff\r\n"
            )
            .unwrap(),
            "# hello\r\nfont_size  14\r\nbackground #ffffff\r\n"
        );
        assert_eq!(
            set_option("kitty", "detect_urls", "yes", "# hello").unwrap(),
            "# hello\ndetect_urls yes"
        );
        assert!(set_option("kitty", "font_size", "12", "include other.conf\n").is_err());
        assert!(set_option("kitty", "font_size", "12", "font_size 10\nfont_size 11\n").is_err());
        assert!(set_option("kitty", "font_family", "font\u{2028}include other", "").is_err());
    }
    #[test]
    fn konsole_changes_only_the_correct_profile_section() {
        let text = "[General]\nName=Test\n[Appearance]\nColorScheme=Breeze\n[Scrolling]\nHistorySize=1000\n";
        assert_eq!(set_option("konsole", "AntiAliasFonts", "true", text).unwrap(), "[General]\nName=Test\n[Appearance]\nColorScheme=Breeze\nAntiAliasFonts=true\n[Scrolling]\nHistorySize=1000\n");
        assert_eq!(
            set_option("konsole", "HistorySize", "2000", text).unwrap(),
            text.replace("HistorySize=1000", "HistorySize=2000")
        );
        assert!(set_option("konsole", "HistorySize", "-1", text).is_err());
        assert!(set_option(
            "konsole",
            "ColorScheme",
            "Breeze",
            "[Appearance]\n[Appearance]\n"
        )
        .is_err());
        assert!(set_option(
            "konsole",
            "ColorScheme",
            "Breeze",
            "[Appearance]\nColorScheme[$i]=Other\n"
        )
        .is_err());
    }

    #[test]
    fn alacritty_edits_toml_and_preserves_comments() {
        let input = "# settings\n[font]\nsize = 11.0 # points\n\n[window]\nopacity = 0.9\n";
        assert_eq!(
            set_option("alacritty", "font.size", "13", input).unwrap(),
            "# settings\n[font]\nsize = 13.0 # points\n\n[window]\nopacity = 0.9\n"
        );
        let updated = set_option("alacritty", "scrolling.history", "5000", input).unwrap();
        assert!(updated.starts_with(input));
        assert!(updated.contains("history = 5000"));
        assert!(set_option("alacritty", "window.opacity", "2", input).is_err());
        assert!(set_option("alacritty", "font.size", "13", "[font\n").is_err());
        let crlf = "[font]\r\nsize = 11.0\r\n";
        assert_eq!(
            set_option("alacritty", "font.size", "13", crlf).unwrap(),
            "[font]\r\nsize = 13.0\r\n"
        );
        assert!(set_option("alacritty", "font.size", "13", "[font]\r\nsize = 11.0\n").is_err());
    }

    #[test]
    fn terminal_options_validate_and_preserve_nested_toml() {
        assert_eq!(
            set_option("kitty", "cursor_shape", "beam", "cursor_shape block\n").unwrap(),
            "cursor_shape beam\n"
        );
        assert!(set_option("kitty", "scrollback_lines", "-2", "").is_err());
        assert!(set_option("kitty", "window_padding_width", "101", "").is_err());
        assert_eq!(
            set_option(
                "alacritty",
                "font.normal.family",
                "DejaVu Sans Mono",
                "[font]\nnormal = { family = \"Old\", style = \"Regular\" } # keep\n"
            )
            .unwrap(),
            "[font]\nnormal = { family = \"DejaVu Sans Mono\", style = \"Regular\" } # keep\n"
        );
        let updated = set_option(
            "alacritty",
            "colors.primary.background",
            "#123456",
            "# colors\n",
        )
        .unwrap();
        let parsed = updated.parse::<toml_edit::DocumentMut>().unwrap();
        assert_eq!(
            parsed["colors"]["primary"]["background"].as_str(),
            Some("#123456")
        );
        let updated = set_option(
            "alacritty",
            "cursor.style.shape",
            "Beam",
            "[cursor]\nstyle = { blinking = \"On\" }\n",
        )
        .unwrap();
        let parsed = updated.parse::<toml_edit::DocumentMut>().unwrap();
        assert_eq!(parsed["cursor"]["style"]["shape"].as_str(), Some("Beam"));
        assert_eq!(parsed["cursor"]["style"]["blinking"].as_str(), Some("On"));
        assert!(set_option("alacritty", "colors.primary.foreground", "#bad", "").is_err());
        assert!(set_option("alacritty", "font.normal.family", "bad\nvalue", "").is_err());
        assert!(set_option("alacritty", "cursor.style.shape", "Beam", "cursor = 1\n").is_err());
    }

    #[test]
    fn gtk_settings_update_only_the_settings_section() {
        let input = "[Other]\ngtk-theme-name=Other\n[Settings]\ngtk-theme-name=Old\n# keep\n";
        assert_eq!(
            set_option("gtk3", "gtk-theme-name", "Adwaita", input).unwrap(),
            "[Other]\ngtk-theme-name=Other\n[Settings]\ngtk-theme-name=Adwaita\n# keep\n"
        );
        assert_eq!(
            set_option("gtk3", "gtk-enable-animations", "false", "").unwrap(),
            "[Settings]\ngtk-enable-animations=false"
        );
        assert!(set_option("gtk3", "gtk-font-name", "Sans\\n10", input).is_err());
        assert!(set_option(
            "gtk3",
            "gtk-theme-name",
            "Adwaita",
            "[Settings]\n[Settings]\n"
        )
        .is_err());
    }

    #[test]
    fn git_options_preserve_comments_and_quote_values() {
        let input = "[User]\r\n\tNAME = \"Old # Name\"  # keep\r\n[core]\r\n\teditor = vim\r\n";
        assert_eq!(
            set_option("git", "user.name", "A \"Name\" \\ X", input).unwrap(),
            "[User]\r\n\tNAME = \"A \\\"Name\\\" \\\\ X\"  # keep\r\n[core]\r\n\teditor = vim\r\n"
        );
        assert_eq!(
            set_option("git", "pull.rebase", "true", "[core]\neditor = vim\n").unwrap(),
            "[core]\neditor = vim\n[pull]\nrebase = \"true\"\n"
        );
        assert!(set_option("git", "pull.rebase", "true", "[pull]\nrebase\n").is_err());
        assert!(set_option(
            "git",
            "pull.rebase",
            "true",
            "[pull]\nrebase = false\n[PULL]\n"
        )
        .is_err());
        assert!(set_option("git", "user.name", "new\n[core]", input).is_err());
        assert!(set_option("git", "color.ui", "invalid", "").is_err());
        assert!(set_option(
            "git",
            "user.name",
            "name",
            "[user]\nname = old\\\n continued\n"
        )
        .is_err());
    }

    #[test]
    fn starship_options_support_root_and_nested_toml() {
        let input = "# prompt\r\n[directory]\r\ntruncation_length = 3 # keep\r\n";
        let updated = set_option("starship", "add_newline", "false", input).unwrap();
        assert!(!updated.replace("\r\n", "").contains('\n'));
        let parsed = updated.parse::<toml_edit::DocumentMut>().unwrap();
        assert_eq!(parsed["add_newline"].as_bool(), Some(false));
        assert_eq!(
            parsed["directory"]["truncation_length"].as_integer(),
            Some(3)
        );
        assert_eq!(
            set_option("starship", "directory.truncation_length", "5", input).unwrap(),
            "# prompt\r\n[directory]\r\ntruncation_length = 5 # keep\r\n"
        );
        assert!(set_option("starship", "scan_timeout", "-1", input).is_err());
        assert!(set_option("starship", "package.disabled", "true", "package = 1\n").is_err());
        assert!(set_option("starship", "font.size", "12", input).is_err());
    }

    #[test]
    fn dunst_edits_global_settings_and_keeps_inline_comments() {
        let input = "[global]\n  width = 300  # pixels\n[urgency_normal]\nwidth = 400\n";
        assert_eq!(
            set_option("dunst", "width", "500", input).unwrap(),
            "[global]\n  width = 500  # pixels\n[urgency_normal]\nwidth = 400\n"
        );
        assert_eq!(
            set_option(
                "dunst",
                "font",
                "Sans 12",
                "[global]\nfont = \"Sans 10\" # font\n"
            )
            .unwrap(),
            "[global]\nfont = Sans 12 # font\n"
        );
        assert_eq!(
            set_option("dunst", "origin", "top-left", "").unwrap(),
            "[global]\norigin=top-left"
        );
        assert!(set_option("dunst", "transparency", "101", input).is_err());
        assert!(set_option("dunst", "font", "Sans\n[rule]", input).is_err());
    }
}
