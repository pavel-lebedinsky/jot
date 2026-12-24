// Choosing how a file is read and written: its encoding, or the hex editor.

import type { App } from "./app";
import { BINARY, ENCODINGS, type EncodingChoice } from "./core/encodings";
import type { Dialogs } from "./ports";
import type { PickerPort } from "./workspace";

export interface FormatsDeps {
  app: Pick<App, "activeFormat" | "reopen" | "reopenAsText" | "saveWithEncoding">;
  picker: Pick<PickerPort, "pick">;
  dialogs: Pick<Dialogs, "showError">;
}

export class Formats {
  constructor(private readonly deps: FormatsDeps) {}

  /** Reads the file again in an encoding picked from the list. */
  async reopen(): Promise<void> {
    if (!this.deps.app.activeFormat) return;
    const chosen = await this.deps.picker.pick<string>({
      placeholder: "Reopen with encoding",
      items: [
        { label: "Detect automatically", value: "" },
        { label: "Binary (hex editor)", value: BINARY },
        // A byte-order mark is found by reading, not chosen.
        ...ENCODINGS.filter((known) => !known.label.endsWith("with BOM")).map((known) => ({
          label: known.label,
          detail: known.encoding,
          filterText: `${known.label} ${known.encoding}`,
          value: known.encoding,
        })),
      ],
    });
    if (chosen !== null) await this.deps.app.reopen(chosen === "" ? undefined : chosen);
  }

  /** Saves the file in an encoding picked from the list. */
  async save(): Promise<void> {
    if (!this.deps.app.activeFormat) return;
    const chosen = await this.deps.picker.pick<EncodingChoice>({
      placeholder: "Save with encoding",
      items: ENCODINGS.map((known) => ({
        label: known.label,
        detail: known.encoding,
        filterText: `${known.label} ${known.encoding}`,
        value: known,
      })),
    });
    if (chosen) await this.deps.app.saveWithEncoding(chosen);
  }

  /** Between the hex editor and text. */
  async toggleHex(): Promise<void> {
    const format = this.deps.app.activeFormat;
    if (format) await this.show(format.encoding === BINARY ? "text" : "hex");
  }

  /** Shows the file as text or as bytes; nothing if it already is. */
  async show(view: "text" | "hex"): Promise<void> {
    const format = this.deps.app.activeFormat;
    if (!format || (format.encoding === BINARY) === (view === "hex")) return;
    if (view === "hex") await this.deps.app.reopen(BINARY);
    else await this.deps.app.reopenAsText();
  }
}
