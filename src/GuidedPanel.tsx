import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emptyConfig, formatForPath, profileForPath, type AppConfig } from "./appConfig";
import { jsonSettingLines } from "./jsonSettingLine";

export type Option = { key: string; label: string; description: string; example: string; choices?: string[]; type?: string; min?: number; max?: number; step?: string };

export function detectedKind(path: string, config: AppConfig = emptyConfig()): string {
  return formatForPath(config, path)?.id ?? "none";
}

export default function GuidedPanel({ path, content, disabled, onChange, onError, onBusyChange, config = emptyConfig() }: {
  path: string; content: string; disabled: boolean; onChange: (content: string) => void; onError: (error: string) => void; onBusyChange: (busy: boolean) => void; config?: AppConfig;
}) {
  const profile = profileForPath(config, path);
  const [kind, setKind] = useState<string>(profile ? (profile.settings.some((setting) => setting.guided) ? `custom:${profile.id}` : "none") : detectedKind(path, config));
  const [search, setSearch] = useState("");
  const [kindSearch, setKindSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const customProfile = config.profiles.find((entry) => `custom:${entry.id}` === kind);
  const builtin = config.formats.find((entry) => entry.id === kind);
  const allOptions: Option[] = customProfile
    ? customProfile.settings.filter((item) => item.guided).map((item) => ({ ...item, choices: item.choices.length ? item.choices : undefined }))
    : builtin?.options ?? [];
  const items = allOptions.filter((option) =>
    `${option.label} ${option.key} ${option.description}`.toLowerCase().includes(search.toLowerCase()));
  const option = allOptions.find((item) => item.key === selected);
  const labels: Record<string, string> = { none: "None / unsupported" };
  for (const entry of config.formats) labels[entry.id] = entry.label;
  for (const entry of config.profiles.filter((item) => item.settings.some((setting) => setting.guided))) labels[`custom:${entry.id}`] = entry.name;
  const filteredKinds = Object.keys(labels).filter((entry) =>
    `${entry} ${labels[entry]}`.toLowerCase().includes(kindSearch.toLowerCase()));
  const keyName = customProfile ? option?.key ?? "" : option?.key.split(".").pop() ?? "";
  const jsonLines = builtin?.syntax === "json" ? jsonSettingLines(content) : null;
  const matches = option ? content.split(/\r?\n/).flatMap((line, index) => {
    if (jsonLines) return jsonLines.get(index)?.fullKey === option.key ? [`${index + 1}: ${line}`] : [];
    const text = line.trim();
    if (text.startsWith("#") || text.startsWith(";")) return [];
    const tail = (builtin?.syntax === "git" ? text.toLowerCase().startsWith(keyName.toLowerCase()) : text.startsWith(keyName)) ? text.slice(keyName.length) : "";
    const found = builtin?.syntax === "kitty" ? /^\s/.test(tail) : /^\s*=/.test(tail);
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
    <h3 id="guided-title">Configuration options</h3>
    <div className="guided-type-fields">
      <div className="field">
        <label htmlFor="kind-search">Search configuration types</label>
        <input id="kind-search" placeholder="Search types" value={kindSearch} disabled={disabled || busy} onChange={(e) => setKindSearch(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="guided-kind">Configuration type</label>
        <select id="guided-kind" value={kind} disabled={disabled || busy} onChange={(e) => { setKind(e.target.value); setSelected(""); }}>
          {!filteredKinds.includes(kind) && <option value={kind}>{labels[kind] ?? kind} (current)</option>}
          {filteredKinds.map((entry) => <option key={entry} value={entry}>{labels[entry]}</option>)}
        </select>
      </div>
    </div>
    {filteredKinds.length === 0 && <p>No configuration types match your search.</p>}
    {kind === "none" && <p>No options are available for this file yet. You can edit the file contents below.</p>}
    {kind !== "none" && <>
      <p>Choose the correct type. Versions may differ; inherited settings can override these values, and the effective value is not calculated. Ambiguous or duplicate settings may require direct editing.</p>
      {builtin?.warning && <p>{builtin.warning}</p>}
      <div className="field guided-search">
        <label htmlFor="option-search">Search settings</label>
        <input id="option-search" placeholder="Search by name or setting" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="guided-options" aria-label="Available settings">
        {items.map((item) => <button type="button" key={item.key} disabled={disabled || busy}
          aria-pressed={selected === item.key}
          onClick={() => { setSelected(item.key); setValue(item.example); }}>
          {item.label} <small>({item.key})</small>
        </button>)}
      </div>
      {items.length === 0 && <p>No settings match your search.</p>}
      {option && <div className="guided-detail">
        <h4>{option.label}</h4>
        <p>{option.description}</p>
        <p>{matches.length ? "Matching lines anywhere in this file (not necessarily the effective setting):" : "No matching local line found. An inherited or included value may still apply."}</p>
        {matches.length > 0 && <pre className="guided-matches">{matches.slice(0, 20).join("\n")}{matches.length > 20 ? "\nAdditional matches omitted." : ""}</pre>}
        <p>The value below is an example, not necessarily the current or default value.</p>
        <div className="guided-value-row">
          <div className="field">
            <label htmlFor="guided-value">Value</label>
            {option.choices
              ? <select id="guided-value" disabled={disabled || busy} value={value} onChange={(e) => setValue(e.target.value)}>{option.choices.map((choice) => <option key={choice}>{choice}</option>)}</select>
              : <input id="guided-value" disabled={disabled || busy} type={option.type ?? "text"} min={option.min} max={option.max} step={option.step} value={value} onChange={(e) => setValue(e.target.value)} />}
          </div>
          <button type="button" disabled={disabled || busy} onClick={apply}>Add or update setting</button>
        </div>
      </div>}
      {builtin?.reference && <p className="guided-reference">Reference: {builtin.reference}</p>}
    </>}
  </section>;
}
