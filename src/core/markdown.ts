// Markdown: which files are Markdown, turning it into HTML for the preview,
// and what a link or image in it points at.

import MarkdownIt from "markdown-it";

/** How a tab shows Markdown: its text, formatted while editing, or rendered. */
export type MarkdownMode = "source" | "live" | "preview";

export function isMarkdownFile(name: string | null): boolean {
  return name !== null && /\.(md|markdown|mdown|mkd|mdwn)$/i.test(name);
}

/** A heading's anchor, as GitHub makes it: `## A, B & C` is `a-b--c`. */
export function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

// Raw HTML in a document is shown as text, never run, and markdown-it refuses
// `javascript:` and similar links.
const parser = new MarkdownIt({ html: false, linkify: true });

parser.core.ruler.push("jot", (state) => {
  const used = new Map<string, number>();
  state.tokens.forEach((token, index) => {
    const inline = state.tokens[index + 1];
    if (token.type === "heading_open" && inline) {
      const base = slug(inline.content);
      const seen = used.get(base) ?? 0;
      used.set(base, seen + 1);
      token.attrSet("id", seen === 0 ? base : `${base}-${seen}`);
    }
    if (token.type === "list_item_open") taskItem(state.tokens, index, state.Token);
  });
});

type Tokens = ReturnType<typeof parser.parse>;

/** `- [x] done` becomes a list item with a (disabled) checkbox. */
function taskItem(
  tokens: Tokens,
  index: number,
  Token: new (...args: [string, string, 0]) => Tokens[number],
): void {
  const inline = tokens[index + 2];
  const first = inline?.children?.[0];
  const marker = /^\[([ xX])\]\s+/.exec(first?.content ?? "");
  if (!inline?.children || first?.type !== "text" || !marker) return;
  first.content = first.content.slice(marker[0].length);
  const box = new Token("html_inline", "", 0);
  const checked = marker[1] === " " ? "" : " checked";
  box.content = `<input type="checkbox" disabled${checked}> `;
  inline.children.unshift(box);
  tokens[index]?.attrSet("class", "task");
}

// Images are loaded by the view (local files only), not by the webview.
parser.renderer.rules.image = (tokens, index) => {
  const token = tokens[index];
  if (!token) return "";
  const escape = parser.utils.escapeHtml;
  const src = String(token.attrGet("src") ?? "");
  const title = token.attrGet("title");
  const titled = title ? ` title="${escape(String(title))}"` : "";
  return `<img data-src="${escape(src)}" alt="${escape(token.content)}"${titled}>`;
};

/** One table cell's text: inline formatting only. */
export function renderCell(text: string): string {
  return parser.renderInline(text);
}

export function renderMarkdown(text: string): string {
  return parser.render(text);
}

export type LinkTarget =
  { kind: "web"; url: string } | { kind: "anchor"; id: string } | { kind: "file"; path: string };

/**
 * What a link in the document at `documentPath` points at; `null` for what
 * Jot does not open (other schemes, or a relative path in an unsaved tab).
 */
export function linkTarget(href: string, documentPath: string | null): LinkTarget | null {
  if (/^(https?:|mailto:)/i.test(href)) return { kind: "web", url: href };
  if (href.startsWith("#")) return { kind: "anchor", id: decode(href.slice(1)) };
  const path = localPath(href, documentPath);
  return path === null ? null : { kind: "file", path };
}

/** The file a relative (or absolute) link or image source names. */
export function localPath(href: string, documentPath: string | null): string | null {
  // A scheme, but not a Windows drive letter.
  if (/^[a-z][a-z0-9+.-]+:/i.test(href) || href.startsWith("//")) return null;
  const name = decode(href.replace(/[?#].*$/, ""));
  if (name === "") return null;
  if (/^([a-z]:[\\/]|\/)/i.test(name)) return name;
  if (documentPath === null) return null;
  return besides(documentPath, name);
}

/** `relative` resolved from the folder of the file at `path`, `.` and `..` applied. */
function besides(path: string, relative: string): string {
  const separator = path.includes("/") ? "/" : "\\";
  const parts = path.split(separator).slice(0, -1);
  for (const part of relative.split(/[\\/]/)) {
    if (part === "..") {
      if (parts.length > 1) parts.pop();
    } else if (part !== "." && part !== "") {
      parts.push(part);
    }
  }
  return parts.join(separator);
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
