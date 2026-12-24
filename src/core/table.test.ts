import { describe, expect, it } from "vitest";

import {
  alignColumn,
  alignOf,
  cellText,
  columnCount,
  deleteColumn,
  deleteRow,
  insertColumn,
  insertRow,
  parseTable,
  printTable,
  rowCount,
  setCell,
} from "./table";

const source = "| a   | b |\n|:----|--:|\n| 1\\|2 | c |";
const table = parseTable(source);

describe("a Markdown table", () => {
  it("is read and written back exactly", () => {
    expect(printTable(table)).toBe(source);
    expect(printTable(parseTable("a|b\n-|-\n1|2"))).toBe("a|b\n-|-\n1|2");
    expect([rowCount(table), columnCount(table)]).toEqual([2, 2]);
    expect(cellText(table, 1, 0)).toBe("1\\|2");
    expect([alignOf(table, 0), alignOf(table, 1)]).toEqual(["left", "right"]);
  });

  it("changes one cell and nothing else", () => {
    expect(printTable(setCell(table, 1, 1, "x|y"))).toBe(
      "| a   | b |\n|:----|--:|\n| 1\\|2 | x\\|y |",
    );
    expect(printTable(setCell(table, 0, 0, "a"))).toBe(source);
    const bare = setCell(parseTable("a|b\n-|-\n1|2"), 1, 1, "");
    expect(columnCount(parseTable(printTable(bare)))).toBe(2);
    expect(cellText(parseTable(printTable(bare)), 1, 1)).toBe("");
  });

  it("gains and loses rows, but keeps its header", () => {
    expect(printTable(insertRow(table, 0)).split("\n")[2]).toBe("|  |  |");
    expect(rowCount(insertRow(table, 2))).toBe(3);
    expect(rowCount(deleteRow(table, 1))).toBe(1);
    expect(deleteRow(table, 0)).toBe(table);
  });

  it("gains, loses and aligns columns", () => {
    expect(printTable(insertColumn(table, 1))).toBe(
      "| a   |  | b |\n|:----| --- |--:|\n| 1\\|2 |  | c |",
    );
    expect(printTable(deleteColumn(table, 0))).toBe("| b |\n|--:|\n| c |");
    expect(alignOf(alignColumn(table, 1, "center"), 1)).toBe("center");
  });
});
