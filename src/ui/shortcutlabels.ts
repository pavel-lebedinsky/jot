// Puts the keymap's shortcuts into tooltips and hints.

import { isCommandId } from "../commands";
import { shortcutLabel } from "../core/keymaps";

/**
 * `data-shortcut="command"` adds the keys to an element's tooltip;
 * `data-shortcut-text="command"` makes them its text.
 */
export function labelShortcuts(root: ParentNode): void {
  for (const element of root.querySelectorAll<HTMLElement>("[data-shortcut]")) {
    const id = element.dataset.shortcut;
    if (!isCommandId(id)) continue;
    const base = (element.dataset.label ??= element.title);
    const keys = shortcutLabel(id);
    element.title = keys ? `${base} (${keys})` : base;
  }
  for (const element of root.querySelectorAll<HTMLElement>("[data-shortcut-text]")) {
    const id = element.dataset.shortcutText;
    if (isCommandId(id)) element.textContent = shortcutLabel(id);
  }
}
