export type SettingLine = { key: string; fullKey: string; value: string };

/** Parses the setting on a given line, tracking the enclosing `[section]`. */
export function parseSettingLine(content: string, lineIndex: number): SettingLine | null {
  const lines = content.split(/\r?\n/);
  let section = "";
  for (let i = 0; i <= lineIndex && i < lines.length; i++) {
    const text = lines[i].trim();
    const header = /^\[+\s*([^\]]+?)\s*\]+$/.exec(text);
    if (header) {
      if (i === lineIndex) return null;
      section = header[1].replace(/^"(.*)"$/, "$1");
      continue;
    }
    if (i !== lineIndex) continue;
    if (!text || text.startsWith("#") || text.startsWith(";")) return null;
    const match = /^([A-Za-z0-9_.\-"]+)\s*(?:=|\s)\s*(.*)$/.exec(text) ?? /^([A-Za-z0-9_.\-"]+)$/.exec(text);
    if (!match) return null;
    const key = match[1].replace(/"/g, "");
    const value = (match[2] ?? "").replace(/\s+[#;].*$/, "").trim();
    return { key, fullKey: section ? `${section}.${key}` : key, value };
  }
  return null;
}
