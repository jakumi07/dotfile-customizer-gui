import { describe, expect, it } from "vitest";
import { describeFile } from "./fileHelp";
import { fileRules } from "./fileCatalog";
import { emptyConfig, profileForPath } from "./appConfig";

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
  it("uses configured overrides and the most specific custom path suffix", () => {
    const config = emptyConfig();
    const rule = fileRules.find(([pattern]) => pattern.test("/home/u/.bashrc"))!;
    const index = config.fileHelp.findIndex((entry) => entry.pattern === rule[0].source);
    config.fileHelp[index] = { pattern: rule[0].source, app: "Custom bash", about: "Custom about", what: "Custom file", impact: "Custom impact" };
    expect(describeFile(file("/home/u/.bashrc"), config).what).toBe("Custom file");
    config.extensionHelp.find((entry) => entry.extension === "yaml")!.description = "My YAML help.";
    expect(describeFile(file("/home/u/unknown/settings.yaml"), config).what).toContain("My YAML help.");
    config.profiles.push(
      { id: "manual", name: "Manual", pathSuffix: "", about: "", what: "Manual", impact: "", template: "none", settings: [] },
      { id: "general", name: "General", pathSuffix: ".conf", about: "", what: "General", impact: "", template: "none", settings: [] },
      { id: "specific", name: "Specific", pathSuffix: "/app/test.conf", about: "", what: "Specific", impact: "", template: "none", settings: [] },
    );
    expect(describeFile(file("/home/u/app/test.conf"), config).what).toBe("Specific");
    expect(profileForPath(config, "/home/u/unmatched")).toBeUndefined();
  });
});
