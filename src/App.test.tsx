// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), onClose: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onCloseRequested: mocks.onClose }),
}));

beforeEach(() => {
  mocks.invoke.mockReset();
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

describe("editor workflow", () => {
  it("stages a guided option, previews it, and preserves edits on save conflict", async () => {
    render(<App />);
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/home/user/.config/kitty/kitty.conf" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    await screen.findByLabelText("File contents");
    fireEvent.change(screen.getByLabelText("Setting"), { target: { value: "font_size" } });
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

  describe("scanner", () => {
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
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: "Scan for files" }));
      await screen.findByRole("button", { name: /kitty\.conf/ });
      expect(screen.getByText(/links outside scan boundaries: 1/)).toBeTruthy();
      expect(mocks.invoke).toHaveBeenCalledWith("scan_config_files", {
        scanId: expect.any(String),
        includeSystem: false,
      });
    });

    it("explains an outdated backend when the scanner command is missing", async () => {
      mocks.invoke.mockRejectedValue("Command scan_config_files not found");
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: "Scan for files" }));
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
    render(<App />);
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
    render(<App />);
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
    render(<App />);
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
    render(<App />);
    fireEvent.change(screen.getByLabelText("Absolute File Path"), { target: { value: "/tmp/example" } });
    fireEvent.click(screen.getByRole("button", { name: "Load File" }));
    fireEvent.change(await screen.findByLabelText("File contents"), { target: { value: "edited\n" } });
    const preventDefault = vi.fn();
    const handler = mocks.onClose.mock.calls[0][0] as (event: { preventDefault: () => void }) => void;
    handler({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect((screen.getByRole("button", { name: "Load File" }) as HTMLButtonElement).disabled).toBe(true);
    confirm.mockRestore();
  });

  it("stages a session backup for review without writing it immediately", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "open_editor_file") return Promise.resolve({ path: "/tmp/example", target: "/tmp/example", content: "original\n", syntax: null });
      if (command === "save_editor_file") return Promise.resolve({ backup: "/tmp/.dotfile-customizer-backup-1" });
      if (command === "list_editor_backups") return Promise.resolve(["/tmp/.dotfile-customizer-backup-1"]);
      if (command === "read_editor_backup") return Promise.resolve("original\n");
      throw new Error(`Unexpected command: ${command}`);
    });
    render(<App />);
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
