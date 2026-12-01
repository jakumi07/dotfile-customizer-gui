import { describe, expect, it } from "vitest";
import { parseSettingLine } from "./settingLine";

describe("parseSettingLine", () => {
  it("parses '=' and whitespace separated settings and strips inline comments", () => {
    expect(parseSettingLine("port = 80  # web\n", 0)).toEqual({ key: "port", fullKey: "port", value: "80" });
    expect(parseSettingLine("font_size 11", 0)?.value).toBe("11");
  });
  it("tracks sections and ignores comments, blanks and headers", () => {
    const text = "# c\n\n[font]\nsize = 12\n";
    expect(parseSettingLine(text, 0)).toBeNull();
    expect(parseSettingLine(text, 1)).toBeNull();
    expect(parseSettingLine(text, 2)).toBeNull();
    expect(parseSettingLine(text, 3)?.fullKey).toBe("font.size");
  });
});
