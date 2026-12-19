// Icons for the file tree: folders, files by type, and the expand chevron.
// Drawn as inline SVG with `currentColor`, so the colors come from CSS
// variables that each theme defines (`--icon-*`).

import { fileIcon, type IconShape } from "../core/fileicons";

/** A page with a folded corner, the base of every file icon. */
const PAGE =
  '<path d="M4 1.5h5.5L13 5v9.5H4z" fill="var(--icon-page)" stroke="currentColor"/><path d="M9.5 1.5V5H13" stroke="currentColor"/>';

/** What is drawn on the page for each kind of file. Static markup only. */
const MARKS: Record<IconShape, string> = {
  code: '<path d="M7 8 5.5 9.75 7 11.5M10 8l1.5 1.75L10 11.5" stroke="currentColor"/>',
  markup: '<path d="M6.5 8.5 5.5 10l1 1.5m4-3 1 1.5-1 1.5M9.25 8l-1.5 4" stroke="currentColor"/>',
  data: '<path d="M7 7.5c-.8 0-.8.5-.8 1.3s-.5 1.2-.9 1.2c.4 0 .9.4.9 1.2s0 1.3.8 1.3m3-5c.8 0 .8.5.8 1.3s.5 1.2.9 1.2c-.4 0-.9.4-.9 1.2s0 1.3-.8 1.3" stroke="currentColor"/>',
  text: '<path d="M6 8h5M6 10h5M6 12h3" stroke="currentColor"/>',
  image:
    '<circle cx="7" cy="8" r="1" fill="currentColor"/><path d="m5.5 13 2.5-3 1.5 1.5 1-1 1.5 2.5z" fill="currentColor"/>',
  archive:
    '<path d="M8.5 2v2m0 1v2m0 1v2" stroke="currentColor"/><rect x="7.5" y="10" width="2" height="2.5" rx=".5" stroke="currentColor"/>',
  config:
    '<circle cx="8.5" cy="10" r="1.4" stroke="currentColor"/><path d="M8.5 7v1.2m0 3.6V13m3-3h-1.2m-3.6 0H5.5" stroke="currentColor"/>',
  file: "",
};

function svg(content: string, size = 16): string {
  return `<svg viewBox="0 0 16 16" width="${size}" height="${size}" fill="none" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${content}</svg>`;
}

export function fileIconElement(name: string): HTMLElement {
  const { shape, color } = fileIcon(name);
  const icon = document.createElement("span");
  icon.className = `tree-icon icon-${color}`;
  icon.innerHTML = svg(PAGE + MARKS[shape]);
  return icon;
}

export function folderIconElement(open: boolean): HTMLElement {
  const icon = document.createElement("span");
  icon.className = "tree-icon icon-folder";
  icon.innerHTML = svg(
    open
      ? '<path d="M1.5 4V3a1 1 0 0 1 1-1h3.2l1.5 1.5h5.3a1 1 0 0 1 1 1V6" stroke="currentColor"/><path d="M1.5 13.5 3 6.5h12l-1.5 7z" fill="currentColor" fill-opacity=".35" stroke="currentColor"/><path d="M1.5 4v9.5" stroke="currentColor"/>'
      : '<path d="M1.5 3a1 1 0 0 1 1-1h3.2l1.5 1.5h6.3a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill="currentColor" fill-opacity=".35" stroke="currentColor"/>',
  );
  return icon;
}

/** The expand/collapse arrow of a folder row; files get an empty spacer of the same size. */
export function chevronElement(state: "open" | "closed" | "none"): HTMLElement {
  const chevron = document.createElement("span");
  chevron.className = `tree-chevron${state === "open" ? " open" : ""}`;
  if (state !== "none") {
    chevron.innerHTML = svg('<path d="m6 4 4 4-4 4" stroke="currentColor" stroke-width="1.6"/>');
  }
  return chevron;
}
