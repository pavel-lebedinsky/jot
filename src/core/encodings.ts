// The encodings a file can be opened and saved in. The names are those the
// backend uses (`src-tauri/src/encoding.rs`).

export const UTF_8 = "UTF-8";
/** Not text: the file is edited as bytes, one character standing for each. */
export const BINARY = "binary";

export interface TextFormat {
  encoding: string;
  /** The file starts with a byte-order mark. */
  bom: boolean;
}

export const PLAIN: TextFormat = { encoding: UTF_8, bom: false };

export interface EncodingChoice extends TextFormat {
  label: string;
}

const choice = (encoding: string, label: string, bom = false): EncodingChoice => ({
  encoding,
  label,
  bom,
});

export const ENCODINGS: readonly EncodingChoice[] = [
  choice(UTF_8, "UTF-8"),
  choice(UTF_8, "UTF-8 with BOM", true),
  choice("UTF-16LE", "UTF-16 LE", true),
  choice("UTF-16BE", "UTF-16 BE", true),
  choice("UTF-32LE", "UTF-32 LE", true),
  choice("UTF-32BE", "UTF-32 BE", true),
  choice("windows-1252", "Western (Windows 1252)"),
  choice("ISO-8859-15", "Western (ISO 8859-15)"),
  choice("macintosh", "Western (Mac Roman)"),
  choice("IBM437", "DOS (CP437)"),
  choice("IBM850", "DOS Western (CP850)"),
  choice("windows-1250", "Central European (Windows 1250)"),
  choice("ISO-8859-2", "Central European (ISO 8859-2)"),
  choice("IBM852", "DOS Central European (CP852)"),
  choice("windows-1251", "Cyrillic (Windows 1251)"),
  choice("KOI8-R", "Cyrillic (KOI8-R)"),
  choice("KOI8-U", "Cyrillic (KOI8-U)"),
  choice("ISO-8859-5", "Cyrillic (ISO 8859-5)"),
  choice("IBM866", "DOS Cyrillic (CP866)"),
  choice("IBM855", "DOS Cyrillic (CP855)"),
  choice("x-mac-cyrillic", "Cyrillic (Mac)"),
  choice("windows-1253", "Greek (Windows 1253)"),
  choice("ISO-8859-7", "Greek (ISO 8859-7)"),
  choice("IBM737", "DOS Greek (CP737)"),
  choice("windows-1254", "Turkish (Windows 1254)"),
  choice("IBM857", "DOS Turkish (CP857)"),
  choice("windows-1255", "Hebrew (Windows 1255)"),
  choice("ISO-8859-8", "Hebrew (ISO 8859-8)"),
  choice("windows-1256", "Arabic (Windows 1256)"),
  choice("ISO-8859-6", "Arabic (ISO 8859-6)"),
  choice("windows-1257", "Baltic (Windows 1257)"),
  choice("ISO-8859-4", "Baltic (ISO 8859-4)"),
  choice("ISO-8859-13", "Baltic (ISO 8859-13)"),
  choice("windows-1258", "Vietnamese (Windows 1258)"),
  choice("windows-874", "Thai (Windows 874)"),
  choice("IBM865", "DOS Nordic (CP865)"),
  choice("ISO-8859-3", "South European (ISO 8859-3)"),
  choice("ISO-8859-10", "Nordic (ISO 8859-10)"),
  choice("ISO-8859-14", "Celtic (ISO 8859-14)"),
  choice("ISO-8859-16", "South-Eastern European (ISO 8859-16)"),
  choice("Shift_JIS", "Japanese (Shift JIS)"),
  choice("EUC-JP", "Japanese (EUC-JP)"),
  choice("ISO-2022-JP", "Japanese (ISO-2022-JP)"),
  choice("GBK", "Chinese Simplified (GBK)"),
  choice("gb18030", "Chinese Simplified (GB 18030)"),
  choice("Big5", "Chinese Traditional (Big5)"),
  choice("EUC-KR", "Korean (EUC-KR)"),
];

/** What the status bar calls a format. */
export function formatLabel({ encoding, bom }: TextFormat): string {
  if (encoding === BINARY) return "Binary";
  if (encoding === UTF_8) return bom ? "UTF-8 BOM" : "UTF-8";
  return ENCODINGS.find((known) => known.encoding === encoding)?.label ?? encoding;
}
