import { extensionHelp, fileRules, type Entry } from "./fileCatalog";
import { emptyConfig, profileForPath, type AppConfig } from "./appConfig";

export type FileInfo = { app: string; name: string; path: string; format: string; support: string; location: string };
export type FileHelp = { title: string; app: string; about: string | null; what: string; impact: string; note: string };

const hidden = (name: string) => name.replace(/^\./, "");

export function findEntry(path: string, config: AppConfig = emptyConfig()): Entry | undefined {
  const profile = profileForPath(config, path);
  const match = fileRules.find(([pattern]) => pattern.test(path));
  const builtin = match ? config.fileHelp.find((entry) => entry.pattern === match[0].source) ?? match[1] : undefined;
  if (profile && (builtin || profile.about || profile.what || profile.impact)) {
    return {
      app: profile.name,
      about: profile.about || builtin?.about || "",
      what: profile.what || builtin?.what || "A configuration file recognized by a custom profile.",
      impact: profile.impact || builtin?.impact || "The effect depends on its contents. Make a backup first.",
    };
  }
  return builtin;
}

export function describeFile(file: FileInfo, config: AppConfig = emptyConfig()): FileHelp {
  const entry = findEntry(file.path, config);
  const system = file.location.toLowerCase().includes("system") || file.path.startsWith("/etc/");
  const scope = system ? "System-wide file; saving usually needs administrator rights." : "Per-user file; only your account is affected.";
  const ext = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase() : "";
  const extension = ext in extensionHelp ? ext : file.name.endsWith("rc") ? "rc" : "";
  const kind = config.extensionHelp.find((item) => item.extension === extension)?.description ?? extensionHelp[extension] ?? "";
  const app = profileForPath(config, file.path)?.name ?? entry?.app ?? file.app;
  return {
    title: file.name,
    app,
    about: entry?.about || null,
    what: entry?.what ?? `Likely a configuration file of "${hidden(file.app)}" (guessed from its location). ${kind || "No specific description is known."}`,
    impact: `${entry?.impact ?? `Changing it can alter how ${hidden(file.app)} behaves; the exact effect depends on its contents. Make a backup first.`} ${scope}`,
    note: `${file.format}; editor support: ${file.support}.`,
  };
}
