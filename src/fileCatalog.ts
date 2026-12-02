import defaults from "./defaultConfig.json";

export type Entry = { app: string; about: string; what: string; impact: string };
export const fileRules: [RegExp, Entry][] = defaults.fileHelp.map(({ pattern, ...entry }) => [new RegExp(pattern), entry]);
export const extensionHelp: Record<string, string> = Object.fromEntries(
  defaults.extensionHelp.map(({ extension, description }) => [extension, description]),
);
