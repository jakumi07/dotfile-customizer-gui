import type { SettingLine } from "./settingLine";

// Return only unambiguous scalar properties; arrays and dotted property names
// cannot be addressed by the guided JSON path syntax.
export function jsonSettingLines(content: string): Map<number, SettingLine> {
  const lines = new Map<number, SettingLine>();
  const ambiguous = new Set<number>();
  try {
    JSON.parse(content);
    let pos = 0;
    let line = 0;
    let countedTo = 0;
    const ws = () => { while (/\s/.test(content[pos] ?? "") && pos < content.length) pos++; };
    const string = (): string => {
      const start = pos++;
      while (pos < content.length) {
        if (content[pos] === "\\") { pos += 2; continue; }
        if (content[pos++] === '"') return JSON.parse(content.slice(start, pos)) as string;
      }
      throw new Error("Unterminated string");
    };
    const value = (path: string[], addressable: boolean): void => {
      ws();
      if (content[pos] === "{") {
        pos++; ws();
        const keys = new Set<string>();
        while (content[pos] !== "}") {
          const keyStart = pos;
          const key = string();
          if (keys.has(key)) throw new Error("Duplicate property");
          keys.add(key);
          ws(); pos++; ws();
          const start = pos;
          const scalar = content[pos] !== "{" && content[pos] !== "[";
          const validPath = addressable && /^[A-Za-z0-9_-]+$/.test(key);
          value([...path, key], validPath);
          if (scalar && validPath) {
            while (countedTo < keyStart) {
              if (content[countedTo++] === "\n") line++;
            }
            const entry = { key, fullKey: [...path, key].join("."), value: content.slice(start, pos) };
            if (lines.has(line)) { lines.delete(line); ambiguous.add(line); }
            else if (!ambiguous.has(line)) lines.set(line, entry);
          }
          ws();
          if (content[pos] !== ",") break;
          pos++; ws();
        }
        pos++;
      } else if (content[pos] === "[") {
        pos++; ws();
        while (content[pos] !== "]") {
          value([], false); ws();
          if (content[pos] !== ",") break;
          pos++; ws();
        }
        pos++;
      } else if (content[pos] === '"') {
        string();
      } else {
        while (pos < content.length && !/[\s,\]}]/.test(content[pos])) pos++;
      }
    };
    value([], true);
    return lines;
  } catch {
    return new Map();
  }
}
