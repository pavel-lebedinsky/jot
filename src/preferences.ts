// Loads, applies and updates the user's settings file. The file is the
// single source of truth: menu actions like Zoom In rewrite it, and editing
// it in a tab applies the changes on save.

import {
  DEFAULT_SETTINGS,
  parseSettings,
  serializeSettings,
  zoom,
  type Settings,
} from "./core/settings";
import { errorMessage } from "./core/text";
import type { Backend, Dialogs } from "./ports";

export interface SettingsTarget {
  applySettings(settings: Readonly<Settings>): void;
}

export interface PreferencesDeps {
  backend: Pick<Backend, "settingsPath" | "readFile" | "writeFile">;
  dialogs: Pick<Dialogs, "showError">;
  target: SettingsTarget;
  /** Called after this window rewrote the settings file (e.g. zoom). */
  onWritten?: () => void;
}

export class Preferences {
  private current: Settings = { ...DEFAULT_SETTINGS };
  private path: string | null = null;
  /** False while settings.json has errors: menu changes would overwrite it. */
  private fileUsable = true;

  constructor(private readonly deps: PreferencesDeps) {}

  get settings(): Readonly<Settings> {
    return this.current;
  }

  get settingsPath(): string | null {
    return this.path;
  }

  /** Reads the settings file, creating it with defaults on first run. */
  async load(): Promise<void> {
    this.deps.target.applySettings(this.current);
    try {
      this.path = await this.deps.backend.settingsPath();
    } catch (error) {
      this.report(error);
      return;
    }
    await this.reload();
  }

  /** Re-reads the settings file, e.g. after it was saved in the editor. */
  async reload(): Promise<void> {
    if (this.path === null) return;
    let text: string;
    try {
      text = (await this.deps.backend.readFile(this.path)).content;
    } catch (error) {
      if (!isNotFound(error)) {
        this.fileUsable = false;
        this.report(error);
        return;
      }
      text = serializeSettings(this.current);
      await this.write(text);
    }
    this.applyText(text);
  }

  isSettingsFile(path: string): boolean {
    return path === this.path;
  }

  zoomIn(): Promise<void> {
    return this.zoomBy(1);
  }

  zoomOut(): Promise<void> {
    return this.zoomBy(-1);
  }

  /** Changes the font size by `steps` (e.g. from Cmd + scroll wheel). */
  zoomBy(steps: number): Promise<void> {
    return this.update((settings) => zoom(settings, steps));
  }

  zoomReset(): Promise<void> {
    return this.update((settings) => ({ ...settings, fontSize: DEFAULT_SETTINGS.fontSize }));
  }

  toggleWordWrap(): Promise<void> {
    return this.update((settings) => ({ ...settings, wordWrap: !settings.wordWrap }));
  }

  /** Applies a change and saves it to the settings file. */
  async update(change: (settings: Settings) => Settings): Promise<void> {
    if (!this.fileUsable) {
      this.report("settings.json has errors; fix them first so your changes are not overwritten.");
      return;
    }
    const next = change({ ...this.current });
    if (JSON.stringify(next) === JSON.stringify(this.current)) return;
    this.current = next;
    this.deps.target.applySettings(next);
    if (await this.write(serializeSettings(next))) this.deps.onWritten?.();
  }

  private applyText(text: string): void {
    const parsed = parseSettings(text);
    if (!parsed.ok) {
      this.fileUsable = false;
      this.report(`${parsed.error}\n\nThe previous settings stay in effect.`);
      return;
    }
    this.fileUsable = true;
    this.current = parsed.settings;
    this.deps.target.applySettings(parsed.settings);
    if (parsed.warnings.length > 0) {
      this.report(`Some settings were ignored:\n• ${parsed.warnings.join("\n• ")}`);
    }
  }

  private async write(text: string): Promise<boolean> {
    if (this.path === null) return false;
    try {
      await this.deps.backend.writeFile(this.path, text);
      return true;
    } catch (error) {
      this.report(error);
      return false;
    }
  }

  private report(error: unknown): void {
    void this.deps.dialogs.showError(errorMessage(error));
  }
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "kind" in error && error.kind === "notFound"
  );
}
