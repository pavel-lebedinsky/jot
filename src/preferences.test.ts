import { beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_SETTINGS, type Settings } from "./core/settings";
import { Preferences } from "./preferences";
import { FakeBackend, fakeDialogs, type FakeDialogs } from "./testing/fakes";

const PATH = "/config/settings.json";

describe("Preferences", () => {
  let backend: FakeBackend;
  let dialogs: FakeDialogs;
  let applied: Readonly<Settings>[];
  let preferences: Preferences;

  beforeEach(() => {
    backend = new FakeBackend();
    dialogs = fakeDialogs();
    applied = [];
    preferences = new Preferences({
      backend,
      dialogs,
      target: { applySettings: (settings) => applied.push(settings) },
    });
  });

  const fileOnDisk = () => JSON.parse(backend.files.get(PATH)?.content ?? "null") as unknown;

  it("creates the settings file with defaults on first run", async () => {
    await preferences.load();
    expect(fileOnDisk()).toEqual(DEFAULT_SETTINGS);
    expect(preferences.settings).toEqual(DEFAULT_SETTINGS);
    expect(preferences.isSettingsFile(PATH)).toBe(true);
  });

  it("applies settings from the file", async () => {
    backend.touch(PATH, '{ "fontSize": 18, "theme": "dark" }');
    await preferences.load();
    expect(applied.at(-1)).toMatchObject({ fontSize: 18, theme: "dark", tabSize: 4 });
    expect(dialogs.showError).not.toHaveBeenCalled();
  });

  it("reports ignored settings", async () => {
    backend.touch(PATH, '{ "fontSize": "big" }');
    await preferences.load();
    expect(dialogs.showError).toHaveBeenCalledWith(expect.stringContaining('"fontSize" must be'));
    expect(preferences.settings.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
  });

  it("zooms and toggles word wrap, saving to the file", async () => {
    await preferences.load();
    await preferences.zoomIn();
    await preferences.zoomIn();
    await preferences.toggleWordWrap();
    expect(fileOnDisk()).toMatchObject({ fontSize: 16, wordWrap: true });

    await preferences.zoomReset();
    expect(fileOnDisk()).toMatchObject({ fontSize: DEFAULT_SETTINGS.fontSize });
  });

  it("zooms by several steps at once, within limits", async () => {
    await preferences.load();
    await preferences.zoomBy(3);
    expect(fileOnDisk()).toMatchObject({ fontSize: 17 });
    await preferences.zoomBy(-100);
    expect(fileOnDisk()).toMatchObject({ fontSize: 8 });
  });

  it("picks up edits after the file is saved", async () => {
    await preferences.load();
    backend.touch(PATH, '{ "lineNumbers": false }');
    await preferences.reload();
    expect(preferences.settings.lineNumbers).toBe(false);
  });

  it("keeps the previous settings and protects a broken file", async () => {
    backend.touch(PATH, '{ "fontSize": 20 }');
    await preferences.load();
    backend.touch(PATH, '{ "fontSize": 22, oops');
    await preferences.reload();

    expect(preferences.settings.fontSize).toBe(20);
    expect(dialogs.showError).toHaveBeenLastCalledWith(expect.stringContaining("not valid JSON"));

    await preferences.zoomIn();
    expect(backend.files.get(PATH)?.content).toBe('{ "fontSize": 22, oops');
    expect(dialogs.showError).toHaveBeenLastCalledWith(expect.stringContaining("fix them first"));
  });
});
