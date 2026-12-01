import { invoke } from "@tauri-apps/api/core";
import { catalogs, detectedKind, type Option } from "./GuidedPanel";
import { parseSettingLine } from "./settingLine";

export type SettingHelp = { key: string; value: string; what: string | null; effect: string | null; source: string | null };

function effectOf(option: Option): string {
  if (option.choices) return `Accepted values: ${option.choices.join(", ")}.`;
  if (option.type === "color") return "Accepts a color such as #rrggbb; changing it recolors the affected element.";
  if (option.type === "number") return `Accepts a number from ${option.min} to ${option.max}.`;
  return `Accepts free-form text, for example "${option.example}".`;
}

/** Resolves help for the setting on a line: built-in catalog first, then local man pages. */
export async function lookupSettingHelp(path: string, content: string, lineIndex: number): Promise<SettingHelp | null> {
  const line = parseSettingLine(content, lineIndex);
  if (!line) return null;
  const kind = detectedKind(path);
  const options = kind === "none" ? [] : catalogs[kind];
  const option = options.find((item) => item.key === line.fullKey) ?? options.find((item) => item.key === line.key);
  if (option) return { key: line.fullKey, value: line.value, what: option.description, effect: effectOf(option), source: "Built-in catalog" };
  let doc: string | null = null;
  try {
    doc = await invoke<string | null>("lookup_setting_doc", { path, key: line.key });
  } catch (error) {
    console.error("Could not look up local documentation:", error);
  }
  return { key: line.fullKey, value: line.value, what: doc, effect: null, source: doc ? "Local man page" : null };
}
