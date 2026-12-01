# Dotfile Customizer GUI ⚙️

A minimalist, high-fidelity graphical user interface for viewing and editing Linux configuration files ("dotfiles") and system settings. Built as an MVP using **Tauri (v2, Rust backend)** and **React (TypeScript, Vite frontend)**. 

Optimized with a **Breeze Dark** inspired style suited for Linux desktop environments such as Fedora with KDE Plasma.

---

## 🚀 Key Features

- **Guided terminal settings:** Search and add or update a small, curated set of Kitty, Konsole profile and Alacritty TOML options without writing their syntax. Values are checked before staging. Application versions and effective values are not automatically detected.
- **Advanced text editing:** Open UTF-8 files up to 2 MiB, including INI, TOML, JSON, JSONC, YAML and shell files. JSON and TOML syntax checks are enabled by default and can be explicitly disabled; other raw text is not syntax-validated. Files with mixed line endings are read-only to prevent accidental normalization.
- **Review and recovery:** Preview changed lines, detect common external changes, and create private backups by default before saving. Backups can be disabled, staged for restoration, or removed during the editing session.
- **Linux Configuration Discovery:**
  - Scans common user and system configuration locations on demand and groups likely files by inferred application name.
  - Shows progress, supports cancellation, and reports skipped locations and incomplete scans.
  - Opens a selected result in the editor without requiring the path to be remembered.
- **Permission & Safety Guardrails:** No privilege escalation or execution of configuration files. Saves require the existing user's permissions and may be refused if safe replacement cannot be established.

---

## 🔎 Finding configuration files

Click **Scan for files** and select a result to open it. Scanning is local, read-only and unprivileged; it does not search the whole disk. By default it covers your own files; tick **Also include system files** to add `/etc`. The scan includes:

- Direct hidden files in the home directory, `~/.config`, and `XDG_CONFIG_HOME` when set.
- Konsole profiles in `$XDG_DATA_HOME/konsole` (or `~/.local/share/konsole` by default).
- Flatpak `~/.var/app/*/config` and Snap `~/snap/*/{current,common}/.config`.
- With system files enabled: `XDG_CONFIG_DIRS` (or `/etc/xdg` by default) and `/etc`.

Cache, log, history, browser/Electron storage and workspace-state directories are skipped, since they hold app data rather than settings.

If scanning reports `Command scan_config_files not found`, the frontend may be talking to an older or incompatible backend. Close the app and restart it with `npm run tauri dev` to rebuild both parts. An installed desktop shortcut runs its installed binary, not the development build; rebuild and reinstall the package if you use that shortcut.

The scanner follows directory and file symlinks only when their resolved targets remain within the home directory, `/etc`, or explicitly configured XDG roots. It does not follow links to the home directory itself or outside those boundaries. It avoids directory cycles and duplicate files. Invalid XDG paths, inaccessible entries, non-UTF-8 paths, and skipped links are reported; cancellation returns partial results. Scan duration depends on the size and responsiveness of these locations.

Results are **candidates**, not a complete list or a guarantee of safe editing. App names, format and support labels are inferred from paths, not verified against installed applications or file content; location labels describe the resolved target relative to home and `/etc`. The scanner samples up to 8 KiB per candidate, skips files over 2 MiB, and stops after 100,000 visited entries or a limit on app roots. It looks for setting-like lines as well as known terminal files and JSON, JSONC, YAML and TOML files. It excludes obvious binary files, documentation, backups, key files and some credential-like names, but cannot reliably identify all secrets. It can miss valid files or include files the editor does not understand. Configurations can contain sensitive data, and system files may require additional permissions to save. Paths not discovered can still be entered manually.

Save or discard unsaved changes before opening another file. Changing the path field does not change the destination of a save: saves always target the successfully loaded file.

---

## Editing and safety

The guided catalog covers a limited set of options for Kitty, Konsole `.profile` files (not `konsolerc`), and Alacritty TOML configuration (0.13 or later). Choose the correct format; detection from a path is only a hint. Examples are not necessarily application defaults, and an installed application may support different options. Kitty includes and continued lines, duplicate settings, KConfig modifiers and ambiguous sections require advanced editing. Konsole profile inheritance and Alacritty imports are not resolved. A local setting may not be the effective value. See the [Kitty reference](https://sw.kovidgoyal.net/kitty/conf/), [Konsole profile properties](https://github.com/KDE/konsole/blob/master/src/profile/Profile.cpp), and [Alacritty reference](https://alacritty.org/config-alacritty.html).

The catalog's example Kitty directives were checked with the Kitty 0.47.1 parser. Konsole 26.08.3 recognized the listed profile properties and started offscreen with a disposable profile. These checks do not establish compatibility with every version or verify effective appearance; Alacritty was not available for a native runtime check.

The advanced editor checks JSON and TOML syntax by default, but does not check application-specific semantics; JSONC, YAML, shell, INI and other formats are unvalidated. Syntax checks can be explicitly turned off for advanced editing. The application does not evaluate scripts, includes, or configuration commands. Review the before/after preview before saving; even valid settings can affect the machine or be rejected by an application. Some applications automatically reload modified files.

On save, the application checks the loaded file's contents, identity and resolved path for changes, stages a replacement in the same directory, and attempts to preserve owner, group, permissions and extended attributes (including ACLs and security labels). It refuses multiple hard links, unsupported filesystem flags, unsafe shared directories, and cases where required metadata or the replacement cannot be preserved. Symlinks are retained and their resolved target is shown. `/proc/self/fd` must be available. Read access can update filesystem access times. Atomic replacement changes the inode and can affect programs that keep the old file open or watch it.

The revision check is not an atomic compare-and-swap: another process with permission to modify the file can still race the final replacement. Avoid simultaneous edits, especially in shared or untrusted directories. If a conflict is reported, copy any staged text elsewhere before discarding it and reloading the file. Failures after replacement are reported separately because the file may already have changed.

Backups are enabled by default and stored as `.dotfile-customizer-backup-*` files alongside the resolved target, with owner-only permissions no broader than the original. They contain potentially sensitive configuration data and are not deleted automatically. The application lists backups made in the current editing session; **Restore** stages their contents for review and **Remove** deletes them after confirmation. Backups from earlier sessions remain on disk: to restore one, open it, copy its contents, then open the target and paste and review them. File deletion does not guarantee secure erasure. Disabling backups removes this recovery option.

System paths are not elevated: permission or metadata errors are reported rather than invoking sudo. Privileged editing is not implemented.

---

## 🛠️ Project Structure

```text
dotfile-customizer/
├── package.json               # Node.js dependencies and Tauri dev script
├── tsconfig.json              # TypeScript compilation setup
├── vite.config.ts             # Vite configurations tailored for Tauri
├── index.html                 # Entry HTML template
├── src/                       # Frontend application
│   ├── App.tsx                # Main React App interface
│   ├── GuidedPanel.tsx        # Curated terminal options
│   ├── main.tsx               # App initializer
│   └── index.css              # Custom Breeze Dark global styles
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

---

## 📦 Prerequisites

Before running this application, ensure your Linux system has the necessary dependencies installed for Tauri:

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

## ⚙️ Getting Started & Run Instructions

Follow these simple commands to run the application in development or build mode:

### 1. Install Dependencies
```bash
npm install
```

### 2. Run tests
To verify editor workflows and backend behavior:
```bash
npm test
cd src-tauri
cargo test
cd ..
```

### 3. Run in Development Mode
Launch the live hot-reloading desktop development interface:
```bash
npm run tauri dev
```

### 4. Build and Package for Production
To package the application as a standalone, optimized native desktop application (AppImage, RPM, DEB depending on your system):
```bash
npm run tauri build
```
The compiled release executable and distribution packages will be generated in:
`src-tauri/target/release/bundle/`

- For Fedora/RHEL, you will find an `.rpm` package and an `.AppImage`.
- For Debian/Ubuntu, you will find a `.deb` package and an `.AppImage`.

---

## 📦 How to Run as a Packaged Desktop App

Once compiled, you can run and install Dotfile Customizer GUI like any other standard desktop utility on Linux:

### Method 1: Using the Standalone AppImage (Recommended for instant use)
The AppImage is highly portable and runs on any Linux distribution without installation:
1. Navigate to the bundle directory:
   ```bash
   cd src-tauri/target/release/bundle/appimage/
   ```
2. Make the file executable:
   ```bash
   chmod +x dotfile-customizer_*.AppImage
   ```
3. Launch it directly:
   ```bash
   ./dotfile-customizer_*.AppImage
   ```
4. *Optional:* Move it to your local binaries folder to run it globally from anywhere:
   ```bash
   mv dotfile-customizer_*.AppImage ~/.local/bin/dotfile-customizer-gui
   ```

### Method 2: Installing Native Packages (Fedora / Ubuntu)
Installing via your system's package manager registers the app with your Desktop Environment launcher (e.g., KDE KRunner, GNOME Applications menu):

- **Fedora/RHEL (.rpm):**
  ```bash
  sudo dnf install src-tauri/target/release/bundle/rpm/dotfile-customizer-*.rpm
  ```
- **Debian/Ubuntu (.deb):**
  ```bash
  sudo dpkg -i src-tauri/target/release/bundle/deb/dotfile-customizer_*.deb
  ```

Once installed, you can simply press your `Super` (Windows) key, type **Dotfile Customizer**, and hit enter to launch the GUI just like a regular application!

---

## 🔒 Permission errors

Permission failures are displayed without requesting elevation. Test permission handling using disposable files rather than sensitive or live system files, and avoid running the application as root.
