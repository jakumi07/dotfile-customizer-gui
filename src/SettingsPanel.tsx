import { useState } from "react";
import { emptyConfig, type AppConfig, type CustomSetting, type Format, type FormatOption, type Profile } from "./appConfig";

type Props = {
  path: string;
  config: AppConfig;
  dirty: boolean;
  busy: boolean;
  onChange: (config: AppConfig) => void;
  onSave: () => void;
  onDiscard: () => void;
};
const defaults = emptyConfig();

function Field({ label, value, onChange, type = "text" }: { label: string; value: string; onChange: (value: string) => void; type?: "text" | "number" }) {
  return <label className="settings-field">{label}<input type={type} step={type === "number" ? "any" : undefined} value={value} onChange={(event) => onChange(event.target.value)} /></label>;
}

export default function SettingsPanel({ path, config, dirty, busy, onChange, onSave, onDiscard }: Props) {
  const [selected, setSelected] = useState(0);
  const [fileIndex, setFileIndex] = useState(0);
  const [formatIndex, setFormatIndex] = useState(0);
  const [optionIndex, setOptionIndex] = useState(0);
  const [extensionIndex, setExtensionIndex] = useState(0);
  const profile = config.profiles[selected];
  const changeProfile = (updated: Profile) => onChange({ ...config, profiles: config.profiles.map((item, index) => index === selected ? updated : item) });
  const changeSetting = (index: number, updated: CustomSetting) => changeProfile({ ...profile, settings: profile.settings.map((item, i) => i === index ? updated : item) });
  const file = config.fileHelp[fileIndex];
  const format = config.formats[formatIndex];
  const setting = format?.options[optionIndex];
  const extension = config.extensionHelp[extensionIndex];
  const changeFile = (updated: typeof file) => onChange({ ...config, fileHelp: config.fileHelp.map((item, index) => index === fileIndex ? updated : item) });
  const changeFormat = (updated: Format) => onChange({ ...config, formats: config.formats.map((item, index) => index === formatIndex ? updated : item) });
  const changeBuiltinSetting = (updated: FormatOption) => changeFormat({ ...format, options: format.options.map((item, index) => index === optionIndex ? updated : item) });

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
    <h3>File descriptions</h3>
    <p>Rules are checked in order; the first matching JavaScript regular expression wins.</p>
    <label className="settings-field">File rule
      <select value={file ? fileIndex : ""} onChange={(event) => setFileIndex(Number(event.target.value))}>
        {!file && <option value="">None</option>}
        {config.fileHelp.map((entry, index) => <option value={index} key={index}>{entry.app}: {entry.pattern}</option>)}
      </select>
    </label>
    <div className="settings-actions">
      <button type="button" onClick={() => { setFileIndex(config.fileHelp.length); onChange({ ...config, fileHelp: [...config.fileHelp, { pattern: "", app: "", about: "", what: "", impact: "" }] }); }}>Add file rule</button>
      {file && <button type="button" onClick={() => { onChange({ ...config, fileHelp: config.fileHelp.filter((_, index) => index !== fileIndex) }); setFileIndex(Math.max(0, fileIndex - 1)); }}>Remove file rule</button>}
    </div>
    {file && <div className="settings-group">
      <Field label="File rule pattern" value={file.pattern} onChange={(pattern) => changeFile({ ...file, pattern })} />
      <Field label="Application name" value={file.app} onChange={(app) => changeFile({ ...file, app })} />
      <Field label="About the application" value={file.about} onChange={(about) => changeFile({ ...file, about })} />
      <Field label="File description" value={file.what} onChange={(what) => changeFile({ ...file, what })} />
      <Field label="Effect of changes" value={file.impact} onChange={(impact) => changeFile({ ...file, impact })} />
      {defaults.fileHelp.some((entry) => entry.pattern === file.pattern) && <button type="button" onClick={() => changeFile({ ...defaults.fileHelp.find((entry) => entry.pattern === file.pattern)! })}>Reset file description</button>}
    </div>}
    <h3>Configuration format definitions</h3>
    <p>Provided formats are stored in the app configuration. Editing validation or syntax changes how guided edits are staged; review values and changes carefully.</p>
    <label className="settings-field">Configuration definition
      <select value={format ? formatIndex : ""} onChange={(event) => { setFormatIndex(Number(event.target.value)); setOptionIndex(0); }}>
        {!format && <option value="">None</option>}
        {config.formats.map((item, index) => <option value={index} key={index}>{item.label || `New format ${index + 1}`}</option>)}
      </select>
    </label>
    <div className="settings-actions">
      <button type="button" onClick={() => { setFormatIndex(config.formats.length); setOptionIndex(0); onChange({ ...config, formats: [...config.formats, { id: "", label: "", reference: "", scanLabel: "", syntax: "kitty", matches: [], options: [] }] }); }}>Add format definition</button>
      {format && <button type="button" onClick={() => { onChange({ ...config, formats: config.formats.filter((_, index) => index !== formatIndex) }); setFormatIndex(Math.max(0, formatIndex - 1)); setOptionIndex(0); }}>Remove format definition</button>}
    </div>
    {format && <div className="settings-group">
      <Field label="Format ID" value={format.id} onChange={(id) => changeFormat({ ...format, id })} />
      <Field label="Format label" value={format.label} onChange={(label) => changeFormat({ ...format, label })} />
      <Field label="Scanner label" value={format.scanLabel} onChange={(scanLabel) => changeFormat({ ...format, scanLabel })} />
      <Field label="Reference" value={format.reference} onChange={(reference) => changeFormat({ ...format, reference })} />
      <Field label="Format warning" value={format.warning ?? ""} onChange={(warning) => changeFormat({ ...format, warning })} />
      <label className="settings-field">Syntax template
        <select value={format.syntax} onChange={(event) => changeFormat({ ...format, syntax: event.target.value })}>
          <option value="kitty">Whitespace-separated (Kitty rules)</option>
          <option value="section">Section key=value</option>
          <option value="section-comment">Section key=value with # comments</option>
          <option value="section-systemd">Section key=value with systemd safeguards</option>
          <option value="git">Git sections</option>
          <option value="toml">TOML</option>
          <option value="mako">Flat key=value (Mako rules)</option>
          <option value="mpv">Flat key=value (MPV rules)</option>
        </select>
      </label>
      <h4>Detection rules</h4>
      {format.matches.map((rule, index) => <fieldset className="settings-group" key={index}>
        <legend>Detection rule {index + 1}</legend>
        <Field label="Detection path suffix" value={rule.suffix} onChange={(suffix) => changeFormat({ ...format, matches: format.matches.map((item, i) => i === index ? { ...item, suffix } : item) })} />
        <Field label="Required path component (optional)" value={rule.component ?? ""} onChange={(component) => changeFormat({ ...format, matches: format.matches.map((item, i) => i === index ? { ...item, component: component || undefined } : item) })} />
        <button type="button" onClick={() => changeFormat({ ...format, matches: format.matches.filter((_, i) => i !== index) })}>Remove detection rule</button>
      </fieldset>)}
      <button type="button" onClick={() => changeFormat({ ...format, matches: [...format.matches, { suffix: "" }] })}>Add detection rule</button>
      <h4>Guided settings</h4>
      <label className="settings-field">Configured setting
        <select value={setting ? optionIndex : ""} onChange={(event) => setOptionIndex(Number(event.target.value))}>
          {!setting && <option value="">None</option>}
          {format.options.map((item, index) => <option value={index} key={index}>{item.label || `New setting ${index + 1}`} ({item.key})</option>)}
        </select>
      </label>
      <div className="settings-actions">
        <button type="button" onClick={() => { setOptionIndex(format.options.length); changeFormat({ ...format, options: [...format.options, { key: "", label: "", description: "", example: "", valueType: "string" }] }); }}>Add guided setting</button>
        {setting && <button type="button" onClick={() => { changeFormat({ ...format, options: format.options.filter((_, index) => index !== optionIndex) }); setOptionIndex(Math.max(0, optionIndex - 1)); }}>Remove guided setting</button>}
      </div>
      {setting && <div className="settings-group">
        <Field label="Guided setting key" value={setting.key} onChange={(key) => changeBuiltinSetting({ ...setting, key })} />
        <Field label="Setting display label" value={setting.label} onChange={(label) => changeBuiltinSetting({ ...setting, label })} />
        <Field label="Setting description" value={setting.description} onChange={(description) => changeBuiltinSetting({ ...setting, description })} />
        <Field label="Guided example" value={setting.example} onChange={(example) => changeBuiltinSetting({ ...setting, example })} />
        <Field label="Guided choices (comma-separated)" value={(setting.choices ?? []).join(",")} onChange={(choices) => changeBuiltinSetting({ ...setting, choices: choices ? choices.split(",") : undefined })} />
        <label className="settings-field">Guided value type
          <select value={setting.valueType} onChange={(event) => {
            const valueType = event.target.value;
            const numeric = valueType === "integer" || valueType === "number";
            changeBuiltinSetting({ ...setting, valueType, type: valueType === "color" ? "color" : numeric ? "number" : undefined, step: valueType === "integer" ? "1" : valueType === "number" ? "any" : undefined, min: numeric ? setting.min : undefined, max: numeric ? setting.max : undefined });
          }}>
            <option value="string">Text</option><option value="integer">Integer</option><option value="number">Number</option><option value="boolean">Boolean</option><option value="color">Color</option>
          </select>
        </label>
        {(setting.valueType === "integer" || setting.valueType === "number") && <>
          <Field label="Minimum (optional)" type="number" value={setting.min?.toString() ?? ""} onChange={(min) => changeBuiltinSetting({ ...setting, min: min === "" ? undefined : Number(min) })} />
          <Field label="Maximum (optional)" type="number" value={setting.max?.toString() ?? ""} onChange={(max) => changeBuiltinSetting({ ...setting, max: max === "" ? undefined : Number(max) })} />
        </>}
        <Field label="Target section (optional)" value={setting.section ?? ""} onChange={(section) => changeBuiltinSetting({ ...setting, section: section || undefined })} />
        <Field label="Target field (optional)" value={setting.field ?? ""} onChange={(field) => changeBuiltinSetting({ ...setting, field: field || undefined })} />
        <label className="settings-field">Allowed characters
          <select value={setting.allowedChars ?? ""} onChange={(event) => changeBuiltinSetting({ ...setting, allowedChars: event.target.value || undefined })}>
            <option value="">Any single-line value</option><option value="name">Name</option><option value="gtk-name">GTK name</option><option value="font">Font</option><option value="host">Host list</option>
          </select>
        </label>
        {defaults.formats.find((entry) => entry.id === format.id)?.options.some((entry) => entry.key === setting.key) && <button type="button" onClick={() => changeBuiltinSetting({ ...defaults.formats.find((entry) => entry.id === format.id)!.options.find((entry) => entry.key === setting.key)! })}>Reset guided setting</button>}
      </div>}
      {defaults.formats.some((entry) => entry.id === format.id) && <button type="button" onClick={() => { changeFormat(structuredClone(defaults.formats.find((entry) => entry.id === format.id)!)); setOptionIndex(0); }}>Reset format definition</button>}
    </div>}
    <h3>General format descriptions</h3>
    <label className="settings-field">File extension
      <select value={extension ? extensionIndex : ""} onChange={(event) => setExtensionIndex(Number(event.target.value))}>
        {!extension && <option value="">None</option>}
        {config.extensionHelp.map((item, index) => <option value={index} key={index}>{item.extension}</option>)}
      </select>
    </label>
    {extension && <div className="settings-group">
      <Field label="Format description" value={extension.description} onChange={(description) => onChange({ ...config, extensionHelp: config.extensionHelp.map((item, index) => index === extensionIndex ? { ...item, description } : item) })} />
      {defaults.extensionHelp.some((item) => item.extension === extension.extension) && <button type="button" onClick={() => onChange({ ...config, extensionHelp: config.extensionHelp.map((item, index) => index === extensionIndex ? { ...defaults.extensionHelp.find((entry) => entry.extension === extension.extension)! } : item) })}>Reset format description</button>}
    </div>}
    <div className="settings-actions">
      <button type="button" disabled={!dirty || busy} onClick={onSave}>Save app settings</button>
      <button type="button" disabled={!dirty || busy} onClick={onDiscard}>Discard app settings changes</button>
      {dirty && <span>Unsaved app settings</span>}
    </div>
    </fieldset>
  </section>;
}
