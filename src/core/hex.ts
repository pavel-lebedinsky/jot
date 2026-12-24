// Bytes as the hex editor shows and reads them. A byte is one character of the
// document, U+0000–U+00FF.

export const ROW = 16;

export const hexByte = (byte: number): string => byte.toString(16).toUpperCase().padStart(2, "0");

/** The character shown beside the hex; a dot for what has none. */
export const printable = (byte: number): string =>
  (byte >= 0x20 && byte < 0x7f) || (byte >= 0xa1 && byte !== 0xad)
    ? String.fromCharCode(byte)
    : ".";

export const toBytes = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));
export const fromBytes = (bytes: number[]): string => String.fromCharCode(...bytes);

/** Typed text as the bytes it is in UTF-8, one character each. */
export const utf8 = (text: string): string =>
  Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join("");

/** `DE AD be ef` or `deadbeef` as bytes; `null` if it is not all pairs of hex digits. */
export function parseHex(text: string): string | null {
  const digits = text.replace(/\s+/g, "");
  if (digits === "" || digits.length % 2 !== 0 || /[^0-9a-f]/i.test(digits)) return null;
  return fromBytes((digits.match(/../g) ?? []).map((pair) => parseInt(pair, 16)));
}

/** What to search for: hex pairs, or else text (in quotes if it looks like hex). */
export function searchBytes(query: string): string {
  const quoted = /^"(.*)"$/.exec(query);
  if (quoted) return utf8(quoted[1] ?? "");
  return parseHex(query) ?? utf8(query);
}

/** `31`, `0x1F` or `1Fh` as an offset. */
export function parseOffset(text: string): number | null {
  const value = text.trim();
  const hex = /^(?:0x([0-9a-f]+)|([0-9a-f]+)h)$/i.exec(value);
  if (hex) return parseInt(hex[1] ?? hex[2] ?? "", 16);
  return /^\d+$/.test(value) ? parseInt(value, 10) : null;
}
