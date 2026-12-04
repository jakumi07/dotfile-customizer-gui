use crate::app_config::{FormatOption, ValueType};
use crate::document::SourceDocument;
use std::collections::HashSet;
use std::ops::Range;

struct Node {
    range: Range<usize>,
    kind: Kind,
}

enum Kind {
    Object(Vec<(String, Node)>),
    Array,
    String,
    Boolean,
    Number,
    Null,
}

struct Parser<'a> {
    input: &'a str,
    pos: usize,
}

impl Parser<'_> {
    fn whitespace(&mut self) {
        while self
            .input
            .as_bytes()
            .get(self.pos)
            .is_some_and(u8::is_ascii_whitespace)
        {
            self.pos += 1;
        }
    }

    fn string(&mut self) -> Result<String, String> {
        let start = self.pos;
        self.pos += 1;
        while let Some(&byte) = self.input.as_bytes().get(self.pos) {
            self.pos += 1;
            match byte {
                b'\\' => self.pos += 1,
                b'"' => {
                    return serde_json::from_str(&self.input[start..self.pos])
                        .map_err(|e| format!("Cannot parse JSON string: {e}"))
                }
                _ => {}
            }
        }
        Err("Unterminated JSON string.".into())
    }

    fn value(&mut self) -> Result<Node, String> {
        self.whitespace();
        let start = self.pos;
        let kind =
            match self.input.as_bytes().get(self.pos) {
                Some(b'{') => {
                    self.pos += 1;
                    let mut entries = Vec::new();
                    let mut keys = HashSet::new();
                    self.whitespace();
                    while self.input.as_bytes().get(self.pos) != Some(&b'}') {
                        let key = self.string()?;
                        if !keys.insert(key.clone()) {
                            return Err(format!(
                                "Duplicate JSON property {key:?}; use direct text editing."
                            ));
                        }
                        self.whitespace();
                        self.pos += 1; // colon, already validated
                        let value = self.value()?;
                        entries.push((key, value));
                        self.whitespace();
                        if self.input.as_bytes().get(self.pos) == Some(&b',') {
                            self.pos += 1;
                            self.whitespace();
                        } else {
                            break;
                        }
                    }
                    self.pos += 1;
                    Kind::Object(entries)
                }
                Some(b'[') => {
                    self.pos += 1;
                    self.whitespace();
                    while self.input.as_bytes().get(self.pos) != Some(&b']') {
                        self.value()?;
                        self.whitespace();
                        if self.input.as_bytes().get(self.pos) == Some(&b',') {
                            self.pos += 1;
                        } else {
                            break;
                        }
                    }
                    self.pos += 1;
                    Kind::Array
                }
                Some(b'"') => {
                    self.string()?;
                    Kind::String
                }
                Some(_) => {
                    while self.input.as_bytes().get(self.pos).is_some_and(|c| {
                        !c.is_ascii_whitespace() && !matches!(c, b',' | b']' | b'}')
                    }) {
                        self.pos += 1;
                    }
                    match &self.input[start..self.pos] {
                        "true" | "false" => Kind::Boolean,
                        "null" => Kind::Null,
                        _ => Kind::Number,
                    }
                }
                None => return Err("Missing JSON value.".into()),
            };
        Ok(Node {
            range: start..self.pos,
            kind,
        })
    }
}

pub(super) fn set_option(
    option: &FormatOption,
    value: &str,
    input: &str,
) -> Result<String, String> {
    if input.contains('\r') && input.replace("\r\n", "").contains(['\r', '\n']) {
        return Err("Guided editing requires consistent LF or CRLF line endings.".into());
    }

    serde_json::from_str::<serde_json::Value>(input)
        .map_err(|e| format!("Cannot parse this JSON document: {e}"))?;
    let root = Parser { input, pos: 0 }.value()?;
    let replacement = match option.value_type {
        ValueType::String => serde_json::to_string(value).map_err(|e| e.to_string())?,
        ValueType::Boolean => value.to_owned(),
        ValueType::Integer => value
            .parse::<i64>()
            .map_err(|_| "Enter a whole number.")?
            .to_string(),
        ValueType::Number => {
            let number: serde_json::Value =
                serde_json::from_str(value).map_err(|_| "Enter a valid JSON number.")?;
            if !number.is_number() {
                return Err("Enter a valid JSON number.".into());
            }
            value.to_owned()
        }
        ValueType::Color => return Err("Color is not supported for JSON options.".into()),
    };
    let parts: Vec<_> = option.key.split('.').collect();
    let mut node = &root;
    for (index, part) in parts.iter().enumerate() {
        let Kind::Object(entries) = &node.kind else {
            return Err(
                "The JSON path crosses a non-object value; use direct text editing.".into(),
            );
        };
        if let Some((_, child)) = entries.iter().find(|(key, _)| key == part) {
            if index + 1 == parts.len() {
                let compatible = matches!(
                    (&child.kind, option.value_type),
                    (Kind::String, ValueType::String)
                        | (Kind::Boolean, ValueType::Boolean)
                        | (Kind::Number, ValueType::Number)
                );
                let integer = matches!(
                    (&child.kind, option.value_type),
                    (Kind::Number, ValueType::Integer)
                ) && input[child.range.clone()].parse::<i64>().is_ok();
                if !compatible && !integer {
                    return Err(
                        "The existing JSON value has a different type; use direct text editing."
                            .into(),
                    );
                }
                let mut doc = SourceDocument::new(input.to_owned());
                doc.replace(child.range.clone(), replacement)?;
                return Ok(doc.render());
            }
            node = child;
        } else {
            let mut addition = replacement;
            for (offset, name) in parts[index..].iter().enumerate().rev() {
                let key = serde_json::to_string(name).map_err(|e| e.to_string())?;
                addition = format!("{key}: {addition}");
                if offset != 0 {
                    addition = format!("{{{addition}}}");
                }
            }
            let at = entries
                .last()
                .map_or(node.range.start + 1, |(_, child)| child.range.end);
            if !entries.is_empty() {
                addition.insert_str(0, ", ");
            }
            let mut doc = SourceDocument::new(input.to_owned());
            doc.replace(at..at, addition)?;
            return Ok(doc.render());
        }
    }
    Err("Invalid JSON path.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_config::{AppConfig, Syntax};
    use crate::guided::set_configured_option;

    fn fixture(key: &str, value_type: ValueType, example: &str) -> AppConfig {
        let mut config = AppConfig::defaults().unwrap();
        let mut format = config.formats[0].clone();
        format.id = "json-test".into();
        format.syntax = Syntax::Json;
        let mut option = format.options[0].clone();
        option.key = key.into();
        option.value_type = value_type;
        option.example = example.into();
        option.section = None;
        option.field = None;
        option.allowed_chars = None;
        option.choices.clear();
        option.input_type = None;
        option.min = None;
        option.max = None;
        option.step = None;
        format.options = vec![option];
        config.formats.push(format);
        config
    }

    fn edit(config: &AppConfig, value: &str, input: &str) -> Result<String, String> {
        let option = &config.formats.last().unwrap().options[0];
        set_configured_option(config, "json-test", &option.key, value, input)
    }

    #[test]
    fn edits_and_adds_scalars_without_rewriting_unrelated_bytes() {
        let config = fixture("editor.font", ValueType::String, "text");
        config.validate().unwrap();
        let input = "{\r\n  \"other\": [1, {\"x\": true}],\r\n  \"editor\": { \"font\" : \"old\", \"keep\": 1e2 }\r\n}\r\n";
        assert_eq!(edit(&config, "a \"quote\" \\ path", input).unwrap(),
            "{\r\n  \"other\": [1, {\"x\": true}],\r\n  \"editor\": { \"font\" : \"a \\\"quote\\\" \\\\ path\", \"keep\": 1e2 }\r\n}\r\n");
        let result = edit(&config, "new", "{\n  \"other\": 1\n}\n").unwrap();
        assert_eq!(
            result,
            "{\n  \"other\": 1, \"editor\": {\"font\": \"new\"}\n}\n"
        );
        assert_eq!(
            edit(&config, "new", "{}").unwrap(),
            "{\"editor\": {\"font\": \"new\"}}"
        );
        let config = fixture("enabled", ValueType::Boolean, "true");
        assert_eq!(
            edit(&config, "false", "{\"enabled\": true}").unwrap(),
            "{\"enabled\": false}"
        );
        let config = fixture("count", ValueType::Integer, "1");
        assert_eq!(
            edit(&config, "-10", "{\"count\": 1}").unwrap(),
            "{\"count\": -10}"
        );
        let config = fixture("ratio", ValueType::Number, "1.5");
        assert_eq!(
            edit(&config, "2.5", "{\"ratio\": 1}").unwrap(),
            "{\"ratio\": 2.5}"
        );
        assert_eq!(
            edit(&config, "9007199254740993", "{\"ratio\": 1}").unwrap(),
            "{\"ratio\": 9007199254740993}"
        );
    }

    #[test]
    fn rejects_invalid_ambiguous_or_conflicting_input() {
        let config = fixture("editor.font", ValueType::String, "text");
        for input in [
            "",
            "{\"editor\":",
            "{\"editor\":{},\"editor\":{}}",
            "{\"other\":[{\"x\":1,\"x\":2}]}",
            "{\"editor\": []}",
            "{\"editor\":{\"font\": true}}",
            "{\r\n\"editor\": {}\n}",
        ] {
            assert!(edit(&config, "new", input).is_err(), "{input}");
        }
        let mut conflict = config.clone();
        let format = conflict.formats.last_mut().unwrap();
        let mut parent = format.options[0].clone();
        parent.key = "editor".into();
        format.options.push(parent);
        assert!(conflict.validate().is_err());
        conflict.formats.last_mut().unwrap().options.reverse();
        assert!(conflict.validate().is_err());
        let mut metadata = config.clone();
        metadata.formats.last_mut().unwrap().options[0].section = Some("ignored".into());
        assert!(metadata.validate().is_err());
        let number = fixture("n", ValueType::Number, "1");
        assert!(edit(&number, "NaN", "{}").is_err());
        assert!(edit(&number, "inf", "{}").is_err());
        assert!(edit(&number, "+1", "{}").is_err());
    }
}
