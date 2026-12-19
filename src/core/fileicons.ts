// Which icon a file gets in the file tree, from its name.

/** The icon's shape. */
export type IconShape =
  "code" | "markup" | "data" | "text" | "image" | "archive" | "config" | "file";

/** The icon's color, a CSS variable `--icon-<color>` defined for each theme. */
export type IconColor = "blue" | "yellow" | "orange" | "red" | "green" | "purple" | "cyan" | "gray";

export interface FileIcon {
  shape: IconShape;
  color: IconColor;
}

const BY_EXTENSION: Record<string, FileIcon> = {};

function add(extensions: string, shape: IconShape, color: IconColor): void {
  for (const extension of extensions.split(" ")) BY_EXTENSION[extension] = { shape, color };
}

add("ts tsx mts cts", "code", "blue");
add("js jsx mjs cjs", "code", "yellow");
add("rs", "code", "orange");
add("py pyi", "code", "blue");
add("go", "code", "cyan");
add("java kt kts scala groovy gradle", "code", "red");
add("c h cc cpp cxx hpp hh m mm", "code", "purple");
add("cs fs vb", "code", "green");
add("swift", "code", "orange");
add("rb erb", "code", "red");
add("php", "code", "purple");
add("lua dart ex exs erl hs clj elm zig nim r jl pl", "code", "cyan");
add("sh bash zsh fish ps1 bat cmd", "code", "green");
add("sql", "code", "yellow");
add("html htm xhtml vue svelte astro", "markup", "orange");
add("xml xsl xsd plist", "markup", "orange");
add("css scss sass less styl", "markup", "purple");
add("json jsonc json5 ndjson", "data", "yellow");
add("yaml yml toml ini cfg conf properties env", "data", "gray");
add("csv tsv", "data", "green");
add("lock", "config", "gray");
add("md markdown mdx rst adoc tex", "text", "blue");
add("txt text log", "text", "gray");
add("pdf", "text", "red");
add("png jpg jpeg gif webp bmp ico icns tiff heic avif", "image", "purple");
add("svg", "image", "orange");
add("zip gz tgz bz2 xz 7z rar tar dmg pkg jar war deb rpm", "archive", "gray");

/** Files known by their whole name. */
const BY_NAME: Record<string, FileIcon> = {
  dockerfile: { shape: "config", color: "blue" },
  makefile: { shape: "config", color: "orange" },
  license: { shape: "text", color: "yellow" },
  readme: { shape: "text", color: "blue" },
  "cargo.toml": { shape: "config", color: "orange" },
  "package.json": { shape: "config", color: "green" },
  "tsconfig.json": { shape: "config", color: "blue" },
};

export function fileIcon(name: string): FileIcon {
  const lower = name.toLowerCase();
  const known = BY_NAME[lower];
  if (known) return known;
  // Dotfiles such as .gitignore or .editorconfig are configuration.
  if (lower.startsWith(".") && !lower.slice(1).includes("."))
    return { shape: "config", color: "gray" };
  const dot = lower.lastIndexOf(".");
  const extension = dot > 0 ? lower.slice(dot + 1) : "";
  return BY_EXTENSION[extension] ?? { shape: "file", color: "gray" };
}
