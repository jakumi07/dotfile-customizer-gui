import { extensionHelp, fileRules, type Entry } from "./fileCatalog";

export type FileInfo = { app: string; name: string; path: string; format: string; support: string; location: string };
export type FileHelp = { title: string; app: string; about: string | null; what: string; impact: string; note: string };

const hidden = (name: string) => name.replace(/^\./, "");

export function findEntry(path: string): Entry | undefined {
  return fileRules.find(([pattern]) => pattern.test(path))?.[1];
}

export function describeFile(file: FileInfo): FileHelp {
  const entry = findEntry(file.path);
  const system = file.location.toLowerCase().includes("system") || file.path.startsWith("/etc/");
  const scope = system ? "System-wide file; saving usually needs administrator rights." : "Per-user file; only your account is affected.";
  const ext = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase() : "";
  const kind = extensionHelp[ext] ?? (file.name.endsWith("rc") ? extensionHelp.rc : "");
  const app = entry?.app ?? file.app;
  return {
    title: file.name,
    app,
    about: entry?.about ?? null,
    what: entry?.what ?? `Likely a configuration file of "${hidden(file.app)}" (guessed from its location). ${kind || "No specific description is known."}`,
    impact: `${entry?.impact ?? `Changing it can alter how ${hidden(file.app)} behaves; the exact effect depends on its contents. Make a backup first.`} ${scope}`,
    note: `${file.format}; editor support: ${file.support}.`,
  };
}
