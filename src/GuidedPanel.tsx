import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emptyConfig, profileForPath, type AppConfig } from "./appConfig";

export type Kind = "none" | "kitty" | "konsole" | "alacritty" | "gtk3" | "git" | "starship" | "dunst"
  | "helix" | "yazi" | "atuin" | "rustfmt" | "cargo" | "journald" | "logind" | "resolved" | "timesyncd" | "coredump"
  | "gtk4" | "foot" | "editorconfig" | "mako" | "mpv";
export type Option = { key: string; label: string; description: string; example: string; choices?: string[]; type?: "number" | "color"; min?: number; max?: number; step?: string };

export const catalogs: Record<Exclude<Kind, "none">, Option[]> = {
  kitty: [
    { key: "font_family", label: "Font family", description: "Font used for terminal text.", example: "monospace" },
    { key: "font_size", label: "Font size", description: "Font size in points (1–100).", example: "12", type: "number", min: 1, max: 100, step: "0.5" },
    { key: "foreground", label: "Text color", description: "Terminal foreground color.", example: "#dddddd", type: "color" },
    { key: "background", label: "Background color", description: "Terminal background color.", example: "#111111", type: "color" },
    { key: "background_opacity", label: "Background opacity", description: "Opacity from 0 to 1.", example: "1", type: "number", min: 0, max: 1, step: "0.05" },
    { key: "cursor_shape", label: "Cursor shape", description: "Default cursor shape; applications may override it.", example: "block", choices: ["block", "beam", "underline"] },
    { key: "scrollback_lines", label: "Scrollback lines", description: "Lines kept in memory; -1 means effectively unlimited.", example: "10000", type: "number", min: -1, max: 1000000, step: "1" },
    { key: "window_padding_width", label: "Window padding", description: "Blank space on all sides in points (0–100).", example: "0", type: "number", min: 0, max: 100, step: "0.5" },
    { key: "enable_audio_bell", label: "Audible bell", description: "Enable terminal bell sounds.", example: "no", choices: ["yes", "no"] },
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
    { key: "font.normal.family", label: "Font family", description: "Font used for normal terminal text.", example: "monospace" },
    { key: "font.size", label: "Font size", description: "Font size in points (1–100).", example: "12", type: "number", min: 1, max: 100, step: "0.5" },
    { key: "colors.primary.foreground", label: "Text color", description: "Terminal foreground color.", example: "#dddddd", type: "color" },
    { key: "colors.primary.background", label: "Background color", description: "Terminal background color.", example: "#111111", type: "color" },
    { key: "window.opacity", label: "Background opacity", description: "Opacity from 0 to 1.", example: "1", type: "number", min: 0, max: 1, step: "0.05" },
    { key: "window.dynamic_padding", label: "Dynamic padding", description: "Spread extra padding around the terminal.", example: "false", choices: ["true", "false"] },
    { key: "scrolling.history", label: "Scrollback lines", description: "Maximum scrollback lines (0–100,000).", example: "10000", type: "number", min: 0, max: 100000, step: "1" },
    { key: "cursor.style.shape", label: "Cursor shape", description: "Default cursor shape.", example: "Block", choices: ["Block", "Beam", "Underline"] },
    { key: "cursor.style.blinking", label: "Cursor blinking", description: "Default cursor blinking behavior.", example: "Off", choices: ["Never", "Off", "On", "Always"] },
    { key: "selection.save_to_clipboard", label: "Copy selection", description: "Copy selected text to the primary clipboard.", example: "false", choices: ["true", "false"] },
  ],
  gtk3: [
    { key: "gtk-theme-name", label: "Application theme", description: "Name of an installed GTK theme.", example: "Adwaita" },
    { key: "gtk-icon-theme-name", label: "Icon theme", description: "Name of an installed icon theme.", example: "Adwaita" },
    { key: "gtk-font-name", label: "Application font", description: "Font family and size for GTK applications.", example: "Sans 10" },
    { key: "gtk-cursor-theme-name", label: "Pointer theme", description: "Name of an installed cursor theme.", example: "Adwaita" },
    { key: "gtk-application-prefer-dark-theme", label: "Prefer dark theme", description: "Prefer a dark theme variant when available.", example: "true", choices: ["true", "false"] },
    { key: "gtk-enable-animations", label: "Animations", description: "Enable GTK animations.", example: "true", choices: ["true", "false"] },
  ],
  git: [
    { key: "user.name", label: "Commit author name", description: "Name recorded in new commits.", example: "Your Name" },
    { key: "user.email", label: "Commit author email", description: "Email recorded in new commits; it may be publicly visible.", example: "you@example.com" },
    { key: "core.editor", label: "Commit message editor", description: "Command Git runs to edit messages. Only enter a trusted command.", example: "nano" },
    { key: "init.defaultBranch", label: "Initial branch name", description: "Default branch for newly initialized repositories.", example: "main", choices: ["main", "master"] },
    { key: "pull.rebase", label: "Pull strategy", description: "Rebase, merge, or rebase preserving merges when pulling.", example: "false", choices: ["false", "true", "merges"] },
    { key: "core.autocrlf", label: "Line-ending conversion", description: "Control automatic line-ending conversion.", example: "input", choices: ["false", "input", "true"] },
    { key: "color.ui", label: "Colored output", description: "When Git should color its output.", example: "auto", choices: ["auto", "always", "never"] },
  ],
  starship: [
    { key: "add_newline", label: "Blank line before prompt", description: "Insert a blank line between prompts.", example: "true", choices: ["true", "false"] },
    { key: "follow_symlinks", label: "Follow directory symlinks", description: "Follow symlinks while checking directories.", example: "true", choices: ["true", "false"] },
    { key: "scan_timeout", label: "File scan timeout", description: "File scan timeout in milliseconds (0–60,000).", example: "30", type: "number", min: 0, max: 60000, step: "1" },
    { key: "command_timeout", label: "Command timeout", description: "Command timeout in milliseconds (0–60,000).", example: "500", type: "number", min: 0, max: 60000, step: "1" },
    { key: "directory.truncation_length", label: "Directory depth", description: "Number of parent directories shown (0–60,000).", example: "3", type: "number", min: 0, max: 60000, step: "1" },
    { key: "directory.truncate_to_repo", label: "Truncate at repository", description: "Limit the directory path to the Git repository root.", example: "true", choices: ["true", "false"] },
    { key: "git_status.disabled", label: "Disable Git status", description: "Hide the Git status module.", example: "false", choices: ["true", "false"] },
    { key: "package.disabled", label: "Disable package version", description: "Hide the package version module.", example: "false", choices: ["true", "false"] },
  ],
  dunst: [
    { key: "font", label: "Notification font", description: "Pango font family and size.", example: "Sans 10" },
    { key: "width", label: "Notification width", description: "Fixed width in pixels (0–10,000).", example: "300", type: "number", min: 0, max: 10000, step: "1" },
    { key: "height", label: "Notification height", description: "Fixed height in pixels (0–10,000); behavior varies by version.", example: "100", type: "number", min: 0, max: 10000, step: "1" },
    { key: "origin", label: "Screen position", description: "Where notifications appear on the screen.", example: "top-right", choices: ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right", "left-center", "center", "right-center"] },
    { key: "notification_limit", label: "Visible notification limit", description: "Maximum displayed at once; 0 means no limit.", example: "20", type: "number", min: 0, max: 10000, step: "1" },
    { key: "transparency", label: "Transparency", description: "Transparency from 0 to 100; X11 with a compositor only.", example: "0", type: "number", min: 0, max: 100, step: "1" },
    { key: "padding", label: "Vertical padding", description: "Vertical space around notification content in pixels.", example: "8", type: "number", min: 0, max: 10000, step: "1" },
    { key: "frame_width", label: "Frame width", description: "Border width in pixels; 0 disables it.", example: "3", type: "number", min: 0, max: 10000, step: "1" },
    { key: "word_wrap", label: "Wrap notification text", description: "Wrap long lines of notification text.", example: "true", choices: ["true", "false"] },
    { key: "progress_bar", label: "Progress bars", description: "Show progress bars for notifications with progress hints.", example: "true", choices: ["true", "false"] },
  ],
  helix: [
    { key: "editor.line-number", label: "Line numbers", description: "Use absolute or relative line numbers.", example: "absolute", choices: ["absolute", "relative"] },
    { key: "editor.mouse", label: "Mouse support", description: "Enable mouse input.", example: "true", choices: ["true", "false"] },
    { key: "editor.auto-format", label: "Format on save", description: "Automatically format files when saving.", example: "true", choices: ["true", "false"] },
  ],
  yazi: [
    { key: "mgr.show_hidden", label: "Show hidden files", description: "Display hidden files in the manager.", example: "false", choices: ["true", "false"] },
    { key: "mgr.show_symlink", label: "Show symlink targets", description: "Display the target of symbolic links.", example: "true", choices: ["true", "false"] },
  ],
  atuin: [
    { key: "auto_sync", label: "Automatic sync", description: "Sync shell history automatically when logged in.", example: "false", choices: ["true", "false"] },
    { key: "show_preview", label: "Command preview", description: "Show a preview of the selected history entry.", example: "true", choices: ["true", "false"] },
  ],
  rustfmt: [
    { key: "max_width", label: "Maximum line width", description: "Maximum formatting width (1–1000).", example: "100", type: "number", min: 1, max: 1000, step: "1" },
    { key: "tab_spaces", label: "Indent width", description: "Number of spaces per indentation level (1–1000).", example: "4", type: "number", min: 1, max: 1000, step: "1" },
    { key: "hard_tabs", label: "Use tabs", description: "Use tabs instead of spaces for indentation.", example: "false", choices: ["true", "false"] },
  ],
  cargo: [
    { key: "net.offline", label: "Offline mode", description: "Prevent Cargo from accessing the network.", example: "false", choices: ["true", "false"] },
    { key: "build.jobs", label: "Parallel build jobs", description: "Maximum number of parallel jobs (1–1000).", example: "4", type: "number", min: 1, max: 1000, step: "1" },
    { key: "term.color", label: "Output color", description: "When Cargo uses colored output.", example: "auto", choices: ["auto", "always", "never"] },
  ],
  journald: [
    { key: "Storage", label: "Journal storage", description: "Where system logs are stored; none drops stored logs.", example: "auto", choices: ["auto", "persistent", "volatile", "none"] },
    { key: "Compress", label: "Compress journal", description: "Compress large journal entries.", example: "yes", choices: ["yes", "no"] },
    { key: "ForwardToSyslog", label: "Forward to syslog", description: "Forward journal messages to syslog.", example: "no", choices: ["yes", "no"] },
  ],
  logind: [
    { key: "HandleLidSwitch", label: "Lid close action", description: "Action when the laptop lid is closed.", example: "suspend", choices: ["ignore", "suspend", "hibernate", "poweroff", "lock"] },
    { key: "IdleAction", label: "Idle action", description: "Action when the system is idle.", example: "ignore", choices: ["ignore", "suspend", "hibernate", "poweroff", "lock"] },
  ],
  resolved: [
    { key: "DNSSEC", label: "DNSSEC validation", description: "Configure DNSSEC validation.", example: "allow-downgrade", choices: ["yes", "no", "allow-downgrade"] },
    { key: "DNSStubListener", label: "Local DNS stub", description: "Configure the local DNS listener.", example: "yes", choices: ["yes", "no", "udp", "tcp"] },
  ],
  timesyncd: [
    { key: "RootDistanceMaxSec", label: "Maximum root distance", description: "Maximum acceptable NTP root distance in seconds (1–86400).", example: "5", type: "number", min: 1, max: 86400, step: "1" },
    { key: "NTP", label: "Time servers", description: "Space-separated hostnames or IP addresses of NTP servers.", example: "time.example.com" },
  ],
  coredump: [
    { key: "Storage", label: "Core dump storage", description: "Where core dumps are stored; none disables storage.", example: "external", choices: ["none", "external", "journal"] },
    { key: "Compress", label: "Compress core dumps", description: "Compress externally stored core dumps.", example: "yes", choices: ["yes", "no"] },
  ],
  gtk4: [
    { key: "gtk-font-name", label: "Application font", description: "Font family and size for GTK applications.", example: "Sans 10" },
    { key: "gtk-cursor-theme-name", label: "Pointer theme", description: "Name of an installed cursor theme.", example: "Adwaita" },
    { key: "gtk-enable-animations", label: "Animations", description: "Enable GTK animations.", example: "true", choices: ["true", "false"] },
  ],
  foot: [
    { key: "cursor.style", label: "Cursor shape", description: "Default cursor shape.", example: "block", choices: ["block", "beam", "underline"] },
    { key: "cursor.blink", label: "Cursor blinking", description: "Enable cursor blinking.", example: "no", choices: ["yes", "no"] },
    { key: "scrollback.lines", label: "Scrollback lines", description: "Number of scrollback lines (0–1,000,000).", example: "1000", type: "number", min: 0, max: 1000000, step: "1" },
  ],
  editorconfig: [
    { key: "indent_style", label: "Indentation style", description: "Indent with tabs or spaces in the [*] section.", example: "space", choices: ["space", "tab"] },
    { key: "indent_size", label: "Indentation width", description: "Indentation width in columns (1–16).", example: "4", type: "number", min: 1, max: 16, step: "1" },
    { key: "end_of_line", label: "Line endings", description: "Line endings for matching files.", example: "lf", choices: ["lf", "crlf", "cr"] },
    { key: "trim_trailing_whitespace", label: "Trim trailing whitespace", description: "Remove trailing whitespace on save.", example: "true", choices: ["true", "false"] },
    { key: "insert_final_newline", label: "Final newline", description: "Ensure a final newline when saving.", example: "true", choices: ["true", "false"] },
  ],
  mako: [
    { key: "default-timeout", label: "Notification timeout", description: "Default timeout in milliseconds; 0 disables it.", example: "5000", type: "number", min: 0, max: 100000, step: "1" },
    { key: "border-size", label: "Border size", description: "Notification border width in pixels.", example: "2", type: "number", min: 0, max: 100000, step: "1" },
    { key: "icons", label: "Notification icons", description: "Show notification icons.", example: "1", choices: ["1", "0"] },
  ],
  mpv: [
    { key: "fullscreen", label: "Start fullscreen", description: "Start playback in fullscreen mode.", example: "no", choices: ["yes", "no"] },
    { key: "keep-open", label: "Keep window open", description: "Keep the player open after playback ends.", example: "no", choices: ["yes", "no"] },
    { key: "volume", label: "Initial volume", description: "Initial volume from 0 to 100.", example: "100", type: "number", min: 0, max: 100, step: "1" },
    { key: "hwdec", label: "Hardware decoding", description: "Automatically select hardware decoding or disable it.", example: "auto", choices: ["auto", "no"] },
  ],
};

const references: Record<Exclude<Kind, "none">, string> = {
  kitty: "https://sw.kovidgoyal.net/kitty/conf/",
  konsole: "https://github.com/KDE/konsole/blob/master/src/profile/Profile.cpp",
  alacritty: "https://alacritty.org/config-alacritty.html",
  gtk3: "https://docs.gtk.org/gtk3/class.Settings.html",
  git: "https://git-scm.com/docs/git-config",
  starship: "https://starship.rs/config/",
  dunst: "https://dunst-project.org/documentation/",
  helix: "https://docs.helix-editor.com/editor.html",
  yazi: "https://yazi-rs.github.io/docs/configuration/yazi/",
  atuin: "https://docs.atuin.sh/main/configuration/config/",
  rustfmt: "https://rust-lang.github.io/rustfmt/",
  cargo: "https://doc.rust-lang.org/cargo/reference/config.html",
  journald: "https://www.freedesktop.org/software/systemd/man/latest/journald.conf.html",
  logind: "https://www.freedesktop.org/software/systemd/man/latest/logind.conf.html",
  resolved: "https://www.freedesktop.org/software/systemd/man/latest/resolved.conf.html",
  timesyncd: "https://www.freedesktop.org/software/systemd/man/latest/timesyncd.conf.html",
  coredump: "https://www.freedesktop.org/software/systemd/man/latest/coredump.conf.html",
  gtk4: "https://docs.gtk.org/gtk4/class.Settings.html",
  foot: "https://man.archlinux.org/man/foot.ini.5",
  editorconfig: "https://editorconfig.org/",
  mako: "https://man.archlinux.org/man/mako.5",
  mpv: "https://mpv.io/manual/stable/",
};

export const kindLabels: Record<Kind, string> = {
  none: "None / unsupported", kitty: "Kitty configuration", konsole: "Konsole profile",
  alacritty: "Alacritty TOML", gtk3: "GTK 3 settings", git: "Git configuration",
  starship: "Starship prompt", dunst: "Dunst notifications",
  helix: "Helix editor", yazi: "Yazi file manager", atuin: "Atuin shell history",
  rustfmt: "Rustfmt formatting", cargo: "Cargo configuration",
  journald: "Systemd journal", logind: "Systemd login", resolved: "Systemd DNS resolver",
  timesyncd: "Systemd time synchronization", coredump: "Systemd core dumps",
  gtk4: "GTK 4 settings", foot: "Foot terminal", editorconfig: "EditorConfig",
  mako: "Mako notifications", mpv: "MPV media player",
};

export function detectedKind(path: string): Kind {
  if (path.endsWith("/kitty/kitty.conf")) return "kitty";
  if (path.includes("/konsole/") && path.endsWith(".profile")) return "konsole";
  if (path.endsWith("/alacritty.toml") || path.endsWith("/.alacritty.toml")) return "alacritty";
  if (path.endsWith("/gtk-3.0/settings.ini")) return "gtk3";
  if (path.endsWith("/.gitconfig") || path.endsWith("/gitconfig") || path.endsWith("/git/config") || path.endsWith("/.git/config")) return "git";
  if (path.endsWith("/starship.toml")) return "starship";
  if (path.endsWith("/dunst/dunstrc")) return "dunst";
  if (path.endsWith("/helix/config.toml") || path.endsWith("/.helix/config.toml")) return "helix";
  if (path.endsWith("/yazi/yazi.toml")) return "yazi";
  if (path.endsWith("/atuin/config.toml") || path.endsWith("/.atuin/config.toml")) return "atuin";
  if (path.endsWith("/rustfmt.toml") || path.endsWith("/.rustfmt.toml")) return "rustfmt";
  if (path.endsWith("/.cargo/config.toml") || path.endsWith("/.cargo/config")) return "cargo";
  if (path.endsWith("/journald.conf")) return "journald";
  if (path.endsWith("/logind.conf")) return "logind";
  if (path.endsWith("/resolved.conf")) return "resolved";
  if (path.endsWith("/timesyncd.conf")) return "timesyncd";
  if (path.endsWith("/coredump.conf")) return "coredump";
  if (path.endsWith("/gtk-4.0/settings.ini")) return "gtk4";
  if (path.endsWith("/foot/foot.ini")) return "foot";
  if (path.endsWith("/.editorconfig")) return "editorconfig";
  if (path.endsWith("/mako/config")) return "mako";
  if (path.endsWith("/mpv/mpv.conf")) return "mpv";
  return "none";
}

export default function GuidedPanel({ path, content, disabled, onChange, onError, onBusyChange, config = emptyConfig() }: {
  path: string; content: string; disabled: boolean; onChange: (content: string) => void; onError: (error: string) => void; onBusyChange: (busy: boolean) => void; config?: AppConfig;
}) {
  const profile = profileForPath(config, path);
  const [kind, setKind] = useState<string>(profile ? (profile.settings.some((setting) => setting.guided) ? `custom:${profile.id}` : "none") : detectedKind(path));
  const [search, setSearch] = useState("");
  const [kindSearch, setKindSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const customProfile = config.profiles.find((entry) => `custom:${entry.id}` === kind);
  const builtinKind = kind in catalogs ? kind as Exclude<Kind, "none"> : null;
  const allOptions: Option[] = customProfile
    ? customProfile.settings.filter((item) => item.guided).map((item) => ({ ...item, choices: item.choices.length ? item.choices : undefined }))
    : builtinKind ? catalogs[builtinKind].map((item) => {
      const override = config.settingHelp.find((entry) => entry.kind === builtinKind && entry.key === item.key);
      return override ? { ...item, label: override.label, description: override.description } : item;
    }) : [];
  const items = allOptions.filter((option) =>
    `${option.label} ${option.key} ${option.description}`.toLowerCase().includes(search.toLowerCase()));
  const option = allOptions.find((item) => item.key === selected);
  const labels: Record<string, string> = { ...kindLabels };
  for (const entry of config.profiles.filter((item) => item.settings.some((setting) => setting.guided))) labels[`custom:${entry.id}`] = entry.name;
  const filteredKinds = Object.keys(labels).filter((entry) =>
    `${entry} ${labels[entry]}`.toLowerCase().includes(kindSearch.toLowerCase()));
  const keyName = customProfile ? option?.key ?? "" : option?.key.split(".").pop() ?? "";
  const matches = option ? content.split(/\r?\n/).flatMap((line, index) => {
    const text = line.trim();
    if (text.startsWith("#") || text.startsWith(";")) return [];
    const tail = (kind === "git" ? text.toLowerCase().startsWith(keyName.toLowerCase()) : text.startsWith(keyName)) ? text.slice(keyName.length) : "";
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
      {kind === "gtk3" && <p>Desktop settings managers and applications can override these settings. GTK 4 settings are not covered.</p>}
      {kind === "git" && <p>Git reads multiple configuration files and includes; another value can override this one. Editor commands are executed by Git when needed.</p>}
      {kind === "dunst" && <p>Notification rules and drop-in files can override these settings. Some options depend on Dunst version and display system.</p>}
      {["journald", "logind", "resolved", "timesyncd", "coredump"].includes(kind) && <p>System services and drop-in files may override these settings. Changes can affect the whole system and may require a service restart.</p>}
      {kind === "gtk4" && <p>Desktop settings managers and applications can override these settings.</p>}
      {kind === "editorconfig" && <p>These options edit the [*] section only. Other matching sections and nearer files may override it.</p>}
      {kind === "mako" && <p>These options edit global settings only; matching rules can override them.</p>}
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
      {builtinKind && <p className="guided-reference">Reference: {references[builtinKind]}</p>}
    </>}
  </section>;
}
