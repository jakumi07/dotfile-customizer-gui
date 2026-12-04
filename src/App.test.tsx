// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { detectedKind } from "./GuidedPanel";
import { lookupSettingHelp } from "./settingHelp";
import { emptyConfig } from "./appConfig";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), configInvoke: vi.fn(), saveExport: vi.fn(), onClose: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (command: string, args?: unknown) =>
  command === "save_app_config_export" ? mocks.saveExport(args) :
  command === "load_app_config" || command === "reload_app_config" || command === "save_app_config"
    ? mocks.configInvoke(command, args) : mocks.invoke(command, args) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onCloseRequested: mocks.onClose }),
}));

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.configInvoke.mockReset().mockResolvedValue({
    path: "/home/user/.config/dottinker/config.json",
    config: emptyConfig(),
  });
  mocks.saveExport.mockReset().mockResolvedValue("/tmp/dottinker-config.json");
  mocks.onClose.mockReset().mockResolvedValue(() => {});
  mocks.invoke.mockImplementation((command: string) => {
    if (command === "open_editor_file") return Promise.resolve({
      path: "/home/user/.config/kitty/kitty.conf",
      target: "/home/user/.config/kitty/kitty.conf",
      content: "font_size 11\r\n",
    });
    if (command === "set_guided_option") return Promise.resolve("font_size 14\r\n");
    if (command === "list_editor_backups") return Promise.resolve([]);
    if (command === "save_editor_file") return Promise.reject("File changed on disk");
    throw new Error(`Unexpected command: ${command}`);
  });
});
afterEach(cleanup);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderApp() {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: /Manual path/ }));
}

describe("editor workflow", () => {
  it("uses configured setting descriptions for built-in and custom types", async () => {
    const config = emptyConfig();
    config.profiles.push({ id: "example", pathSuffix: ".special", name: "Example", about: "", what: "", impact: "", template: "none", settings: [{ key: "volume", label: "Volume", description: "Custom volume help", example: "", choices: [], guided: false }] });
    config.formats.find((format) => format.id === "kitty")!.options.find((option) => option.key === "font_size")!.description = "Custom font help";
    expect((await lookupSettingHelp("/home/u/.config/kitty/kitty.conf", "font_size 12", 0, config))?.what).toBe("Custom font help");
    expect((await lookupSettingHelp("/home/u/settings.special", "volume=10", 0, config))?.what).toBe("Custom volume help");
  });

  it("describes imported JSON value types and optional bounds accurately", async () => {
    const config = emptyConfig();
    config.formats.push({
      id: "json-example", label: "JSON example", reference: "", scanLabel: "JSON example", syntax: "json",
      matches: [{ suffix: "/example-settings.json" }],
      options: [
        { key: "editor.enabled", label: "Enabled", description: "Enable editor", example: "true", valueType: "boolean" },
        { key: "editor.limit", label: "Limit", description: "Limit", example: "1", valueType: "integer", min: 0 },
        { key: "editor.scale", label: "Scale", description: "Scale", example: "1.5", valueType: "number" },
      ],
    });
    const path = "/tmp/example-settings.json";
    const content = '{\n  "editor": {\n    "enabled": true,\n    "limit": 1,\n    "scale": 1.5\n  }\n}';
    expect((await lookupSettingHelp(path, content, 2, config))?.effect).toBe("Accepted values: true, false.");
    expect((await lookupSettingHelp(path, content, 3, config))?.effect).toBe("Accepts a whole number of at least 0.");
    expect((await lookupSettingHelp(path, content, 4, config))?.effect).toBe("Accepts a number.");
  });

  it("allows selecting a manual-only custom guided type without matching every path", async () => {
    mocks.configInvoke.mockResolvedValue({
      path: "/tmp/config.json",
      config: {
        ...emptyConfig(),
        profiles: [{ id: "manual", pathSuffix: "", name: "Manual type", about: "", what: "", impact: "", template: "flat-equals", settings: [{ key: "size", label: "Size", description: "Manual size", example: "1", choices: [], guided: true }] }],
      },
    });
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/home/user/.config/kitty/kitty.conf" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    await screen.findByLabelText("File contents");
    const type = screen.getByLabelText("Configuration type") as HTMLSelectElement;
    expect(type.value).toBe("kitty");
    fireEvent.change(type, { target: { value: "custom:manual" } });
    expect(screen.getByRole("button", { name: /Size \(size\)/ })).toBeTruthy();
  });

  describe("configuration extension workflow", () => {
    const importText = () => {
      const config = emptyConfig();
      config.profiles.push({
        id: "new-terminal",
        pathSuffix: ".newterm",
        name: "New terminal",
        about: "",
        what: "",
        impact: "",
        template: "flat-equals",
        settings: [],
      });
      return JSON.stringify(config);
    };

    async function openDialog() {
      const settingsTab = screen.queryByRole("tab", { name: "App settings" });
      if (settingsTab) fireEvent.click(settingsTab);
      else fireEvent.click(screen.getByRole("button", { name: /App settings/ }));
      await screen.findByRole("button", { name: "Export or import app configuration" });
      fireEvent.click(screen.getByRole("button", { name: "Export or import app configuration" }));
      return screen.findByRole("dialog", { name: "Extend DotTinker configuration" });
    }

    async function exportCurrentConfiguration() {
      fireEvent.click(screen.getByRole("button", { name: "Export current configuration" }));
      await screen.findByText(/Export saved to/);
    }

    async function uploadConfiguration(contents = importText()) {
      const file = new File([contents], "modified-config.json", { type: "application/json" });
      Object.defineProperty(file, "text", { value: () => Promise.resolve(contents) });
      fireEvent.change(screen.getByLabelText("Upload modified configuration"), {
        target: { files: [file] },
      });
    }

    it("exports the current config and copies a prompt without exposing open-file contents", async () => {
      const privatePath = "/home/user/.config/private/credentials.conf";
      const privateContents = "api_token=local-only-example";
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", Object.assign(Object.create(Object.getPrototypeOf(navigator)), navigator, {
        clipboard: { writeText },
      }));
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "open_editor_file") return Promise.resolve({
          path: privatePath, target: privatePath, content: privateContents, syntax: null,
        });
        if (command === "export_app_config") return Promise.resolve({ baselineId: 31, config: emptyConfig() });
        throw new Error(`Unexpected command: ${command}`);
      });

      renderApp();
      fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: privatePath } });
      fireEvent.click(screen.getByRole("button", { name: "Load File" }));
      await screen.findByLabelText("File contents");
      await openDialog();
      await exportCurrentConfiguration();
      expect(mocks.invoke).toHaveBeenCalledWith("export_app_config", undefined);
      expect(mocks.saveExport).toHaveBeenCalledWith({ baselineId: 31 });
      fireEvent.click(screen.getByRole("button", { name: "Copy prompt" }));

      await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
      const copiedPrompt = writeText.mock.calls[0][0] as string;
      expect(copiedPrompt).not.toContain(privatePath);
      expect(copiedPrompt).not.toContain(privateContents);
      expect(mocks.invoke).not.toHaveBeenCalledWith("preview_app_config_import", expect.anything());
      vi.unstubAllGlobals();
    });

    it("keeps upload disabled when saving is cancelled or fails and permits retry", async () => {
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "export_app_config") return Promise.resolve({ baselineId: 32, config: emptyConfig() });
        throw new Error(`Unexpected command: ${command}`);
      });
      mocks.saveExport.mockResolvedValueOnce(null).mockRejectedValueOnce("File exists").mockResolvedValueOnce("/tmp/new-config.json");
      render(<App />);
      await openDialog();
      const upload = screen.getByLabelText("Upload modified configuration") as HTMLInputElement;
      fireEvent.click(screen.getByRole("button", { name: "Export current configuration" }));
      await screen.findByText(/Export cancelled/);
      expect(upload.disabled).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Export current configuration" }));
      expect((await screen.findByRole("alert")).textContent).toContain("File exists");
      expect(upload.disabled).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Export current configuration" }));
      await screen.findByText(/Export saved to/);
      expect(upload.disabled).toBe(false);
    });

    it("reviews additions and conflicts before cancelling an import", async () => {
      const uploaded = importText();
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "export_app_config") return Promise.resolve({ baselineId: 41, config: emptyConfig() });
        if (command === "preview_app_config_import") return Promise.resolve({
          previewId: 52,
          baselineId: 41,
          additions: [{ kind: "profile", identity: "new-terminal" }],
          conflicts: ["profiles: existing-terminal"],
          canApply: false,
          limitations: "Path-rule overlap is conservative.",
        });
        if (command === "cancel_app_config_import") return Promise.resolve(undefined);
        throw new Error(`Unexpected command: ${command}`);
      });

      render(<App />);
      await openDialog();
      await exportCurrentConfiguration();
      await uploadConfiguration(uploaded);
      await screen.findByText(/profile: new-terminal/);
      expect(screen.getByText("profiles: existing-terminal")).toBeTruthy();
      expect((screen.getByRole("button", { name: "Apply additions" }) as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByText("Path-rule overlap is conservative.")).toBeTruthy();
      expect(mocks.invoke).toHaveBeenCalledWith("preview_app_config_import", {
        baselineId: 41,
        content: uploaded,
      });
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("cancel_app_config_import", { previewId: 52 }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Extend DotTinker configuration" })).toBeNull());
      expect(mocks.invoke).not.toHaveBeenCalledWith("confirm_app_config_import", expect.anything());
    });

    it("recovers from preview and apply failures without losing reviewed additions", async () => {
      const uploaded = importText();
      let confirmAttempts = 0;
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "export_app_config") return Promise.resolve({ baselineId: 61, config: emptyConfig() });
        if (command === "preview_app_config_import") {
          if (mocks.invoke.mock.calls.filter(([name]) => name === command).length === 1) {
            return Promise.reject("Preview expired; export again");
          }
          return Promise.resolve({
            previewId: 62, baselineId: 61,
            additions: [{ kind: "profile", identity: "new-terminal" }],
            conflicts: [], canApply: true, limitations: "Review remains available.",
          });
        }
        if (command === "confirm_app_config_import") {
          confirmAttempts += 1;
          if (confirmAttempts === 1) return Promise.reject("Configuration changed during review");
          return Promise.resolve({ path: "/home/user/.config/dottinker/config.json", config: emptyConfig() });
        }
        throw new Error(`Unexpected command: ${command}`);
      });

      render(<App />);
      await openDialog();
      await exportCurrentConfiguration();
      await uploadConfiguration(uploaded);
      expect((await screen.findByRole("alert")).textContent).toContain("Preview expired; export again");
      await uploadConfiguration(uploaded);
      await screen.findByText(/profile: new-terminal/);
      expect(mocks.invoke.mock.calls.filter(([name]) => name === "preview_app_config_import")).toHaveLength(2);
      fireEvent.click(screen.getByRole("button", { name: "Apply additions" }));
      expect((await screen.findByRole("alert")).textContent).toContain("Configuration changed during review");
      expect(screen.getByText(/profile: new-terminal/)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Apply additions" }));
      await waitFor(() => expect(confirmAttempts).toBe(2));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Extend DotTinker configuration" })).toBeNull());
    });

    it("applies reviewed additions, closes the dialog, and requests a scanner rescan", async () => {
      const uploaded = importText();
      const scanResult = {
        files: [{ app: "new-terminal", name: "terminal.newterm", path: "/home/user/.config/new-terminal/terminal.newterm", format: "Unknown", support: "Unsupported", location: "User" }],
        warnings: { inaccessible: 0, outsideBoundary: 0, nonUtf8Paths: 0, invalidXdgPaths: 0 },
        cancelled: false, limited: false, visited: 1,
      };
      let scanCount = 0;
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "scan_config_files") { scanCount += 1; return Promise.resolve(scanResult); }
        if (command === "export_app_config") return Promise.resolve({ baselineId: 71, config: emptyConfig() });
        if (command === "preview_app_config_import") return Promise.resolve({
          previewId: 72, baselineId: 71,
          additions: [{ kind: "profile", identity: "new-terminal" }],
          conflicts: [], canApply: true, limitations: "No path-rule conflicts detected.",
        });
        if (command === "confirm_app_config_import") return Promise.resolve({
          path: "/home/user/.config/dottinker/config.json",
          config: emptyConfig(),
        });
        throw new Error(`Unexpected command: ${command}`);
      });

      renderApp();
      fireEvent.click(screen.getByRole("tab", { name: "File scanner" }));
      const scanButton = screen.getByRole("button", { name: "Scan for files" });
      await waitFor(() => expect((scanButton as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(scanButton);
      const addSupport = await screen.findByRole("button", { name: "Add guided support for terminal.newterm" });
      expect(addSupport.closest("button")?.parentElement?.querySelectorAll("button")).toHaveLength(2);
      fireEvent.click(addSupport);
      await screen.findByRole("dialog", { name: "Extend DotTinker configuration" });
      const prompt = (screen.getByLabelText("Prompt for your agent") as HTMLTextAreaElement).value;
      expect(prompt).toContain("terminal.newterm");
      expect(prompt).not.toContain("/home/user/.config/new-terminal");
      await exportCurrentConfiguration();
      await uploadConfiguration(uploaded);
      await screen.findByText(/profile: new-terminal/);
      fireEvent.click(screen.getByRole("button", { name: "Apply additions" }));

      await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("confirm_app_config_import", {
        baselineId: 71, previewId: 72,
      }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Extend DotTinker configuration" })).toBeNull());
      expect(screen.getByText("Configuration additions applied. Scan again to refresh file support.")).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Scan for files" }));
      fireEvent.click(screen.getByRole("button", { name: "Scan for files" }));
      await waitFor(() => expect(scanCount).toBe(2));
    });

    it("returns focus to the opener when cancelled and preserves unsaved file contents", async () => {
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "open_editor_file") return Promise.resolve({
          path: "/home/user/.config/example.conf",
          target: "/home/user/.config/example.conf",
          content: "original=true\n",
          syntax: null,
        });
        if (command === "export_app_config") return Promise.resolve({ baselineId: 81, config: emptyConfig() });
        if (command === "cancel_app_config_import") return Promise.resolve(undefined);
        throw new Error(`Unexpected command: ${command}`);
      });
      renderApp();
      fireEvent.change(screen.getByLabelText("Absolute File Path"), {
        target: { value: "/home/user/.config/example.conf" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Load File" }));
      const source = await screen.findByLabelText("File contents");
      fireEvent.change(source, { target: { value: "private unsaved value=true\n" } });
      fireEvent.click(screen.getByRole("tab", { name: "App settings" }));
      const opener = await screen.findByRole("button", { name: "Export or import app configuration" });
      opener.focus();
      fireEvent.click(opener);
      const dialog = screen.getByRole("dialog", { name: "Extend DotTinker configuration" });
      await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(document.activeElement).toBe(opener));
      fireEvent.click(screen.getByRole("tab", { name: "File editor" }));
      expect((screen.getByLabelText("File contents") as HTMLTextAreaElement).value)
        .toBe("private unsaved value=true\n");
      fireEvent.click(screen.getByRole("tab", { name: "App settings" }));
      fireEvent.click(opener);
      expect(screen.getByRole("dialog", { name: "Extend DotTinker configuration" })).toBeTruthy();
    });

    it("uses imported JSON options and help without losing existing customizations", async () => {
      const original = emptyConfig();
      original.profiles.push({ id: "prior", name: "Prior", pathSuffix: ".prior", about: "", what: "", impact: "", template: "flat-equals", settings: [{ key: "size", label: "Size", description: "Prior help", example: "1", choices: [], guided: true }] });
      const updated = structuredClone(original);
      updated.formats.push({
        id: "example-json", label: "Example JSON", reference: "Example documentation", scanLabel: "Example JSON", syntax: "json",
        matches: [{ suffix: "/example-agent-settings.json" }],
        options: [{ key: "editor.enabled", label: "Enable editor", description: "Enables the editor.", example: "true", valueType: "boolean" }],
      });
      mocks.configInvoke.mockResolvedValue({ path: "/tmp/config.json", config: original });
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "export_app_config") return Promise.resolve({ baselineId: 91, config: original });
        if (command === "preview_app_config_import") return Promise.resolve({
          previewId: 92, baselineId: 91, additions: [{ kind: "format", identity: "example-json" }],
          conflicts: [], canApply: true, limitations: "Review path rules.",
        });
        if (command === "confirm_app_config_import") return Promise.resolve({ path: "/tmp/config.json", config: updated });
        if (command === "open_editor_file") return Promise.resolve({
          path: "/tmp/example-agent-settings.json", target: "/tmp/example-agent-settings.json",
          content: '{\n  "editor": {"enabled": false}\n}\n', syntax: "JSON",
        });
        if (command === "set_guided_option") return Promise.resolve('{\n  "editor": {"enabled": true}\n}\n');
        throw new Error(`Unexpected command: ${command}`);
      });
      render(<App />);
      await openDialog();
      await exportCurrentConfiguration();
      await uploadConfiguration(JSON.stringify(updated));
      await screen.findByText("format: example-json");
      fireEvent.click(screen.getByRole("button", { name: "Apply additions" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      fireEvent.click(screen.getByRole("tab", { name: "Manual path" }));
      fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/tmp/example-agent-settings.json" } });
      fireEvent.click(screen.getByRole("button", { name: "Load File" }));
      await screen.findByLabelText("File contents");
      expect((screen.getByLabelText("Configuration type") as HTMLSelectElement).value).toBe("example-json");
      expect(screen.getByRole("option", { name: "Prior" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Enable editor/ }));
      expect(screen.getByText("Enables the editor.")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Add or update setting" }));
      await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("set_guided_option", {
        kind: "example-json", key: "editor.enabled", value: "true", content: '{\n  "editor": {"enabled": false}\n}\n',
      }));
      expect((screen.getByLabelText("File contents") as HTMLTextAreaElement).value).toContain('"enabled": true');
      expect((await lookupSettingHelp("/tmp/example-agent-settings.json", '{\n  "editor": {\n    "enabled": true\n  }\n}', 2, updated))?.what).toBe("Enables the editor.");
    });
  });
  it("starts with the expanded menu and supports keyboard navigation and returning to Opening", () => {
    render(<App />);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByRole("heading", { name: "A clearer way to edit your configuration" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /File scanner/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /File editor/ })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Absolute File Path" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Manual path/ }));
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Manual path" }));
    expect(screen.getByLabelText("Absolute File Path")).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(screen.getByText("No configuration loaded yet.")).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "A clearer way to edit your configuration" }));
    fireEvent.click(screen.getByRole("button", { name: /File editor/ }));
    expect(screen.getByText("No configuration loaded yet.")).toBeTruthy();
  });

  it("keeps the manual path visible on failure and preserves edits when switching tabs", async () => {
    mocks.invoke.mockRejectedValueOnce("Cannot open file");
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/tmp/example" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    expect(await screen.findByText("Cannot open file")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Manual path" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    fireEvent.change(await screen.findByLabelText("File contents"), { target: { value: "edited\n" } });
    expect(screen.getByRole("tab", { name: "File editor" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "Manual path" }));
    expect((screen.getByRole("button", { name: "Load File" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(screen.getByRole("tabpanel")).getByText("Save or discard changes before opening a different file.")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "File editor" }));
    expect((screen.getByLabelText("File contents") as HTMLTextAreaElement).value).toBe("edited\n");
    fireEvent.click(screen.getByRole("tab", { name: "Opening" }));
    expect(screen.getByText(/Open file: .*unsaved changes/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /File editor/ }));
    expect((screen.getByLabelText("File contents") as HTMLTextAreaElement).value).toBe("edited\n");
  });

  it("opens a path when the path form is submitted", async () => {
    renderApp();
    const path = screen.getByLabelText("Absolute File Path");
    fireEvent.change(path, { target: { value: "/home/user/.config/kitty/kitty.conf" } });
    fireEvent.submit(path.closest("form")!);
    await screen.findByLabelText("File contents");
    expect(mocks.invoke).toHaveBeenCalledWith("open_editor_file", { path: "/home/user/.config/kitty/kitty.conf" });
  });

  it.each([
    ["/home/u/.config/helix/config.toml", "helix"],
    ["/home/u/.config/yazi/yazi.toml", "yazi"],
    ["/home/u/.atuin/config.toml", "atuin"],
    ["/home/u/rustfmt.toml", "rustfmt"],
    ["/home/u/.cargo/config.toml", "cargo"],
    ["/etc/systemd/journald.conf", "journald"],
    ["/etc/systemd/logind.conf", "logind"],
    ["/etc/systemd/resolved.conf", "resolved"],
    ["/etc/systemd/timesyncd.conf", "timesyncd"],
    ["/etc/systemd/coredump.conf", "coredump"],
    ["/home/u/.config/gtk-4.0/settings.ini", "gtk4"],
    ["/home/u/.config/foot/foot.ini", "foot"],
    ["/home/u/.editorconfig", "editorconfig"],
    ["/home/u/.config/mako/config", "mako"],
    ["/home/u/.config/mpv/mpv.conf", "mpv"],
  ])("recognizes %s", (path, kind) => {
    expect(detectedKind(path)).toBe(kind);
  });

  it("filters configuration types and selects one without changing file contents", async () => {
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/home/user/.config/kitty/kitty.conf" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    const source = await screen.findByLabelText("File contents");
    fireEvent.change(screen.getByLabelText("Search configuration types"), { target: { value: "yAZi" } });
    expect(screen.getByRole("option", { name: "Yazi file manager" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "MPV media player" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Configuration type"), { target: { value: "yazi" } });
    expect(screen.getByRole("button", { name: /Show hidden files/ })).toBeTruthy();
    expect((source as HTMLTextAreaElement).value).toBe("font_size 11\n");
    fireEvent.change(screen.getByLabelText("Search configuration types"), { target: { value: "not-a-format" } });
    expect(screen.getByText("No configuration types match your search.")).toBeTruthy();
    expect((screen.getByLabelText("Configuration type") as HTMLSelectElement).value).toBe("yazi");
  });

  it("stages a guided option, previews it, and preserves edits on save conflict", async () => {
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/home/user/.config/kitty/kitty.conf" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    await screen.findByLabelText("File contents");
    fireEvent.click(screen.getByRole("button", { name: /Font size \(font_size\)/ }));
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "14" } });
    fireEvent.click(screen.getByText("Add or update setting"));
    await waitFor(() => expect((screen.getByLabelText("File contents") as HTMLTextAreaElement).value).toBe("font_size 14\n"));
    expect(mocks.invoke).toHaveBeenCalledWith("set_guided_option", expect.objectContaining({ kind: "kitty", key: "font_size", value: "14", content: "font_size 11\r\n" }));
    fireEvent.click(screen.getByText("Review changes"));
    expect(screen.getByText("Before")).toBeTruthy();
    expect(screen.getByText("After")).toBeTruthy();
    fireEvent.click(screen.getByText("Confirm save"));
    await screen.findByText("File changed on disk");
    expect(mocks.invoke).toHaveBeenCalledWith("save_editor_file", { content: "font_size 14\r\n", backup: true, validate: false });
    expect((screen.getByLabelText("File contents") as HTMLTextAreaElement).value).toBe("font_size 14\n");
  });

  it("offers searchable options above the editable source and stages changes together", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "open_editor_file") return Promise.resolve({
        path: "/home/user/.config/kitty/kitty.conf", target: "/home/user/.config/kitty/kitty.conf",
        content: "font_size 11\n", syntax: null,
      });
      if (command === "set_guided_option") return Promise.resolve("font_size 15\n# manual\ncursor_shape beam\n");
      throw new Error(`Unexpected command: ${command}`);
    });
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/home/user/.config/kitty/kitty.conf" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    const source = await screen.findByLabelText("File contents");
    expect(screen.getByText("Write your own configuration").compareDocumentPosition(source) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search settings"), { target: { value: "cursor" } });
    expect(screen.queryByRole("button", { name: /Font size \(font_size\)/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Cursor shape \(cursor_shape\)/ }));
    fireEvent.change(source, { target: { value: "font_size 15\n# manual\n" } });
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "beam" } });
    fireEvent.click(screen.getByText("Add or update setting"));
    await waitFor(() => expect((source as HTMLTextAreaElement).value).toContain("cursor_shape beam"));
    expect(mocks.invoke).toHaveBeenCalledWith("set_guided_option", expect.objectContaining({
      key: "cursor_shape", value: "beam", content: "font_size 15\n# manual\n",
    }));
    fireEvent.click(screen.getByText("Review changes"));
    expect(screen.getByText(/# manual/, { selector: "pre" })).toBeTruthy();
  });

  it("shows a tooltip for a hovered setting, with a fallback for unknown ones", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "open_editor_file") return Promise.resolve({
        path: "/home/user/.config/kitty/kitty.conf", target: "/home/user/.config/kitty/kitty.conf",
        content: "font_size 11\nmystery_option 1\n", syntax: null,
      });
      if (command === "lookup_setting_doc") return Promise.resolve(null);
      throw new Error(`Unexpected command: ${command}`);
    });
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/home/user/.config/kitty/kitty.conf" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    const source = await screen.findByLabelText("File contents");
    source.getBoundingClientRect = () => ({ top: 0, left: 0, bottom: 100, right: 100, width: 100, height: 100, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.mouseMove(source, { clientX: 10, clientY: 10 });
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toContain("Font size in points");
    expect(tip.textContent).toContain("Changing it:");
    expect(tip.textContent).toContain("Accepts a number from 1 to 100.");
    expect(tip.textContent).not.toContain("proportionally");
    fireEvent.mouseMove(source, { clientX: 10, clientY: 30 });
    await waitFor(() => expect(screen.getByRole("tooltip").textContent).toContain("No description available."));
    expect(screen.getByRole("tooltip").textContent).toContain("mystery_option");
    fireEvent.mouseLeave(source);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("reports failed local documentation lookups while keeping the fallback", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.invoke.mockRejectedValueOnce("backend unavailable");
      const help = await lookupSettingHelp("/tmp/example.conf", "unknown=value", 0);
      expect(help?.what).toBeNull();
      expect(error).toHaveBeenCalledWith("Could not look up local documentation:", "backend unavailable");
    } finally {
      error.mockRestore();
    }
  });

  it("keeps the raw editor available for unsupported files", async () => {
    mocks.invoke.mockResolvedValue({ path: "/tmp/example", target: "/tmp/example", content: "custom=true\n", syntax: null });
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/tmp/example" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    const source = await screen.findByLabelText("File contents");
    expect(screen.getByText(/No options are available for this file yet/)).toBeTruthy();
    fireEvent.change(source, { target: { value: "custom=false\n" } });
    expect((source as HTMLTextAreaElement).value).toBe("custom=false\n");
  });

  it("detects GTK 3 settings and presents appearance options", async () => {
    mocks.invoke.mockResolvedValue({ path: "/home/user/.config/gtk-3.0/settings.ini", target: "/home/user/.config/gtk-3.0/settings.ini", content: "[Settings]\n", syntax: null });
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/home/user/.config/gtk-3.0/settings.ini" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    await screen.findByLabelText("File contents");
    expect((screen.getByLabelText("Configuration type") as HTMLSelectElement).value).toBe("gtk3");
    expect(screen.getByRole("button", { name: /Application theme \(gtk-theme-name\)/ })).toBeTruthy();
    expect(screen.getByText(/Desktop settings managers and applications can override/)).toBeTruthy();
  });

  it.each([
    ["/home/user/.gitconfig", "git", "Commit author name", "user.name", "Example", "[user]\nname = \"Example\"\n"],
    ["/home/user/.config/starship.toml", "starship", "Blank line before prompt", "add_newline", "false", "add_newline = false\n"],
    ["/home/user/.config/dunst/dunstrc", "dunst", "Notification width", "width", "450", "[global]\nwidth=450\n"],
  ])("detects and stages options for %s", async (path, kind, label, key, value, updated) => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "open_editor_file") return Promise.resolve({ path, target: path, content: "", syntax: null });
      if (command === "set_guided_option") return Promise.resolve(updated);
      throw new Error(`Unexpected command: ${command}`);
    });
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: path } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    const source = await screen.findByLabelText("File contents");
    expect((screen.getByLabelText("Configuration type") as HTMLSelectElement).value).toBe(kind);
    fireEvent.click(screen.getByRole("button", { name: `${label} (${key})` }));
    fireEvent.change(screen.getByLabelText("Value"), { target: { value } });
    fireEvent.click(screen.getByText("Add or update setting"));
    await waitFor(() => expect((source as HTMLTextAreaElement).value).toBe(updated));
    expect(mocks.invoke).toHaveBeenCalledWith("set_guided_option", { kind, key, value, content: "" });
  });

  describe("scanner", () => {
    async function startScan() {
      const button = screen.getByRole("button", { name: "Scan for files" }) as HTMLButtonElement;
      await waitFor(() => expect(button.disabled).toBe(false));
      fireEvent.click(button);
    }

    it("opens a scan result in the editor and retains results after switching back", async () => {
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "scan_config_files") return Promise.resolve({
          files: [{ app: "kitty", name: "kitty.conf", path: "/tmp/kitty.conf", format: "Plain text", support: "Advanced", location: "User" }],
          warnings: { inaccessible: 0, outsideBoundary: 0, nonUtf8Paths: 0, invalidXdgPaths: 0 },
          cancelled: false, limited: false, visited: 1,
        });
        if (command === "open_editor_file") return Promise.resolve({
          path: "/tmp/kitty.conf", target: "/tmp/kitty.conf", content: "font_size 11\n", syntax: null,
        });
        throw new Error(`Unexpected command: ${command}`);
      });
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: /File scanner/ }));
      await startScan();
      fireEvent.click(await screen.findByRole("button", { name: /^kitty\.conf/ }));
      await screen.findByLabelText("File contents");
      expect(screen.getByRole("tab", { name: "File editor" }).getAttribute("aria-selected")).toBe("true");
      fireEvent.click(screen.getByRole("tab", { name: "File scanner" }));
      expect(screen.getByRole("button", { name: /^kitty\.conf/ })).toBeTruthy();
      fireEvent.click(screen.getByRole("tab", { name: "File editor" }));
      fireEvent.change(screen.getByLabelText("File contents"), { target: { value: "edited\n" } });
      fireEvent.click(screen.getByRole("tab", { name: "File scanner" }));
      expect((screen.getByRole("button", { name: /^kitty\.conf/ }) as HTMLButtonElement).disabled).toBe(true);
      expect(within(screen.getByRole("tabpanel")).getByText("Save or discard changes before opening a different file.")).toBeTruthy();
      fireEvent.click(screen.getByRole("tab", { name: "File editor" }));
      expect((screen.getByLabelText("File contents") as HTMLTextAreaElement).value).toBe("edited\n");
    });

    it("invokes the registered scanner command and displays its results", async () => {
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "scan_config_files") return Promise.resolve({
          files: [{ app: "kitty", name: "kitty.conf", path: "/home/user/.config/kitty/kitty.conf", format: "Plain text", support: "Advanced", location: "User" }],
          warnings: { inaccessible: 0, outsideBoundary: 1, nonUtf8Paths: 0, invalidXdgPaths: 0 },
          cancelled: false,
          limited: false,
          visited: 1,
        });
        throw new Error(`Unexpected command: ${command}`);
      });
      renderApp();
      fireEvent.click(screen.getByRole("tab", { name: "File scanner" }));
      await startScan();
      await screen.findByRole("button", { name: /^kitty\.conf/ });
      expect(screen.getByText(/links outside scan boundaries: 1/)).toBeTruthy();
      expect(mocks.invoke).toHaveBeenCalledWith("scan_config_files", {
        scanId: expect.any(String),
        includeSystem: false,
      });
    });

    it("filters results by search and collapses groups", async () => {
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "scan_config_files") return Promise.resolve({
          files: [
            { app: "kitty", name: "kitty.conf", path: "/h/.config/kitty/kitty.conf", format: "Plain text", support: "Advanced", location: "User" },
            { app: "alacritty", name: "alacritty.toml", path: "/h/.config/alacritty/alacritty.toml", format: "TOML", support: "Advanced", location: "User" },
          ],
          warnings: { inaccessible: 0, outsideBoundary: 0, nonUtf8Paths: 0, invalidXdgPaths: 0 },
          cancelled: false,
          limited: false,
          visited: 2,
        });
        throw new Error(`Unexpected command: ${command}`);
      });
      renderApp();
      fireEvent.click(screen.getByRole("tab", { name: "File scanner" }));
      await startScan();
      await screen.findByRole("button", { name: /^kitty\.conf/ });
      fireEvent.change(screen.getByLabelText("Search scan results"), { target: { value: "alacritty" } });
      expect(screen.queryByRole("button", { name: /^kitty\.conf/ })).toBeNull();
      expect(screen.getByRole("button", { name: /^alacritty\.toml/ })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /▾ alacritty \(1\)/ }));
      expect(screen.queryByRole("button", { name: /^alacritty\.toml/ })).toBeNull();
    });

    it("shows a tooltip describing a hovered scan result file", async () => {
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "scan_config_files") return Promise.resolve({
          files: [{ app: "kitty", name: "kitty.conf", path: "/home/user/.config/kitty/kitty.conf", format: "Plain text", support: "Advanced", location: "User" }],
          warnings: { inaccessible: 0, outsideBoundary: 0, nonUtf8Paths: 0, invalidXdgPaths: 0 },
          cancelled: false, limited: false, visited: 1,
        });
        throw new Error(`Unexpected command: ${command}`);
      });
      renderApp();
      fireEvent.click(screen.getByRole("tab", { name: "File scanner" }));
      await startScan();
      const button = await screen.findByRole("button", { name: /^kitty\.conf/ });
      fireEvent.mouseEnter(button.closest("li")!);
      const tip = await screen.findByRole("tooltip");
      expect(tip.textContent).toContain("GPU-accelerated terminal emulator");
      expect(tip.textContent).toContain("App: kitty");
      expect(tip.textContent).toContain("Per-user file");
      fireEvent.mouseLeave(button.closest("li")!);
      expect(screen.queryByRole("tooltip")).toBeNull();
    });

    it("groups apps by provider and filters to fully supported formats", async () => {
      const file = (app: string, name: string, support: string) =>
        ({ app, name, path: `/h/.config/${app}/${name}`, format: "Plain text", support, location: "User" });
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "scan_config_files") return Promise.resolve({
          files: [
            file("akonadi", "a.conf", "unvalidated text"),
            file("akonadi_firstrun", "b.conf", "unvalidated text"),
            file("kitty", "kitty.conf", "guided options"),
          ],
          warnings: { inaccessible: 0, outsideBoundary: 0, nonUtf8Paths: 0, invalidXdgPaths: 0 },
          cancelled: false,
          limited: false,
          visited: 3,
        });
        throw new Error(`Unexpected command: ${command}`);
      });
      renderApp();
      fireEvent.click(screen.getByRole("tab", { name: "File scanner" }));
      await startScan();
      await screen.findByRole("button", { name: /^kitty\.conf/ });
      expect(screen.getByRole("button", { name: /akonadi \(2 apps, 2 files\)/ })).toBeTruthy();
      fireEvent.click(screen.getByLabelText(/Only fully supported formats/));
      expect(screen.queryByRole("button", { name: /a\.conf/ })).toBeNull();
      expect(screen.getByRole("button", { name: /^kitty\.conf/ })).toBeTruthy();
    });

    it("explains an outdated backend when the scanner command is missing", async () => {
      mocks.invoke.mockRejectedValue("Command scan_config_files not found");
      renderApp();
      fireEvent.click(screen.getByRole("tab", { name: "File scanner" }));
      await startScan();
      expect(await screen.findByText(/backend may be out of date/)).toBeTruthy();
    });
  });

  it("preserves CRLF on raw edits and can disable backup explicitly", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "open_editor_file") return Promise.resolve({ path: "/tmp/example", target: "/tmp/example", content: "a\r\nb\r\n" });
      if (command === "save_editor_file") return Promise.resolve({ backup: null });
      if (command === "list_editor_backups") return Promise.resolve([]);
      throw new Error(`Unexpected command: ${command}`);
    });
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/tmp/example" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    const source = await screen.findByLabelText("File contents");
    fireEvent.change(source, { target: { value: "a\nc\n" } });
    fireEvent.click(screen.getByText("Review changes"));
    fireEvent.click(screen.getByLabelText("Create a private backup before saving"));
    fireEvent.click(screen.getByText("Confirm save"));
    await screen.findByText("Configuration saved without a backup.");
    expect(mocks.invoke).toHaveBeenCalledWith("save_editor_file", { content: "a\r\nc\r\n", backup: false, validate: false });
  });

  it("shows a final-newline-only change in the preview", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "open_editor_file") return Promise.resolve({ path: "/tmp/example", target: "/tmp/example", content: "value", syntax: null });
      throw new Error(`Unexpected command: ${command}`);
    });
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/tmp/example" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    fireEvent.change(await screen.findByLabelText("File contents"), { target: { value: "value\n" } });
    fireEvent.click(screen.getByText("Review changes"));
    expect(screen.getByText("Final newline: before absent; after present.")).toBeTruthy();
  });

  it("blocks invalid JSON by default and offers an explicit raw-edit override", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "open_editor_file") return Promise.resolve({ path: "/tmp/settings.json", target: "/tmp/settings.json", content: "{}", syntax: "JSON" });
      if (command === "validate_editor_content") return Promise.reject("Invalid JSON");
      if (command === "save_editor_file") return Promise.resolve({ backup: null });
      if (command === "list_editor_backups") return Promise.resolve([]);
      throw new Error(`Unexpected command: ${command}`);
    });
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/tmp/settings.json" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    fireEvent.change(await screen.findByLabelText("File contents"), { target: { value: "{" } });
    fireEvent.click(screen.getByText("Review changes"));
    await screen.findByText("Invalid JSON");
    expect(screen.queryByText("Confirm save")).toBeNull();
    fireEvent.click(screen.getByLabelText("Validate JSON syntax before saving"));
    fireEvent.click(screen.getByText("Review changes"));
    expect(screen.getByText(/Syntax is not validated/)).toBeTruthy();
    fireEvent.click(screen.getByText("Confirm save"));
    await screen.findByText("Configuration saved without a backup.");
    expect(mocks.invoke).toHaveBeenCalledWith("save_editor_file", { content: "{", backup: true, validate: false });
  });

  it("prevents closing with unsaved edits when the user cancels", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/tmp/example" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    fireEvent.change(await screen.findByLabelText("File contents"), { target: { value: "edited\n" } });
    const preventDefault = vi.fn();
    const handler = mocks.onClose.mock.calls[0][0] as (event: { preventDefault: () => void }) => void;
    handler({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("tab", { name: "Manual path" }));
    expect((screen.getByRole("button", { name: "Load File" }) as HTMLButtonElement).disabled).toBe(true);
    confirm.mockRestore();
  });

  it("stages a session backup for review without writing it immediately", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "open_editor_file") return Promise.resolve({ path: "/tmp/example", target: "/tmp/example", content: "original\n", syntax: null });
      if (command === "save_editor_file") return Promise.resolve({ backup: "/tmp/.dottinker-backup-1" });
      if (command === "list_editor_backups") return Promise.resolve(["/tmp/.dottinker-backup-1"]);
      if (command === "read_editor_backup") return Promise.resolve("original\n");
      throw new Error(`Unexpected command: ${command}`);
    });
    renderApp();
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/tmp/example" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    fireEvent.change(await screen.findByLabelText("File contents"), { target: { value: "edited\n" } });
    fireEvent.click(screen.getByText("Review changes"));
    fireEvent.click(screen.getByText("Confirm save"));
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    await waitFor(() => expect((screen.getByLabelText("File contents") as HTMLTextAreaElement).value).toBe("original\n"));
    expect(mocks.invoke.mock.calls.filter(([command]) => command === "save_editor_file")).toHaveLength(1);
    expect(screen.getByText(/Backup loaded as staged changes/)).toBeTruthy();
  });
});
