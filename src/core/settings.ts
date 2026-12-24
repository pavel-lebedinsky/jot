// User settings, stored as JSON in the app's config folder and editable in
// Jot itself (Settings… opens the file in a tab).

import { KEYMAP_NAMES, type KeymapName, resolveKeymap } from "./keymaps";

export type ThemeSetting = "system" | "light" | "dark";

export interface Settings {
  /** Editor font size in pixels. */
  fontSize: number;
  /** CSS font-family; empty uses the platform's monospace font. */
  fontFamily: string;
  lineHeight: number;
  wordWrap: boolean;
  tabSize: number;
  /** Indent with spaces (true) or tab characters (false). */
  insertSpaces: boolean;
  lineNumbers: boolean;
  /** A small picture of the whole file beside the editor. */
  minimap: boolean;
  theme: ThemeSetting;
  /** The preset of keyboard shortcuts. */
  keymap: KeymapName;
  /** The user's own shortcuts on top of it: command id to keys. */
  keys: Readonly<Record<string, string>>;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  fontSize: 14,
  fontFamily: "",
  lineHeight: 1.5,
  wordWrap: false,
  tabSize: 4,
  insertSpaces: true,
  lineNumbers: true,
  minimap: true,
  theme: "system",
  keymap: "default",
  keys: {},
};

export const FONT_SIZE_LIMITS = { min: 8, max: 40 } as const;

type Validator<K extends keyof Settings> = (value: unknown) => value is Settings[K];

const isNumberIn =
  (min: number, max: number) =>
  (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
const isString = (value: unknown): value is string => typeof value === "string";

const VALIDATORS: { [K in keyof Settings]: [Validator<K>, string] } = {
  fontSize: [
    isNumberIn(FONT_SIZE_LIMITS.min, FONT_SIZE_LIMITS.max),
    `a number from ${FONT_SIZE_LIMITS.min} to ${FONT_SIZE_LIMITS.max}`,
  ],
  fontFamily: [isString, "a string"],
  lineHeight: [isNumberIn(1, 3), "a number from 1 to 3"],
  wordWrap: [isBoolean, "true or false"],
  tabSize: [
    (value: unknown): value is number =>
      typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 16,
    "a whole number from 1 to 16",
  ],
  insertSpaces: [isBoolean, "true or false"],
  lineNumbers: [isBoolean, "true or false"],
  minimap: [isBoolean, "true or false"],
  theme: [
    (value: unknown): value is ThemeSetting =>
      value === "system" || value === "light" || value === "dark",
    '"system", "light" or "dark"',
  ],
  keymap: [
    (value: unknown): value is KeymapName => KEYMAP_NAMES.includes(value as KeymapName),
    KEYMAP_NAMES.map((name) => `"${name}"`).join(", "),
  ],
  keys: [
    (value: unknown): value is Record<string, string> =>
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      Object.values(value).every(isString),
    'an object such as {"save": "Cmd+S"}',
  ],
};

export type ParsedSettings =
  { ok: true; settings: Settings; warnings: string[] } | { ok: false; error: string };

/**
 * Reads a settings file. Missing keys take their defaults; invalid values
 * and unknown keys produce warnings but never stop the editor.
 */
export function parseSettings(text: string): ParsedSettings {
  let raw: unknown;
  try {
    raw = text.trim() === "" ? {} : JSON.parse(text);
  } catch (error) {
    return { ok: false, error: `settings.json is not valid JSON: ${String(error)}` };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "settings.json must contain a JSON object" };
  }

  const settings: Settings = { ...DEFAULT_SETTINGS };
  const warnings: string[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (!(key in VALIDATORS)) {
      warnings.push(`unknown setting "${key}"`);
      continue;
    }
    const name = key as keyof Settings;
    const [isValid, expected] = VALIDATORS[name];
    if (isValid(value)) {
      (settings as Record<keyof Settings, unknown>)[name] = value;
    } else {
      warnings.push(
        `"${key}" must be ${expected}; using ${JSON.stringify(DEFAULT_SETTINGS[name])}`,
      );
    }
  }
  warnings.push(...resolveKeymap(settings.keymap, settings.keys).warnings);
  return { ok: true, settings, warnings };
}

export function serializeSettings(settings: Settings): string {
  return JSON.stringify(settings, null, 2) + "\n";
}
