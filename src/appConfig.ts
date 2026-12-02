import defaults from "./defaultConfig.json";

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

export const emptyConfig = (): AppConfig => structuredClone(defaults);

export function formatForPath(config: AppConfig, path: string): Format | undefined {
  return config.formats.find((format) => format.matches.some((rule) =>
    path.endsWith(rule.suffix) && (!rule.component || path.split("/").includes(rule.component))));
}

export function validateConfig(config: AppConfig): void {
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

export function profileForPath(config: AppConfig, path: string): Profile | undefined {
  return config.profiles.filter((profile) => profile.pathSuffix !== "" && path.endsWith(profile.pathSuffix))
    .sort((a, b) => b.pathSuffix.length - a.pathSuffix.length)[0];
}
