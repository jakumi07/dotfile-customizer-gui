# Dotfile Customizer GUI ⚙️

A minimalist, high-fidelity graphical user interface for viewing and editing Linux configuration files ("dotfiles") and system settings. Built as an MVP using **Tauri (v2, Rust backend)** and **React (TypeScript, Vite frontend)**. 

Optimized with a **Breeze Dark** inspired style suited for Linux desktop environments such as Fedora with KDE Plasma.

---

## 🚀 Key Features

- **Bi-Format Parser (Rust Backend):**
  - Parses standard `=` separated configuration entries (e.g. `key = value`).
  - Automatically falls back to whitespace-separated format parsing (e.g. `key value` used in configurations like `kitty.conf`).
- **High-Fidelity Preservation:**
  - Reads and parses simple lines, preserving comments (`#`, `;`) and empty lines in-place.
  - Retains leading indentation, middle spaces, and comment placement perfectly upon rewriting.
- **Dynamic Configuration Form:**
  - Automatically renders dynamic input fields with editable boxes for all recognized options.
  - Displays comments and empty spacing inline to provide visual context during configuration.
- **Permission & Safety Guardrails:**
  - Ensures the path provided is an absolute file path.
  - Gracefully detects permission failures (e.g., trying to read `/etc/shadow` or write to `/etc/hosts` requiring `root/sudo` privileges) and surfaces helpful, descriptive error messages to the UI.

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
│   ├── main.tsx               # App initializer
│   └── index.css              # Custom Breeze Dark global styles
└── src-tauri/                 # Backend Tauri core (Rust)
    ├── Cargo.toml             # Rust dependencies
    ├── build.rs               # Tauri native builds
    ├── tauri.conf.json        # Tauri window and capability settings
    ├── capabilities/          # Standard security permission profiles
    └── src/
        ├── lib.rs             # File system I/O, config parsers, & IPC commands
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
Ensure you have Node.js (v18+) and Rust (stable) installed.
- [Install Rust via rustup](https://rustup.rs/)
- [Install Node.js](https://nodejs.org/)

---

## ⚙️ Getting Started & Run Instructions

Follow these simple commands to run the application in development or build mode:

### 1. Install Dependencies
```bash
npm install
```

### 2. Generate Placeholder Build Assets
Tauri builds require standard icons to compile successfully. Generate dummy PNG and system icons using python:
```bash
python3 -c "
import zlib, struct, os
def make_png(width, height):
    png = b'\x89PNG\r\n\x1a\n'
    ihdr = struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0)
    png += struct.pack('>I', 13) + b'IHDR' + ihdr + struct.pack('>I', zlib.crc32(b'IHDR' + ihdr))
    raw_row = b'\x00' + b'\xff\x00\x00\xff' * width
    raw_data = raw_row * height
    compressed = zlib.compress(raw_data)
    png += struct.pack('>I', len(compressed)) + b'IDAT' + compressed + struct.pack('>I', zlib.crc32(b'IDAT' + compressed))
    png += struct.pack('>I', 0) + b'IEND' + struct.pack('>I', zlib.crc32(b'IEND'))
    return png

os.makedirs('src-tauri/icons', exist_ok=True)
with open('src-tauri/icons/icon.png', 'wb') as f:
    f.write(make_png(512, 512))
"
cp src-tauri/icons/icon.png src-tauri/icons/32x32.png
cp src-tauri/icons/icon.png src-tauri/icons/128x128.png
cp src-tauri/icons/icon.png src-tauri/icons/128x128@2x.png
touch src-tauri/icons/icon.ico
touch src-tauri/icons/icon.icns
```

### 3. Run Backend Cargo Tests
To verify parsing, formatting, and file reconstruction logic works correctly:
```bash
cd src-tauri
cargo test
cd ..
```

### 4. Run in Development Mode
Launch the live hot-reloading desktop development interface:
```bash
npm run tauri dev
```

### 5. Build and Package for Production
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
  sudo dnf localinstall src-tauri/target/release/bundle/rpm/dotfile-customizer-*.rpm
  ```
- **Debian/Ubuntu (.deb):**
  ```bash
  sudo dpkg -i src-tauri/target/release/bundle/deb/dotfile-customizer_*.deb
  ```

Once installed, you can simply press your `Super` (Windows) key, type **Dotfile Customizer**, and hit enter to launch the GUI just like a regular application!

---

## 🔒 Error and Permission Demo

You can easily verify the error-handling capabilities of the app:
- **Permission Denied (Read):** Attempt to load a secure file like `/etc/shadow`. The application safely errors out with a descriptive warning banner.
- **Permission Denied (Write):** Load a file like `/etc/hosts` or `/etc/environment` (which are world-readable but root-writable). Make modifications and press **Save Configuration**. The app displays an access warning detailing the lack of root/sudo permissions.
