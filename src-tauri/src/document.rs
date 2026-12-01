use std::ops::Range;

/// A UTF-8 source document with edits expressed against its original contents.
///
/// Unedited bytes are copied verbatim, including line endings and whitespace.
#[derive(Debug, Clone)]
pub struct SourceDocument {
    original: String,
    edits: Vec<Edit>,
}

#[derive(Debug, Clone)]
struct Edit {
    range: Range<usize>,
    replacement: String,
}

impl SourceDocument {
    pub fn new(original: String) -> Self {
        Self {
            original,
            edits: Vec::new(),
        }
    }

    pub fn original(&self) -> &str {
        &self.original
    }

    /// Stage a replacement at original byte offsets. A second replacement of the
    /// same range updates the staged edit; intersecting edits are rejected.
    pub fn replace(&mut self, range: Range<usize>, replacement: String) -> Result<(), String> {
        if range.start > range.end
            || range.end > self.original.len()
            || !self.original.is_char_boundary(range.start)
            || !self.original.is_char_boundary(range.end)
        {
            return Err("The edit is not on valid UTF-8 document boundaries.".to_string());
        }

        if let Some(index) = self.edits.iter().position(|edit| edit.range == range) {
            if self.original[range.clone()] == replacement {
                self.edits.remove(index);
            } else {
                self.edits[index].replacement = replacement;
            }
            return Ok(());
        }

        if self.edits.iter().any(|edit| {
            (range.start < edit.range.end && edit.range.start < range.end)
                || (range.is_empty()
                    && range.start >= edit.range.start
                    && range.start <= edit.range.end)
                || (edit.range.is_empty()
                    && edit.range.start >= range.start
                    && edit.range.start <= range.end)
        }) {
            return Err("The edit overlaps an existing staged edit.".to_string());
        }

        if self.original[range.clone()] != replacement {
            self.edits.push(Edit { range, replacement });
            self.edits.sort_by_key(|edit| edit.range.start);
        }
        Ok(())
    }

    pub fn render(&self) -> String {
        let mut result = String::new();
        let mut cursor = 0;
        for edit in &self.edits {
            result.push_str(&self.original[cursor..edit.range.start]);
            result.push_str(&edit.replacement);
            cursor = edit.range.end;
        }
        result.push_str(&self.original[cursor..]);
        result
    }

    pub fn discard(&mut self) {
        self.edits.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_kitty_and_konsole_untouched_bytes() {
        let fixtures = [
            "# kitty\r\nfont_size 11.0\r\nbackground #ffffff\r\n",
            "[General]\nName=Example\n\n[Appearance]\nColorScheme=Breeze",
            "",
        ];
        for fixture in fixtures {
            let doc = SourceDocument::new(fixture.to_string());
            assert_eq!(doc.original(), fixture);
            assert_eq!(doc.render(), fixture);
        }
    }

    #[test]
    fn replaces_only_selected_spans_and_reverts_edits() {
        let input = "# comment\r\nfont_size 11.0\r\nbackground #ffffff";
        let mut doc = SourceDocument::new(input.to_string());
        let start = input.find("11.0").unwrap();
        doc.replace(start..start + 4, "12.5".into()).unwrap();
        assert_eq!(
            doc.render(),
            "# comment\r\nfont_size 12.5\r\nbackground #ffffff"
        );
        doc.replace(start..start + 4, "11.0".into()).unwrap();
        assert_eq!(doc.render(), input);
        doc.replace(input.len()..input.len(), "\r\nfont_family monospace".into())
            .unwrap();
        doc.discard();
        assert_eq!(doc.render(), input);
    }

    #[test]
    fn rejects_overlaps_and_invalid_utf8_boundaries() {
        let mut doc = SourceDocument::new("x café y".into());
        doc.replace(2..7, "tea".into()).unwrap();
        assert!(doc.replace(3..8, "invalid".into()).is_err());
        assert!(doc.replace(6..6, "invalid".into()).is_err());
        assert!(doc.replace(3..3, "overlap".into()).is_err());
        assert_eq!(doc.render(), "x tea y");
    }

    #[test]
    fn applies_disjoint_edits_at_original_offsets() {
        let mut doc = SourceDocument::new("one two three".into());
        doc.replace(8..13, "3".into()).unwrap();
        doc.replace(0..3, "first".into()).unwrap();
        doc.replace(4..7, "2".into()).unwrap();
        assert_eq!(doc.render(), "first 2 3");
    }
}
