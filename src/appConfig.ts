import defaults from "./defaultConfig.json";
import { invoke } from "@tauri-apps/api/core";

export type CustomSetting = {
  key: string;
  label: string;
  description: string;
  example: string;
  choices: string[];
  guided: boolean;
};

export type Profile = {
  id: string;
  pathSuffix: string;
  name: string;
  about: string;
  what: string;
  impact: string;
  template: "none" | "flat-equals";
  settings: CustomSetting[];
};

export type FileHelpOverride = { pattern: string; app: string; about: string; what: string; impact: string };
export type SettingHelpOverride = { kind: string; key: string; label: string; description: string };
export type FormatOption = {
  key: string; label: string; description: string; example: string; choices?: string[];
  type?: string; min?: number; max?: number; step?: string; valueType: string;
  section?: string; field?: string; allowedChars?: string;
};
export type Format = {
  id: string; label: string; reference: string; scanLabel: string; syntax: string; warning?: string;
  matches: { suffix: string; component?: string }[]; options: FormatOption[];
};
export type AppConfig = { version: number; formats: Format[]; profiles: Profile[]; fileHelp: FileHelpOverride[]; settingHelp: SettingHelpOverride[]; extensionHelp: { extension: string; description: string }[] };
export type ConfigView = { path: string; config: AppConfig };
export type ConfigExport = { baselineId: number; config: AppConfig };
export type ImportAddition = { kind: string; identity: string };
export type ImportPreview = {
  previewId: number;
  baselineId: number;
  additions: ImportAddition[];
  conflicts: string[];
  canApply: boolean;
  limitations: string;
};

const MAX_CONFIG_BYTES = 2 * 1024 * 1024;

export const emptyConfig = (): AppConfig => structuredClone(defaults);

export function formatForPath(config: AppConfig, path: string): Format | undefined {
  return config.formats.find((format) => format.matches.some((rule) =>
    path.endsWith(rule.suffix) && (!rule.component || path.split("/").includes(rule.component))));
}

export function validateConfig(config: AppConfig): void {
  if (config.version !== 2) throw new Error("Unsupported DotTinker configuration version.");
  for (const format of config.formats) {
    for (const option of format.options) {
      if ((option.min !== undefined && !Number.isFinite(option.min)) ||
          (option.max !== undefined && !Number.isFinite(option.max))) {
        throw new Error(`Invalid numeric limit for ${option.key}.`);
      }
    }
  }
  for (const entry of config.fileHelp) {
    try { new RegExp(entry.pattern); } catch {
      throw new Error(`Invalid file-help pattern: ${entry.pattern}`);
    }
  }
}

export function validateImportUpload(contents: string): void {
  if (new TextEncoder().encode(contents).length > MAX_CONFIG_BYTES) {
    throw new Error(`Configuration import exceeds the 2 MiB (${MAX_CONFIG_BYTES}-byte) limit.`);
  }
  let candidate: unknown;
  try {
    candidate = JSON.parse(contents);
  } catch (error) {
    throw new Error(`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new Error("Import must be a complete version-2 DotTinker configuration.");
  }
  const data = candidate as Record<string, unknown>;
  if (data.version !== 2 || !["formats", "profiles", "fileHelp", "settingHelp", "extensionHelp"]
    .every((field) => Array.isArray(data[field]))) {
    throw new Error("Import must be a complete version-2 DotTinker configuration.");
  }
  for (const entry of data.fileHelp as unknown[]) {
    const pattern = entry && typeof entry === "object" && "pattern" in entry
      ? (entry as Record<string, unknown>).pattern
      : undefined;
    if (typeof pattern !== "string") {
      throw new Error("Invalid file-help pattern: each pattern must be a string.");
    }
    try {
      new RegExp(pattern);
    } catch {
      throw new Error(`Invalid file-help pattern: ${pattern}`);
    }
  }
}

/**
 * Import contract for the settings UI:
 * 1. Export returns the full version-2 config plus a public, process-local baseline ID.
 *    Save that baseline to a new file through the native save dialog.
 * 2. Preview accepts the complete edited JSON. The client checks JavaScript regex
 *    compatibility; Rust validates its supported regex syntax, schema, and limits
 *    authoritatively, then returns additions/conflicts without saving.
 * 3. Confirm accepts only an applicable preview for that baseline, rechecks freshness,
 *    and saves additively with a private recoverable backup; cancel discards the preview.
 *
 * IDs are not credentials and expire on reload, a subsequent export, or a config change.
 * Existing definitions cannot be changed or removed. Regex intersection is not proven;
 * the preview describes its conservative path-rule checks in `limitations`.
 */
export async function exportAppConfig(): Promise<ConfigExport> {
  const exported = await invoke<ConfigExport>("export_app_config");
  validateConfig(exported.config);
  return exported;
}

export function saveAppConfigExport(baselineId: number): Promise<string | null> {
  return invoke<string | null>("save_app_config_export", { baselineId });
}

export async function previewAppConfigImport(
  baselineId: number,
  contents: string,
): Promise<ImportPreview> {
  validateImportUpload(contents);
  return invoke<ImportPreview>("preview_app_config_import", {
    baselineId,
    content: contents,
  });
}

export function confirmAppConfigImport(
  baselineId: number,
  previewId: number,
): Promise<ConfigView> {
  return invoke<ConfigView>("confirm_app_config_import", { baselineId, previewId });
}

export function cancelAppConfigImport(previewId: number): Promise<void> {
  return invoke<void>("cancel_app_config_import", { previewId });
}

export function profileForPath(config: AppConfig, path: string): Profile | undefined {
  return config.profiles.filter((profile) => profile.pathSuffix !== "" && path.endsWith(profile.pathSuffix))
    .sort((a, b) => b.pathSuffix.length - a.pathSuffix.length)[0];
}
