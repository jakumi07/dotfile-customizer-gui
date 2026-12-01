use std::collections::HashMap;
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

#[derive(Default)]
pub struct DocCache(Arc<Mutex<HashMap<(String, String), Option<String>>>>);

impl DocCache {
    pub fn clone_handle(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

fn safe_token(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 100
        && !value.starts_with('-')
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// Maps a config file path to the man page that documents it.
fn man_page_for(path: &str) -> Option<String> {
    let name = path.rsplit('/').next()?;
    let page = match name {
        ".gitconfig" | "gitconfig" | "config" if path.contains("git") => "git-config".to_string(),
        other => other.trim_start_matches('.').to_string(),
    };
    safe_token(&page).then_some(page)
}

fn read_man_page(page: &str) -> Option<String> {
    let mut child = Command::new("man")
        .args(["-P", "cat", page])
        .env("MANWIDTH", "100")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.read_to_end(&mut bytes);
        let _ = tx.send(bytes);
    });
    match rx.recv_timeout(Duration::from_secs(3)) {
        Ok(bytes) => {
            let _ = child.wait();
            Some(String::from_utf8_lossy(&bytes).into_owned())
        }
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            None
        }
    }
}

fn strip_overstrike(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if c == '\u{8}' {
            out.pop();
        } else {
            out.push(c);
        }
    }
    out
}

/// Finds the entry for `key` in rendered man page text: a line whose first word is
/// the key, followed by its indented paragraph.
pub fn extract_doc(text: &str, key: &str) -> Option<String> {
    let text = strip_overstrike(text);
    let lines: Vec<&str> = text.lines().collect();
    for (i, line) in lines.iter().enumerate() {
        let trimmed = line.trim();
        let mut words = trimmed.splitn(2, char::is_whitespace);
        let first = words.next().unwrap_or("");
        if !first.eq_ignore_ascii_case(key) || !line.starts_with(' ') {
            continue;
        }
        let mut parts = vec![words.next().unwrap_or("").trim().to_string()];
        for next in &lines[i + 1..] {
            if next.trim().is_empty() {
                if parts.iter().any(|p| !p.is_empty()) {
                    break;
                }
                continue;
            }
            parts.push(next.trim().to_string());
        }
        let doc = parts
            .into_iter()
            .filter(|p| !p.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        if doc.len() < 20 {
            continue;
        }
        return Some(doc.chars().take(600).collect());
    }
    None
}

pub fn lookup(cache: &DocCache, path: &str, key: &str) -> Option<String> {
    if !safe_token(key) {
        return None;
    }
    let page = man_page_for(path)?;
    let cache_key = (page.clone(), key.to_ascii_lowercase());
    if let Some(hit) = cache.0.lock().ok()?.get(&cache_key) {
        return hit.clone();
    }
    let result = read_man_page(&page).and_then(|text| extract_doc(&text, key));
    cache.0.lock().ok()?.insert(cache_key, result.clone());
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_paragraph_for_key() {
        let text = "OPTIONS\n     Port    Specifies the port number that\n             sshd listens on.\n\n     Protocol\n             Obsolete setting here.\n";
        assert_eq!(
            extract_doc(text, "port").unwrap(),
            "Specifies the port number that sshd listens on."
        );
        assert!(extract_doc(text, "missing").is_none());
    }

    #[test]
    fn rejects_unsafe_names() {
        assert!(man_page_for("/tmp/--help").is_none());
        assert_eq!(
            man_page_for("/etc/ssh/sshd_config").as_deref(),
            Some("sshd_config")
        );
        assert_eq!(
            man_page_for("/home/u/.gitconfig").as_deref(),
            Some("git-config")
        );
        assert!(!safe_token("a b"));
    }
}
