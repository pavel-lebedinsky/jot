// A Markdown table as lines of cells. Cells keep their padding, so a change to
// one leaves the text of the others exactly as it was.

export type Align = "left" | "center" | "right" | null;

export interface Table {
  /** Header, delimiter and body lines, each cut at its `|`s. */
  lines: Row[];
}

interface Row {
  indent: string;
  open: boolean;
  cells: string[];
  close: boolean;
}

function parseRow(line: string): Row {
  const indent = /^\s*/.exec(line)?.[0] ?? "";
  const parts: string[] = [""];
  const body = line.slice(indent.length).trimEnd();
  for (let i = 0; i < body.length; i++) {
    const char = body.charAt(i);
    // An escaped character, `|` or not, stays with its backslash.
    if (char === "|") parts.push("");
    else parts.push(`${parts.pop() ?? ""}${char === "\\" ? char + body.charAt(++i) : char}`);
  }
  const open = parts.length > 1 && parts[0] === "";
  if (open) parts.shift();
  const close = parts.length > 1 && parts[parts.length - 1] === "";
  if (close) parts.pop();
  return { indent, open, cells: parts, close };
}

export const parseTable = (source: string): Table => ({ lines: source.split("\n").map(parseRow) });

export const printTable = ({ lines }: Table): string =>
  lines
    .map((row) => row.indent + (row.open ? "|" : "") + row.cells.join("|") + (row.close ? "|" : ""))
    .join("\n");

export const columnCount = (table: Table): number => table.lines[1]?.cells.length ?? 0;
/** Rows as seen: the header is row 0, the delimiter line is not one. */
export const rowCount = (table: Table): number => table.lines.length - 1;
const lineOf = (row: number) => (row === 0 ? 0 : row + 1);

export const cellText = (table: Table, row: number, column: number): string =>
  table.lines[lineOf(row)]?.cells[column]?.trim() ?? "";

export function alignOf(table: Table, column: number): Align {
  const mark = table.lines[1]?.cells[column]?.trim() ?? "";
  const left = mark.startsWith(":");
  const right = mark.endsWith(":");
  return left && right ? "center" : right ? "right" : left ? "left" : null;
}

/** What may stand in a cell: one line, with its `|`s escaped. */
export const escapeCell = (text: string): string =>
  text.replace(/\r?\n/g, " ").replace(/\\.|\|/g, (found) => (found === "|" ? "\\|" : found));

/** Outer pipes and every column, so lines can be spliced. */
function whole(table: Table): Table {
  const columns = columnCount(table);
  return {
    lines: table.lines.map((row, index) => ({
      ...row,
      open: true,
      close: true,
      cells: [
        ...row.cells,
        ...Array<string>(Math.max(0, columns - row.cells.length)).fill(index === 1 ? "---" : "  "),
      ],
    })),
  };
}

export function setCell(table: Table, row: number, column: number, text: string): Table {
  const full = table.lines[lineOf(row)]?.cells[column] === undefined ? whole(table) : table;
  const value = escapeCell(text).trim();
  return {
    lines: full.lines.map((line, index) =>
      index !== lineOf(row)
        ? line
        : {
            ...line,
            // A last cell without a closing pipe must not vanish when empty.
            close: line.close || (value === "" && column === line.cells.length - 1),
            open: line.open || (value === "" && column === 0),
            cells: line.cells.map((cell, at) => {
              if (at !== column) return cell;
              const width = cell.length;
              return ` ${value} `.padEnd(cell.trim() === value ? width : 0);
            }),
          },
    ),
  };
}

/** A new empty row, which becomes row `at` (never above the header). */
export function insertRow(table: Table, at: number): Table {
  const full = whole(table);
  const row: Row = {
    indent: full.lines[0]?.indent ?? "",
    open: true,
    close: true,
    cells: Array<string>(columnCount(table)).fill("  "),
  };
  const lines = [...full.lines];
  lines.splice(lineOf(Math.max(1, at)), 0, row);
  return { lines };
}

export function deleteRow(table: Table, row: number): Table {
  if (row === 0) return table;
  return { lines: table.lines.filter((_, index) => index !== lineOf(row)) };
}

const columns = (table: Table, change: (cells: string[], line: number) => void): Table => ({
  lines: whole(table).lines.map((row, index) => {
    const cells = [...row.cells];
    change(cells, index);
    return { ...row, cells };
  }),
});

export const insertColumn = (table: Table, at: number): Table =>
  columns(table, (cells, line) => cells.splice(at, 0, line === 1 ? " --- " : "  "));

export const deleteColumn = (table: Table, at: number): Table =>
  columnCount(table) < 2 ? table : columns(table, (cells) => cells.splice(at, 1));

export function alignColumn(table: Table, column: number, align: Align): Table {
  const mark = { left: ":--", center: ":-:", right: "--:", none: "---" }[align ?? "none"];
  return columns(table, (cells, line) => {
    if (line === 1) cells[column] = ` ${mark} `;
  });
}

export const NEW_TABLE = "| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n|  |  |";
