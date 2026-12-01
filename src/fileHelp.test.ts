import { describe, expect, it } from "vitest";
import { describeFile } from "./fileHelp";

const file = (path: string, app = "x", location = "User") => ({ app, name: path.split("/").pop()!, path, format: "Unknown", support: "unvalidated text", location });

describe("describeFile", () => {
  it("describes common distro files and flags system scope", () => {
    const help = describeFile(file("/etc/ssh/sshd_config", "ssh", "System"));
    expect(help.app).toBe("OpenSSH server");
    expect(help.about).toContain("OpenSSH");
    expect(help.impact).toContain("lock you out");
    expect(help.impact).toContain("System-wide file");
  });
  it("matches dotfiles and falls back to a guess for unknown files", () => {
    expect(describeFile(file("/home/u/.bashrc", "bash")).app).toBe("Bash");
    const unknown = describeFile(file("/home/u/.config/foo/settings.yaml", "foo"));
    expect(unknown.about).toBeNull();
    expect(unknown.what).toContain("YAML");
    expect(unknown.impact).toContain("Per-user file");
  });
});
