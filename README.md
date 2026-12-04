# DotTinker

DotTinker is a Linux desktop app for finding, reviewing, and editing configuration files ("dotfiles"). It combines a text editor with guided options for selected applications.

It is early software: review changes before saving and keep a separate backup of important files. DotTinker never asks for elevated permissions or runs configuration files.

## Features

- **Configuration options:** Search configuration types and browse settings for editors, development tools, desktop appearance, media, notifications, terminal applications and system services. Values are checked before staging. Application versions and effective values are not automatically detected.
- **Write your own configuration:** Edit the file directly below the options, including files without guided support. Open UTF-8 files up to 2 MiB, including INI, TOML, JSON, JSONC, YAML and shell files. JSON and TOML syntax checks are enabled by default and can be explicitly disabled; other raw text is not syntax-validated. Files with mixed line endings are read-only to prevent accidental normalization.
- **Review and recovery:** Preview changed lines, detect common external changes, and create private backups by default before saving. Backups can be disabled, staged for restoration, or removed during the editing session.
- **Hover Help:**
  - Hovering a setting line in the editor shows what it does and what changing it does, from the app configuration or the local man page (offline, via `man`). Unknown settings show their key, value and "No description available". Hovering a file in the scan results shows which app it belongs to, what the file is, and what changing it affects.
- **App settings:** Customize built-in file, format and setting descriptions, or add your own configuration types and guided options.
- **Linux Configuration Discovery:**
  - Scans common user and system configuration locations on demand and groups likely files by inferred application name.
  - Shows progress, supports cancellation, and reports skipped locations and incomplete scans.
  - Opens a selected result in the editor without requiring the path to be remembered.
- **Permission & Safety Guardrails:** No privilege escalation or execution of configuration files. Saves require the existing user's permissions and may be refused if safe replacement cannot be established.

## Download and install

The initial release targets **64-bit x86 Linux**. Download a package and its checksum from the [GitHub releases page](https://github.com/jakumi07/dottinker/releases). Releases are marked as pre-releases while the app is being tested. Check the release notes for available formats, tested distributions, and known limitations; not every package format is available for every release.

In a terminal, change to your downloads directory and verify the downloaded file using the checksum in the release:

```bash
sha256sum --ignore-missing -c SHA256SUMS
```

The file you intend to use must appear in the output and report `OK`. A checksum verifies the download against the release's checksum file; it does not independently establish who published it.

### Debian or Ubuntu (.deb)

If a `.deb` is available, install the downloaded package with the package manager, substituting the actual file name:

```bash
sudo apt install ./DotTinker_VERSION_amd64.deb
```

Open **DotTinker** from the applications menu. To uninstall, use `sudo apt remove dot-tinker`.

### Fedora or compatible distributions (.rpm)

If an `.rpm` is available:

```bash
sudo dnf install ./DotTinker-VERSION.x86_64.rpm
```

Replace the example with the downloaded file name, then open **DotTinker** from the applications menu. Uninstall with `sudo dnf remove dot-tinker`.

### AppImage

If an AppImage is available, make the downloaded file executable and run it:

```bash
chmod +x ./DotTinker-VERSION.AppImage
./DotTinker-VERSION.AppImage
```

Replace the example with the downloaded file name. An AppImage may require FUSE and compatible system libraries; it is not guaranteed to run on every distribution. Remove the downloaded file to uninstall it.

### First use

1. Start DotTinker as your normal user, not as root.
2. Select **File scanner** and click **Scan for files**, or use **Manual path** to open a known absolute path.
3. Select a result, edit the text or stage a guided option, and choose **Review changes**.
4. Inspect the preview and select **Confirm save**. A private backup is created by default next to the file.
5. To undo a recent save, select **Restore** on a session backup, review the staged text, and confirm the save. See [Editing and safety](#editing-and-safety) for recovery across sessions and important limitations.

## Finding configuration files

The app starts on the **Opening** page, where an expanded menu offers **Manual path**, **File scanner**, and **File editor**. On the other pages, use the compact tab bar to navigate or return to Opening. Successfully opening a file switches to **File editor**; switching tabs preserves your current edits and scan results.

On **File scanner**, click **Scan for files** and select a result to open it. Scanning is local, read-only and unprivileged; it does not search the whole disk. By default it covers your own files; tick **Also include system files** to add `/etc`. The scan includes:

- Direct hidden files in the home directory, `~/.config`, and `XDG_CONFIG_HOME` when set.
- Atuin and Cargo configuration files in `~/.atuin` and `~/.cargo` (other files in those directories are not scanned).
- Konsole profiles in `$XDG_DATA_HOME/konsole` (or `~/.local/share/konsole` by default).
- Flatpak `~/.var/app/*/config` and Snap `~/snap/*/{current,common}/.config`.
- With system files enabled: `XDG_CONFIG_DIRS` (or `/etc/xdg` by default) and `/etc`.

Cache, log, history, browser/Electron storage and workspace-state directories are skipped, since they hold app data rather than settings.

If scanning reports `Command scan_config_files not found`, the frontend may be talking to an older or incompatible backend. Close the app and restart it with `npm run tauri dev` to rebuild both parts. An installed desktop shortcut runs its installed binary, not the development build; rebuild and reinstall the package if you use that shortcut.

The scanner follows directory and file symlinks only when their resolved targets remain within the home directory, `/etc`, or explicitly configured XDG roots. It does not follow links to the home directory itself or outside those boundaries. It avoids directory cycles and duplicate files. Invalid XDG paths, inaccessible entries, non-UTF-8 paths, and skipped links are reported; cancellation returns partial results. Scan duration depends on the size and responsiveness of these locations.

Results are **candidates**, not a complete list or a guarantee of safe editing. App names, format and support labels are inferred from paths, not verified against installed applications or file content; location labels describe the resolved target relative to home and `/etc`. The scanner samples up to 8 KiB per candidate, skips files over 2 MiB, and stops after 100,000 visited entries or a limit on app roots. It looks for setting-like lines as well as known supported files and JSON, JSONC, YAML and TOML files. It excludes obvious binary files, documentation, backups, key files and some credential-like names, but cannot reliably identify all secrets. It can miss valid files or include files the editor does not understand. Configurations can contain sensitive data, and system files may require additional permissions to save. Paths not discovered can still be entered manually.

## Customizing DotTinker

Open **App settings** to edit the supplied format definitions, path detection rules, guided options and their validation, file descriptions, and general format descriptions. File descriptions use ordered JavaScript regular expressions: the first match wins. Reset buttons restore the bundled version of the selected rule, guided setting or format definition. Editing validation or syntax changes how guided edits are staged, so review the definitions and resulting changes carefully.

Use **Add format definition** to add a supported type using one of the existing syntax templates. Give it a unique lowercase ID, label and scanner label, then add detection rules and guided settings. Rules match case-sensitive path suffixes and can require a path component; formats are checked in their listed order. A format without a detection rule can be selected manually. Section-based templates require a target section; Git keys use `section.field`. TOML values are encoded according to the chosen value type. The section-with-comments, Mako and MPV templates reject values containing comment, quote or escape syntax; use direct editing for those values. Templates are limited to the supported parsing and safety rules and do not validate application semantics.

To add a configuration type, give it a unique lowercase ID, a name and a case-sensitive path suffix such as `/myapp/settings.conf` or `.myformat`. The longest matching custom suffix wins and takes precedence over built-in detection. Add optional file descriptions and setting descriptions for hover help. A type can provide recognition and help without guided editing; a guided type can omit its suffix and be selected manually in the editor instead. File recognition and hover help require a suffix. There can be at most 256 custom types, with up to 512 settings each. The scanner still applies its normal directory boundaries, filename exclusions, file size limits and text checks; run a new scan after saving to update results. Paths can also be opened manually.

For guided editing, choose **Simple flat key=value** and enable it separately for each setting. This template is only for flat, single-line `key=value` files with optional `#` comments. Sections, include/source directives, continuation lines, duplicate target keys, quoted target values and other complex syntax require direct editing. Values are restricted to letters, digits, spaces and `_-./:,+@%`; choices may be specified as a comma-separated list without spaces around the commas. The template checks these constraints, not the application's semantics. It does not execute files or load plugins, and cannot add arbitrary parsers or syntax validators.

Use **Save app settings** to apply changes immediately; **Discard app settings changes** drops the draft. Settings are stored as versioned JSON in `$XDG_CONFIG_HOME/dottinker/config.json` when `XDG_CONFIG_HOME` is absolute, otherwise `~/.config/dottinker/config.json`. On first use the file is created with the complete supplied catalog. Existing version-1 settings are migrated into the full catalog, and a private backup of the original is made alongside it. The saved catalog is authoritative: future bundled catalog changes are not automatically merged into existing files. Invalid or externally changed settings are reported rather than silently overwritten. If a save reports a conflict, preserve any needed draft changes and use **Reload app settings from disk**; malformed files must be repaired externally before retrying. Back up this file separately if needed.

Save or discard unsaved changes before opening another file. Changing the path field does not change the destination of a save: saves always target the successfully loaded file.

---

## Editing and safety

The options catalog covers Kitty, Konsole `.profile` files (not `konsolerc`), Alacritty TOML (0.13 or later), GTK 3 and 4 `settings.ini`, Git, Starship, Dunst, Helix, Yazi, Atuin, Rustfmt, Cargo, Foot, EditorConfig, Mako, MPV, and systemd's journald, logind, resolved, timesyncd and coredump configuration files. Options are a limited selection based on application documentation, not usage statistics. Other files are editable as text. Use **Search configuration types** to filter the selector; detection from a path is only a hint. Select an option and enter a value to stage it in the same text editor below. The initial value is an example, not the current value or necessarily the application default.

Kitty includes and continued lines, Git continued lines or implicit values, MPV includes or explicit default profiles, duplicate settings, KConfig modifiers and ambiguous sections require direct text editing. EditorConfig options edit only the `[*]` section, and Mako options edit global settings only; other matching rules can override them. Includes, inherited settings, desktop settings managers, application settings, and service drop-ins are not resolved, so a local value may not be effective. Dunst rules and display system can change how settings apply. Git author details can become public in commits, and Git runs the configured editor command. Systemd service settings can affect the whole system and may require a restart; system files require existing write permissions.

References: [Kitty](https://sw.kovidgoyal.net/kitty/conf/), [Konsole](https://github.com/KDE/konsole/blob/master/src/profile/Profile.cpp), [Alacritty](https://alacritty.org/config-alacritty.html), [GTK 3](https://docs.gtk.org/gtk3/class.Settings.html), [Git](https://git-scm.com/docs/git-config), [Starship](https://starship.rs/config/), and [Dunst](https://dunst-project.org/documentation/).

Additional references: [Helix](https://docs.helix-editor.com/editor.html), [Yazi](https://yazi-rs.github.io/docs/configuration/yazi/), [Atuin](https://docs.atuin.sh/main/configuration/config/), [Rustfmt](https://rust-lang.github.io/rustfmt/), [Cargo](https://doc.rust-lang.org/cargo/reference/config.html), [GTK 4](https://docs.gtk.org/gtk4/class.Settings.html), [Foot](https://man.archlinux.org/man/foot.ini.5), [EditorConfig](https://editorconfig.org/), [Mako](https://man.archlinux.org/man/mako.5), [MPV](https://mpv.io/manual/stable/), and systemd [journald](https://www.freedesktop.org/software/systemd/man/latest/journald.conf.html), [logind](https://www.freedesktop.org/software/systemd/man/latest/logind.conf.html), [resolved](https://www.freedesktop.org/software/systemd/man/latest/resolved.conf.html), [timesyncd](https://www.freedesktop.org/software/systemd/man/latest/timesyncd.conf.html) and [coredump](https://www.freedesktop.org/software/systemd/man/latest/coredump.conf.html).

Earlier Kitty catalog examples were checked with the Kitty 0.47.1 parser. Konsole 26.08.3 recognized the listed profile properties and started offscreen with a disposable profile. These checks do not establish compatibility with every version or verify effective appearance; Alacritty was not available for a native runtime check.

The advanced editor checks JSON and TOML syntax by default, but does not check application-specific semantics; JSONC, YAML, shell, INI and other formats are unvalidated. Syntax checks can be explicitly turned off for advanced editing. The application does not evaluate scripts, includes, or configuration commands. Review the before/after preview before saving; even valid settings can affect the machine or be rejected by an application. Some applications automatically reload modified files.

Version 2 configuration definitions can use `"syntax": "json"` for guided JSON options. Option `key` is a dot-separated object-property path, with each nonempty segment restricted to ASCII letters, digits, `_` and `-`; dots in actual property names and array elements cannot be addressed. Supported `valueType` values are `string`, `boolean`, `integer` (signed 64-bit) and finite `number`; `section` and `field` must be omitted. Guided values must be nonempty single-line text without surrounding whitespace. For example, `editor.fontSize` addresses `{"editor":{"fontSize":12}}`. Paths must be unique and cannot be prefixes of one another. Missing objects and properties can be added; existing properties must have the configured scalar type. Invalid JSON, duplicate keys anywhere, conflicting types, and mixed line endings are refused without staging changes. JSONC, arrays, null values and other unsupported structures require direct text editing. Help and matching lines use the same full paths and omit ambiguous lines.

On save, the application checks the loaded file's contents, identity and resolved path for changes, stages a replacement in the same directory, and attempts to preserve owner, group, permissions and extended attributes (including ACLs and security labels). It refuses multiple hard links, unsupported filesystem flags, unsafe shared directories, and cases where required metadata or the replacement cannot be preserved. Symlinks are retained and their resolved target is shown. `/proc/self/fd` must be available. Read access can update filesystem access times. Atomic replacement changes the inode and can affect programs that keep the old file open or watch it.

The revision check is not an atomic compare-and-swap: another process with permission to modify the file can still race the final replacement. Avoid simultaneous edits, especially in shared or untrusted directories. If a conflict is reported, copy any staged text elsewhere before discarding it and reloading the file. Failures after replacement are reported separately because the file may already have changed.

Backups are enabled by default and stored as `.dottinker-backup-*` files alongside the resolved target, with owner-only permissions no broader than the original. Backups created by earlier versions use the `.dotfile-customizer-backup-*` prefix; they remain on disk and are still excluded from scan results. Backups contain potentially sensitive configuration data and are not deleted automatically. The application lists backups made in the current editing session; **Restore** stages their contents for review and **Remove** deletes them after confirmation. Backups from earlier sessions remain on disk: to restore one, open it, copy its contents, then open the target and paste and review them. File deletion does not guarantee secure erasure. Disabling backups removes this recovery option.

System paths are not elevated: permission or metadata errors are reported rather than invoking sudo. Privileged editing is not implemented.

---

## Project structure

```text
dottinker/
├── package.json               # Node.js dependencies and Tauri dev script
├── tsconfig.json              # TypeScript compilation setup
├── vite.config.ts             # Vite configurations tailored for Tauri
├── index.html                 # Entry HTML template
├── src/                       # Frontend application
│   ├── App.tsx                # Main React App interface
│   ├── GuidedPanel.tsx        # Curated terminal options
│   ├── main.tsx               # App initializer
│   └── index.css              # Application layout and styles
└── src-tauri/                 # Backend Tauri core (Rust)
    ├── Cargo.toml             # Rust dependencies
    ├── build.rs               # Tauri native builds
    ├── tauri.conf.json        # Tauri window and capability settings
    ├── capabilities/          # Standard security permission profiles
    └── src/
        ├── lib.rs             # IPC commands
        ├── file_session.rs    # Safe file sessions and backups
        ├── guided.rs          # Guided terminal configuration edits
        ├── document.rs        # Lossless source edits
        ├── scanner.rs         # Configuration discovery
        └── main.rs            # Entry point of the Tauri app
```

## Build from source

These are development prerequisites, not requirements for installing a release package. Install the Linux dependencies for Tauri:

### Fedora
```bash
sudo dnf groupinstall "Development Tools"
sudo dnf install webkit2gtk4.1-devel openssl-devel curl wget
```

### Ubuntu / Debian
```bash
sudo apt update
sudo apt install -y build-essential curl wget libssl-dev libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev
```

### Rust & Node.js
Ensure you have Node.js 22.12+ (22.x), 24.x, or 26+ and Rust (stable) installed.
- [Install Rust via rustup](https://rustup.rs/)
- [Install Node.js](https://nodejs.org/)

---

Install dependencies from the lockfile:
```bash
npm ci
```

Run the frontend and backend tests:
```bash
npm test
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

Run the app in development mode:
```bash
npm run tauri dev
```

Build release packages:
```bash
npm run tauri build
```
The bundle output is normally in `src-tauri/target/release/bundle/`; the available formats and build dependencies depend on the host. A successful build alone does not establish compatibility with another distribution.

## Permission errors

Permission failures are displayed without requesting elevation. Test permission handling using disposable files rather than sensitive or live system files, and avoid running the application as root.
