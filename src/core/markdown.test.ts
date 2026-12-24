import { describe, expect, it } from "vitest";

import { isMarkdownFile, linkTarget, localPath, renderMarkdown, slug } from "./markdown";

describe("isMarkdownFile", () => {
  it("goes by the extension", () => {
    expect(["a.md", "B.MARKDOWN", "c.mkd"].every(isMarkdownFile)).toBe(true);
    expect(["a.txt", "md", "a.mdx.bak", null].some(isMarkdownFile)).toBe(false);
  });
});

describe("renderMarkdown", () => {
  it("renders headings with anchors, repeats numbered", () => {
    const html = renderMarkdown("# A, B & C\n## Same\n## Same\n");
    expect(html).toContain('<h1 id="a-b--c">');
    expect(html).toContain('<h2 id="same">');
    expect(html).toContain('<h2 id="same-1">');
    expect(slug("Привет мир")).toBe("привет-мир");
  });

  it("renders tables and task lists", () => {
    expect(renderMarkdown("| a |\n|---|\n| 1 |\n")).toContain("<table>");
    const tasks = renderMarkdown("- [x] done\n- [ ] not\n- plain\n");
    expect(tasks).toContain('<li class="task"><input type="checkbox" disabled checked> done');
    expect(tasks).toContain('<input type="checkbox" disabled> not');
    expect(tasks).toContain("<li>plain</li>");
  });

  it("never lets a document run anything", () => {
    const html = renderMarkdown(
      '<script>alert(1)</script>\n\n<img src=x onerror=y>\n\n[a](javascript:alert(1))\n\n![b"onload="z](q.png)',
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('"onload="');
  });

  it("leaves image loading to the view", () => {
    expect(renderMarkdown('![alt](img/a.png "T")')).toContain(
      '<img data-src="img/a.png" alt="alt" title="T">',
    );
  });
});

describe("links", () => {
  const doc = "/p/docs/guide.md";

  it("tells web, anchor and file links apart", () => {
    expect(linkTarget("https://a.b", doc)).toEqual({ kind: "web", url: "https://a.b" });
    expect(linkTarget("#two%20words", doc)).toEqual({ kind: "anchor", id: "two words" });
    expect(linkTarget("other.md#part", doc)).toEqual({ kind: "file", path: "/p/docs/other.md" });
    expect(linkTarget("file:///etc/passwd", doc)).toBeNull();
    expect(linkTarget("javascript:x", doc)).toBeNull();
  });

  it("resolves paths from the document's folder", () => {
    expect(localPath("../img/a%20b.png", doc)).toBe("/p/img/a b.png");
    expect(localPath("./x.png", doc)).toBe("/p/docs/x.png");
    expect(localPath("/abs.png", doc)).toBe("/abs.png");
    expect(localPath("x.png", "C:\\p\\a.md")).toBe("C:\\p\\x.png");
    expect(localPath("x.png", null)).toBeNull();
    expect(localPath("//host/x.png", doc)).toBeNull();
    expect(localPath("data:image/png;base64,AA", doc)).toBeNull();
  });
});
