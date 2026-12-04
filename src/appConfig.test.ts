import { describe, expect, it } from "vitest";
import { emptyConfig, validateImportUpload } from "./appConfig";

describe("validateImportUpload", () => {
  it("accepts complete version-2 input and rejects regexes JavaScript cannot use", () => {
    const config = emptyConfig();
    expect(() => validateImportUpload(JSON.stringify(config))).not.toThrow();
    config.fileHelp.push({
      pattern: "[",
      app: "Invalid regex",
      about: "",
      what: "",
      impact: "",
    });
    expect(() => validateImportUpload(JSON.stringify(config))).toThrow("Invalid file-help pattern");
  });

  it("rejects malformed, incomplete, and oversized uploads before invoking Rust", () => {
    expect(() => validateImportUpload("{")).toThrow("Invalid JSON");
    expect(() => validateImportUpload(JSON.stringify({ version: 2 }))).toThrow("complete version-2");
    expect(() => validateImportUpload(" ".repeat(2 * 1024 * 1024 + 1))).toThrow("2 MiB");
  });
});
