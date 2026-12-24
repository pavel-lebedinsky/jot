// The line drawings on buttons: paths on a 16×16 grid; `svg.icon` in the
// stylesheet gives them their size and stroke.

export const GLYPHS = {
  left: "M10 3.5 5.5 8l4.5 4.5",
  right: "M6 3.5 10.5 8 6 12.5",
  down: "M3.5 6 8 10.5 12.5 6",
  plus: "M8 3v10M3 8h10",
  minus: "M3 8h10",
  close: "M4 4l8 8M12 4l-8 8",
  up: "M8 13V3M4 7l4-4 4 4",
  downward: "M8 3v10M4 9l4 4 4-4",
  indent: "M2 3h12M8 6.5h6M8 9.5h6M2 13h12M2 5.5 5 8l-3 2.5",
  outdent: "M2 3h12M8 6.5h6M8 9.5h6M2 13h12M5 5.5 2 8l3 2.5",
} as const;

export function icon(path: string): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS(namespace, "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}
