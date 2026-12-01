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
        ("kitty", "foreground" | "background") => {
            value.len() == 7
                && value.starts_with('#')
                && value[1..].bytes().all(|c| c.is_ascii_hexdigit())
        }
        ("kitty", "detect_urls") => matches!(value, "yes" | "no"),
        ("konsole", "ColorScheme") => value
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '_' | '-')),
        ("konsole", "AntiAliasFonts" | "BoldIntense" | "BlinkingCursorEnabled") => {
            matches!(value, "true" | "false")
        }
        ("konsole", "HistorySize") => value.parse::<u32>().is_ok_and(|n| n <= 1_000_000),
        _ => return Err("This guided setting is not supported.".into()),
    };
    if !valid {
        return Err("The value is not valid for this guided setting.".into());
    }
    Ok(match (kind, key) {
        ("konsole", "ColorScheme" | "AntiAliasFonts" | "BoldIntense") => Some("Appearance"),
        ("konsole", "BlinkingCursorEnabled") => Some("Terminal Features"),
        ("konsole", "HistorySize") => Some("Scrolling"),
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

pub fn set_option(kind: &str, key: &str, value: &str, input: &str) -> Result<String, String> {
    if input.len() as u64 > crate::file_session::MAX_BYTES {
        return Err("File exceeds the guided editing size limit.".into());
    }
    if kind == "alacritty" {
        return set_alacritty_option(key, value, input);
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
            if trimmed.starts_with('[') {
                if !trimmed.ends_with(']') || trimmed[1..trimmed.len() - 1].contains(['[', ']']) {
                    return Err("Unsupported Konsole section syntax; use advanced editing.".into());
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
                        match_range = Some(offset + start..offset + line.len());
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
    let section = section.ok_or("Missing Konsole section.")?;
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

fn set_alacritty_option(key: &str, value: &str, input: &str) -> Result<String, String> {
    if input.contains('\r') && input.replace("\r\n", "").contains(['\r', '\n']) {
        return Err("Guided editing requires consistent LF or CRLF line endings.".into());
    }
    let (table_name, field, mut new_value) = match key {
        "font.size" => {
            let n = value
                .parse::<f64>()
                .ok()
                .filter(|n| n.is_finite() && *n >= 1.0 && *n <= 100.0)
                .ok_or("Font size must be between 1 and 100.")?;
            ("font", "size", toml_edit::value(n))
        }
        "window.opacity" => {
            let n = value
                .parse::<f64>()
                .ok()
                .filter(|n| n.is_finite() && *n >= 0.0 && *n <= 1.0)
                .ok_or("Opacity must be between 0 and 1.")?;
            ("window", "opacity", toml_edit::value(n))
        }
        "window.dynamic_padding" => {
            let enabled = value.parse::<bool>().map_err(|_| "Choose true or false.")?;
            ("window", "dynamic_padding", toml_edit::value(enabled))
        }
        "scrolling.history" => {
            let n = value
                .parse::<i64>()
                .ok()
                .filter(|n| *n >= 0 && *n <= 100_000)
                .ok_or("History must be between 0 and 100000.")?;
            ("scrolling", "history", toml_edit::value(n))
        }
        _ => return Err("This guided Alacritty setting is not supported.".into()),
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
    if doc.to_string() != normalized {
        return Err(
            "This TOML document cannot be round-tripped without changes; use advanced editing."
                .into(),
        );
    }
    if doc.get(table_name).is_none() {
        doc[table_name] = toml_edit::Item::Table(toml_edit::Table::new());
    }
    let table = doc
        .get_mut(table_name)
        .and_then(toml_edit::Item::as_table_mut)
        .ok_or("The target is not a standard TOML table; use advanced editing.")?;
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
}
