import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type Kind = "none" | "kitty" | "konsole" | "alacritty";
type Option = { key: string; label: string; description: string; example: string; choices?: string[]; type?: "number" | "color"; min?: number; max?: number; step?: string };

const catalogs: Record<Exclude<Kind, "none">, Option[]> = {
  kitty: [
    { key: "font_family", label: "Font family", description: "Font used for terminal text.", example: "monospace" },
    { key: "font_size", label: "Font size", description: "Font size in points (1–100).", example: "12", type: "number", min: 1, max: 100, step: "0.5" },
    { key: "foreground", label: "Text color", description: "Terminal foreground color.", example: "#dddddd", type: "color" },
    { key: "background", label: "Background color", description: "Terminal background color.", example: "#111111", type: "color" },
    { key: "background_opacity", label: "Background opacity", description: "Opacity from 0 to 1.", example: "1", type: "number", min: 0, max: 1, step: "0.05" },
    { key: "detect_urls", label: "Highlight URLs", description: "Detect and highlight URLs.", example: "yes", choices: ["yes", "no"] },
  ],
  konsole: [
    { key: "ColorScheme", label: "Color scheme", description: "Name of an installed Konsole color scheme.", example: "Breeze" },
    { key: "AntiAliasFonts", label: "Smooth fonts", description: "Enable font anti-aliasing.", example: "true", choices: ["true", "false"] },
    { key: "BoldIntense", label: "Bold intense text", description: "Render intense text in bold.", example: "true", choices: ["true", "false"] },
    { key: "BlinkingCursorEnabled", label: "Blinking cursor", description: "Allow the cursor to blink.", example: "false", choices: ["true", "false"] },
    { key: "HistorySize", label: "Scrollback lines", description: "Maximum fixed-size history (0–1,000,000).", example: "10000", type: "number", min: 0, max: 1000000, step: "1" },
  ],
  alacritty: [
    { key: "font.size", label: "Font size", description: "Font size in points (1–100).", example: "12", type: "number", min: 1, max: 100, step: "0.5" },
    { key: "window.opacity", label: "Background opacity", description: "Opacity from 0 to 1.", example: "1", type: "number", min: 0, max: 1, step: "0.05" },
    { key: "window.dynamic_padding", label: "Dynamic padding", description: "Spread extra padding around the terminal.", example: "false", choices: ["true", "false"] },
    { key: "scrolling.history", label: "Scrollback lines", description: "Maximum scrollback lines (0–100,000).", example: "10000", type: "number", min: 0, max: 100000, step: "1" },
  ],
};

function detectedKind(path: string): Kind {
  if (path.endsWith("/kitty/kitty.conf")) return "kitty";
  if (path.includes("/konsole/") && path.endsWith(".profile")) return "konsole";
  if (path.endsWith("/alacritty.toml") || path.endsWith("/.alacritty.toml")) return "alacritty";
  return "none";
}

export default function GuidedPanel({ path, content, disabled, onChange, onError, onBusyChange }: {
  path: string; content: string; disabled: boolean; onChange: (content: string) => void; onError: (error: string) => void; onBusyChange: (busy: boolean) => void;
}) {
  const [kind, setKind] = useState<Kind>(detectedKind(path));
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const items = kind === "none" ? [] : catalogs[kind].filter((option) =>
    `${option.label} ${option.key} ${option.description}`.toLowerCase().includes(search.toLowerCase()));
  const option = kind === "none" ? undefined : catalogs[kind].find((item) => item.key === selected);
  const keyName = option?.key.split(".").pop() ?? "";
  const matches = option ? content.split(/\r?\n/).flatMap((line, index) => {
    const text = line.trim();
    if (text.startsWith("#") || text.startsWith(";")) return [];
    const tail = text.startsWith(keyName) ? text.slice(keyName.length) : "";
    const found = kind === "kitty" ? /^\s/.test(tail) : /^\s*=/.test(tail);
    return found ? [`${index + 1}: ${line}`] : [];
  }) : [];

  const apply = async () => {
    if (!option || kind === "none") return;
    setBusy(true);
    onBusyChange(true);
    try {
      const updated = await invoke<string>("set_guided_option", { kind, key: option.key, value, content });
      onChange(updated);
    } catch (error) {
      onError(String(error));
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  };
  return <section className="guided" aria-labelledby="guided-title">
    <h3 id="guided-title">Guided terminal settings</h3>
    <p>Choose the correct application and file. Settings may be inherited or overridden; the effective value is not calculated. Review the resulting changes.</p>
    <label htmlFor="guided-kind">Configuration type</label>{" "}
    <select id="guided-kind" value={kind} disabled={disabled || busy} onChange={(e) => { setKind(e.target.value as Kind); setSelected(""); }}>
      <option value="none">None / unsupported</option>
      <option value="kitty">Kitty configuration</option>
      <option value="konsole">Konsole profile (.profile, not konsolerc)</option>
      <option value="alacritty">Alacritty TOML (0.13+)</option>
    </select>
    {kind !== "none" && <>
      <p>Catalog is based on upstream documentation; installed versions may differ. Examples are not necessarily defaults. Kitty includes and ambiguous or duplicate settings require advanced editing.</p>
      <label htmlFor="option-search">Search settings</label>{" "}
      <input id="option-search" value={search} onChange={(e) => setSearch(e.target.value)} />
      <label htmlFor="guided-option"> Setting</label>{" "}
      <select id="guided-option" value={selected} disabled={disabled || busy}
        onChange={(e) => { const next = catalogs[kind].find((item) => item.key === e.target.value); setSelected(e.target.value); setValue(next?.example ?? ""); }}>
        <option value="">Select a setting</option>
        {items.map((item) => <option key={item.key} value={item.key}>{item.label} ({item.key})</option>)}
      </select>
      {option && <div>
        <p>{option.description}</p>
        <p>{matches.length ? "Matching lines anywhere in this file (not necessarily the effective setting):" : "No matching local line found. An inherited or included value may still apply."}</p>
        {matches.length > 0 && <pre className="guided-matches">{matches.slice(0, 20).join("\n")}{matches.length > 20 ? "\nAdditional matches omitted." : ""}</pre>}
        <label htmlFor="guided-value">Value</label>{" "}
        {option.choices
          ? <select id="guided-value" value={value} onChange={(e) => setValue(e.target.value)}>{option.choices.map((choice) => <option key={choice}>{choice}</option>)}</select>
          : <input id="guided-value" type={option.type ?? "text"} min={option.min} max={option.max} step={option.step} value={value} onChange={(e) => setValue(e.target.value)} />}
        {" "}<button type="button" disabled={disabled || busy} onClick={apply}>Add or update setting</button>
      </div>}
      <p>Reference: {kind === "kitty" ? "https://sw.kovidgoyal.net/kitty/conf/" : kind === "konsole" ? "https://github.com/KDE/konsole/blob/master/src/profile/Profile.cpp" : "https://alacritty.org/config-alacritty.html"}</p>
    </>}
  </section>;
}
