import { describe, expect, it } from "vitest";

import { hexByte, parseHex, parseOffset, printable, searchBytes, toBytes, utf8 } from "./hex";

describe("bytes in the hex editor", () => {
  it("shows them", () => {
    expect([0, 10, 255].map(hexByte)).toEqual(["00", "0A", "FF"]);
    expect([0x41, 0, 0x7f, 0xe9].map(printable)).toEqual(["A", ".", ".", "é"]);
  });

  it("reads hex, text and offsets", () => {
    expect(toBytes(parseHex("de AD beef") ?? "")).toEqual([0xde, 0xad, 0xbe, 0xef]);
    expect(parseHex("abc")).toBeNull();
    expect(toBytes(utf8("é"))).toEqual([0xc3, 0xa9]);
    expect(searchBytes('"AB"')).toBe("AB");
    expect(searchBytes("41 42")).toBe("AB");
    expect(searchBytes("hello")).toBe("hello");
    expect([parseOffset("31"), parseOffset("0x1F"), parseOffset("1fh")]).toEqual([31, 31, 31]);
    expect(parseOffset("x")).toBeNull();
  });
});
