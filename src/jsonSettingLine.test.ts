import { describe, expect, it } from "vitest";
import { jsonSettingLines } from "./jsonSettingLine";
import { lookupSettingHelp } from "./settingHelp";
import { emptyConfig } from "./appConfig";
import { detectedKind } from "./GuidedPanel";

describe("JSON setting help", () => {
  const content = `{
  "name": "root",
  "editor": {
    "name": "nested",
    "escaped": "a \\"quote\\""
  },
  "items": [{"name": "array"}],
  "name.with.dot": "literal"
}`;
  it("uses full paths and ignores arrays and dotted names", async () => {
    const config = emptyConfig();
    config.formats.push({ id: "json-test", label: "JSON", scanLabel: "JSON", reference: "", syntax: "json",
      matches: [{ suffix: "claude.json" }], options: [
        { key: "name", label: "Root", description: "Root help", example: "root", valueType: "string" },
        { key: "editor.name", label: "Nested", description: "Nested help", example: "nested", valueType: "string" },
      ] });
    expect((await lookupSettingHelp("/tmp/claude.json", content, 1, config))?.what).toBe("Root help");
    expect((await lookupSettingHelp("/tmp/claude.json", content, 3, config))?.what).toBe("Nested help");
    expect(detectedKind("/tmp/claude.json", config)).toBe("json-test");
    expect(await lookupSettingHelp("/tmp/claude.json", content, 6, config)).toBeNull();
    expect(await lookupSettingHelp("/tmp/claude.json", content, 7, config)).toBeNull();
    expect(jsonSettingLines(content).get(4)?.value).toBe('"a \\"quote\\""');
    config.profiles.push({ id: "override", pathSuffix: "claude.json", name: "Override", about: "", what: "", impact: "", template: "none", settings: [] });
    expect(await lookupSettingHelp("/tmp/claude.json", content, 3, config)).toBeNull();
  });
  it("omits malformed, duplicate-key and ambiguous same-line content", () => {
    expect(jsonSettingLines('{"a": 1, "a": 2}').size).toBe(0);
    expect(jsonSettingLines('{"a":').size).toBe(0);
    expect(jsonSettingLines('{"a": 1, "b": 2}').size).toBe(0);
    expect(jsonSettingLines('{"a": [{"b":1,"b":2}]}').size).toBe(0);
  });
});
