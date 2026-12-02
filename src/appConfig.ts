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
export type AppConfig = { version: 1; profiles: Profile[]; fileHelp: FileHelpOverride[]; settingHelp: SettingHelpOverride[]; extensionHelp: { extension: string; description: string }[] };
export type ConfigView = { path: string; config: AppConfig };

export const emptyConfig = (): AppConfig => ({ version: 1, profiles: [], fileHelp: [], settingHelp: [], extensionHelp: [] });

export function profileForPath(config: AppConfig, path: string): Profile | undefined {
  return config.profiles.filter((profile) => profile.pathSuffix !== "" && path.endsWith(profile.pathSuffix))
    .sort((a, b) => b.pathSuffix.length - a.pathSuffix.length)[0];
}
