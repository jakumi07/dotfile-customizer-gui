import { useState } from "react";
import { extensionHelp, fileRules } from "./fileCatalog";
import { catalogs, kindLabels, type Kind } from "./GuidedPanel";
import type { AppConfig, CustomSetting, Profile } from "./appConfig";

type Props = {
  path: string;
  config: AppConfig;
  dirty: boolean;
  busy: boolean;
  onChange: (config: AppConfig) => void;
  onSave: () => void;
  onDiscard: () => void;
};

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="settings-field">{label}<input value={value} onChange={(event) => onChange(event.target.value)} /></label>;
}

export default function SettingsPanel({ path, config, dirty, busy, onChange, onSave, onDiscard }: Props) {
  const [selected, setSelected] = useState(0);
  const [fileIndex, setFileIndex] = useState(0);
  const [kind, setKind] = useState<Exclude<Kind, "none">>("kitty");
  const [key, setKey] = useState(catalogs.kitty[0].key);
  const [extension, setExtension] = useState(Object.keys(extensionHelp)[0]);
  const profile = config.profiles[selected];
  const changeProfile = (updated: Profile) => onChange({ ...config, profiles: config.profiles.map((item, index) => index === selected ? updated : item) });
  const changeSetting = (index: number, updated: CustomSetting) => changeProfile({ ...profile, settings: profile.settings.map((item, i) => i === index ? updated : item) });
  const [pattern, defaultFile] = fileRules[fileIndex];
  const file = config.fileHelp.find((entry) => entry.pattern === pattern.source) ?? { pattern: pattern.source, ...defaultFile };
  const changeFile = (updated: typeof file) => onChange({ ...config, fileHelp: [...config.fileHelp.filter((item) => item.pattern !== pattern.source), updated] });
  const defaultSetting = catalogs[kind].find((item) => item.key === key) ?? catalogs[kind][0];
  const setting = config.settingHelp.find((item) => item.kind === kind && item.key === defaultSetting.key)
    ?? { kind, key: defaultSetting.key, label: defaultSetting.label, description: defaultSetting.description };
  const changeBuiltinSetting = (updated: typeof setting) => onChange({ ...config, settingHelp: [...config.settingHelp.filter((item) => item.kind !== kind || item.key !== defaultSetting.key), updated] });

  return <section className="settings-panel" aria-labelledby="settings-title">
    <h2 id="settings-title">DotTinker settings</h2>
    <fieldset disabled={busy} className="settings-content">
    <p>Customizations are saved in <code>{path}</code>. Saves apply immediately. Scan again to refresh results.</p>
    <h3>Custom configuration types</h3>
    <p>Match a path suffix, such as <code>/myapp/settings.conf</code> or <code>.myformat</code>. Longer matching suffixes take precedence. Leave it empty for a manually selected guided type. Existing scanner exclusions still apply.</p>
    <div className="settings-actions">
      <label>Custom profile{" "}
        <select aria-label="Custom configuration type" value={profile ? selected : ""} onChange={(event) => setSelected(Number(event.target.value))}>
          {!profile && <option value="">None</option>}
          {config.profiles.map((item, index) => <option value={index} key={index}>{item.name || `New type ${index + 1}`}</option>)}
        </select>
      </label>
      <button type="button" onClick={() => {
        setSelected(config.profiles.length);
        onChange({ ...config, profiles: [...config.profiles, { id: "", name: "", pathSuffix: "", about: "", what: "", impact: "", template: "none", settings: [] }] });
      }}>Add configuration type</button>
      {profile && <button type="button" onClick={() => {
        onChange({ ...config, profiles: config.profiles.filter((_, index) => index !== selected) });
        setSelected(Math.max(0, selected - 1));
      }}>Remove configuration type</button>}
    </div>
    {profile && <div className="settings-group">
      <Field label="Type ID (lowercase letters, digits, hyphens)" value={profile.id} onChange={(id) => changeProfile({ ...profile, id })} />
      <Field label="Type name" value={profile.name} onChange={(name) => changeProfile({ ...profile, name })} />
      <Field label="Path suffix (optional for guided types)" value={profile.pathSuffix} onChange={(pathSuffix) => changeProfile({ ...profile, pathSuffix })} />
      <Field label="About the application (optional)" value={profile.about} onChange={(about) => changeProfile({ ...profile, about })} />
      <Field label="File description (optional)" value={profile.what} onChange={(what) => changeProfile({ ...profile, what })} />
      <Field label="Effect of changes (optional)" value={profile.impact} onChange={(impact) => changeProfile({ ...profile, impact })} />
      <label className="settings-field">Guided editing template
        <select value={profile.template} onChange={(event) => changeProfile({ ...profile, template: event.target.value as Profile["template"] })}>
          <option value="none">None (tooltips and text editing only)</option>
          <option value="flat-equals">Simple flat key=value</option>
        </select>
      </label>
      <p>The flat template accepts simple single-line keys and values only; sections, includes and complex syntax require direct editing. It does not validate application semantics.</p>
      <h4>Setting descriptions and guided options</h4>
      {profile.settings.map((item, index) => <fieldset key={index} className="settings-group">
        <legend>Setting {index + 1}</legend>
        <Field label="Setting key" value={item.key} onChange={(key) => changeSetting(index, { ...item, key })} />
        <Field label="Setting label" value={item.label} onChange={(label) => changeSetting(index, { ...item, label })} />
        <Field label="Setting tooltip" value={item.description} onChange={(description) => changeSetting(index, { ...item, description })} />
        <Field label="Example value" value={item.example} onChange={(example) => changeSetting(index, { ...item, example })} />
        <Field label="Choices (comma-separated, no surrounding spaces, optional)" value={item.choices.join(",")} onChange={(choices) => changeSetting(index, { ...item, choices: choices ? choices.split(",") : [] })} />
        <label><input type="checkbox" checked={item.guided} onChange={(event) => changeSetting(index, { ...item, guided: event.target.checked })} /> Enable guided editing for this setting</label>
        <button type="button" onClick={() => changeProfile({ ...profile, settings: profile.settings.filter((_, i) => i !== index) })}>Remove setting</button>
      </fieldset>)}
      <button type="button" onClick={() => changeProfile({ ...profile, settings: [...profile.settings, { key: "", label: "", description: "", example: "", choices: [], guided: false }] })}>Add setting</button>
    </div>}
    <h3>Built-in file descriptions</h3>
    <label className="settings-field">Built-in file rule
      <select value={fileIndex} onChange={(event) => setFileIndex(Number(event.target.value))}>
        {fileRules.map(([rule, entry], index) => <option value={index} key={rule.source}>{entry.app}: {rule.source}</option>)}
      </select>
    </label>
    <div className="settings-group">
      <Field label="Application name" value={file.app} onChange={(app) => changeFile({ ...file, app })} />
      <Field label="About the application" value={file.about} onChange={(about) => changeFile({ ...file, about })} />
      <Field label="File description" value={file.what} onChange={(what) => changeFile({ ...file, what })} />
      <Field label="Effect of changes" value={file.impact} onChange={(impact) => changeFile({ ...file, impact })} />
      <button type="button" onClick={() => onChange({ ...config, fileHelp: config.fileHelp.filter((item) => item.pattern !== pattern.source) })}>Reset file description</button>
    </div>
    <h3>Built-in setting descriptions</h3>
    <p>Descriptions and labels can be changed; built-in editing rules and validation remain unchanged.</p>
    <label className="settings-field">Built-in configuration type
      <select value={kind} onChange={(event) => {
        const next = event.target.value as Exclude<Kind, "none">;
        setKind(next);
        setKey(catalogs[next][0].key);
      }}>{(Object.keys(catalogs) as Exclude<Kind, "none">[]).map((item) => <option value={item} key={item}>{kindLabels[item]}</option>)}</select>
    </label>
    <label className="settings-field">Built-in setting
      <select value={defaultSetting.key} onChange={(event) => setKey(event.target.value)}>{catalogs[kind].map((item) => <option value={item.key} key={item.key}>{item.label} ({item.key})</option>)}</select>
    </label>
    <div className="settings-group">
      <Field label="Setting display label" value={setting.label} onChange={(label) => changeBuiltinSetting({ ...setting, label })} />
      <Field label="Setting description" value={setting.description} onChange={(description) => changeBuiltinSetting({ ...setting, description })} />
      <button type="button" onClick={() => onChange({ ...config, settingHelp: config.settingHelp.filter((item) => item.kind !== kind || item.key !== defaultSetting.key) })}>Reset setting description</button>
    </div>
    <h3>General format descriptions</h3>
    <label className="settings-field">File extension
      <select value={extension} onChange={(event) => setExtension(event.target.value)}>{Object.keys(extensionHelp).map((item) => <option value={item} key={item}>{item}</option>)}</select>
    </label>
    <div className="settings-group">
      <Field label="Format description" value={config.extensionHelp.find((item) => item.extension === extension)?.description ?? extensionHelp[extension]}
        onChange={(description) => onChange({ ...config, extensionHelp: [...config.extensionHelp.filter((item) => item.extension !== extension), { extension, description }] })} />
      <button type="button" onClick={() => onChange({ ...config, extensionHelp: config.extensionHelp.filter((item) => item.extension !== extension) })}>Reset format description</button>
    </div>
    <div className="settings-actions">
      <button type="button" disabled={!dirty || busy} onClick={onSave}>Save app settings</button>
      <button type="button" disabled={!dirty || busy} onClick={onDiscard}>Discard app settings changes</button>
      {dirty && <span>Unsaved app settings</span>}
    </div>
    </fieldset>
  </section>;
}
