import { invoke } from "@tauri-apps/api/core";
import { parseSettingLine } from "./settingLine";
import { emptyConfig, formatForPath, profileForPath, type AppConfig, type FormatOption } from "./appConfig";
import { jsonSettingLines } from "./jsonSettingLine";

export type SettingHelp = { key: string; value: string; what: string | null; effect: string | null; source: string | null };

function effectOf(option: FormatOption): string {
  if (option.choices) return `Accepted values: ${option.choices.join(", ")}.`;
  if (option.valueType === "boolean") return "Accepted values: true, false.";
  if (option.valueType === "color") return "Accepts a color such as #rrggbb; changing it recolors the affected element.";
  if (option.valueType === "integer" || option.valueType === "number") {
    const type = option.valueType === "integer" ? "whole number" : "number";
    if (option.min !== undefined && option.max !== undefined) return `Accepts a ${type} from ${option.min} to ${option.max}.`;
    if (option.min !== undefined) return `Accepts a ${type} of at least ${option.min}.`;
    if (option.max !== undefined) return `Accepts a ${type} of at most ${option.max}.`;
    return `Accepts a ${type}.`;
  }
  return `Accepts text, for example "${option.example}".`;
}

/** Resolves help for the setting on a line: built-in catalog first, then local man pages. */
export async function lookupSettingHelp(path: string, content: string, lineIndex: number, config: AppConfig = emptyConfig()): Promise<SettingHelp | null> {
  const profile = profileForPath(config, path);
  const format = formatForPath(config, path);
  const isJson = !profile && format?.syntax === "json";
  const line = isJson ? jsonSettingLines(content).get(lineIndex) : parseSettingLine(content, lineIndex);
  if (!line) return null;
  const custom = profile?.settings.find((item) => item.key === line.fullKey || item.key === line.key);
  if (custom) return { key: line.fullKey, value: line.value, what: custom.description || null, effect: custom.choices.length ? `Accepted values: ${custom.choices.join(", ")}.` : null, source: "Custom configuration" };
  const options = format?.options ?? [];
  const option = options.find((item) => item.key === line.fullKey) ?? (!isJson ? options.find((item) => item.key === line.key) : undefined);
  if (option) return { key: line.fullKey, value: line.value, what: option.description, effect: effectOf(option), source: "App configuration" };
  if (isJson) return null;
  let doc: string | null = null;
  try {
    doc = await invoke<string | null>("lookup_setting_doc", { path, key: line.key });
  } catch (error) {
    console.error("Could not look up local documentation:", error);
  }
  return { key: line.fullKey, value: line.value, what: doc, effect: null, source: doc ? "Local man page" : null };
}
