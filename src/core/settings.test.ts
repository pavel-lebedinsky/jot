import { describe, expect, it } from "vitest";

import { DEFAULT_SETTINGS, parseSettings, serializeSettings, zoom } from "./settings";

describe("parseSettings", () => {
  it("fills in defaults for an empty file or object", () => {
    expect(parseSettings("")).toEqual({ ok: true, settings: DEFAULT_SETTINGS, warnings: [] });
    expect(parseSettings("{}")).toEqual({ ok: true, settings: DEFAULT_SETTINGS, warnings: [] });
  });

  it("reads valid values", () => {
    const result = parseSettings('{ "fontSize": 18, "wordWrap": true, "theme": "dark" }');
    expect(result).toMatchObject({
      ok: true,
      settings: { fontSize: 18, wordWrap: true, theme: "dark", tabSize: 4 },
      warnings: [],
    });
  });

  it("warns about invalid values and unknown keys but keeps going", () => {
    const result = parseSettings('{ "fontSize": 200, "tabSize": 2.5, "colour": "red" }');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.settings.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
    expect(result.settings.tabSize).toBe(DEFAULT_SETTINGS.tabSize);
    expect(result.warnings).toEqual([
      '"fontSize" must be a number from 8 to 40; using 14',
      '"tabSize" must be a whole number from 1 to 16; using 4',
      'unknown setting "colour"',
    ]);
  });

  it("rejects text that is not a JSON object", () => {
    expect(parseSettings("{ fontSize: 12 ").ok).toBe(false);
    expect(parseSettings("[1, 2]")).toEqual({
      ok: false,
      error: "settings.json must contain a JSON object",
    });
  });

  it("round-trips through serializeSettings", () => {
    const settings = { ...DEFAULT_SETTINGS, fontSize: 20, theme: "light" as const };
    expect(parseSettings(serializeSettings(settings))).toEqual({
      ok: true,
      settings,
      warnings: [],
    });
  });
});

describe("zoom", () => {
  it("changes the font size within limits", () => {
    expect(zoom(DEFAULT_SETTINGS, 1).fontSize).toBe(15);
    expect(zoom({ ...DEFAULT_SETTINGS, fontSize: 40 }, 1).fontSize).toBe(40);
    expect(zoom({ ...DEFAULT_SETTINGS, fontSize: 8 }, -1).fontSize).toBe(8);
  });
});
