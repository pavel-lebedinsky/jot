import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./app";
import { Markdown } from "./markdown";
import type { MarkdownBarState } from "./ports";
import { FakeBackend, FakeEditor, fakeDialogs, FakePicker } from "./testing/fakes";

describe("Markdown views and zoom", () => {
  let backend: FakeBackend;
  let editor: FakeEditor;
  let app: App;
  let markdown: Markdown;
  let picker: FakePicker;
  let bar: MarkdownBarState | null;
  let shown: { id: string; html: string } | null;
  let scale: number;
  let width: string;
  const reveal = vi.fn<(id: string) => void>();

  beforeEach(async () => {
    backend = new FakeBackend();
    editor = new FakeEditor();
    const dialogs = fakeDialogs();
    bar = null;
    shown = null;
    scale = 1;
    width = "";
    reveal.mockClear();
    let next = 0;
    app = new App(
      {
        backend,
        dialogs,
        editor,
        tabBar: { render: () => {} },
        statusBar: { render: () => {} },
        window: { setTitle: () => {} },
      },
      { persistDelayMs: 0, newId: () => `t${++next}` },
    );
    editor.onChange = (id) => app.onTextChanged(id);
    picker = new FakePicker();
    markdown = new Markdown({
      app,
      editor,
      picker,
      backend,
      dialogs,
      panes: [
        {
          preview: {
            show: (id, html) => (shown = { id, html }),
            hide: () => (shown = null),
            reveal,
          },
          bar: { render: (state) => (bar = state) },
        },
        { preview: { show: () => {}, hide: () => {}, reveal }, bar: { render: () => {} } },
      ],
      fontSize: () => 14,
      setScale: (value) => (scale = value),
      setPageWidth: (value) => (width = value),
    });
    app.onTabsChanged(() => markdown.update());
    app.onTextEdited(() => {
      if (markdown.mode === "preview") markdown.update();
    });
    backend.touch("/p/a.md", "# Title");
    backend.touch("/p/b.txt", "plain");
    await app.start();
    await app.openPath("/p/a.md");
  });

  const activeId = () => app.activeTab?.id ?? "";

  it("offers the bar for Markdown files only", async () => {
    expect(bar).toEqual({ mode: "source", scale: 1, width: 46, format: null });
    await app.openPath("/p/b.txt");
    expect(bar).toBeNull();
  });

  it("renders the preview, and again when the text changes", () => {
    markdown.toggle("preview");
    expect(shown?.html).toContain("Title</h1>");
    editor.type(activeId(), "# Other");
    expect(shown?.html).toContain("Other</h1>");
    markdown.toggle("preview");
    expect(shown).toBeNull();
    expect(bar?.mode).toBe("source");
  });

  it("keeps each tab's mode, in the session too", async () => {
    const md = activeId();
    markdown.setMode("live");
    expect(editor.live.has(md)).toBe(true);

    await app.openPath("/p/b.txt");
    expect(editor.live.has(activeId())).toBe(false);
    app.selectTab(md);
    expect(bar?.mode).toBe("live");

    await app.flush();
    const saved = backend.manifests.at(-1)?.tabs.find((tab) => tab.id === md);
    expect(saved?.markdownMode).toBe("live");
  });

  it("zooms the text in source and the formatted page otherwise", () => {
    markdown.zoomBy(2);
    expect(app.workspace).toMatchObject({ zoom: 2, markdownZoom: 0 });
    expect(editor.zoom).toBe(2);

    markdown.setMode("preview");
    markdown.zoomBy(1);
    expect(app.workspace).toMatchObject({ zoom: 2, markdownZoom: 1 });
    expect(scale).toBe(1.1);
    expect(bar).toEqual({ mode: "preview", scale: 1.1, width: 46, format: null });

    markdown.zoomReset();
    expect(app.workspace).toMatchObject({ zoom: 2, markdownZoom: 0 });
    markdown.setMode("source");
    markdown.zoomReset();
    expect(editor.zoom).toBe(0);
  });

  it("keeps the zoom in this window's session, not in the settings file", async () => {
    markdown.zoomBy(3);
    await app.flush();
    expect(backend.manifests.at(-1)?.workspace.zoom).toBe(3);
    expect(backend.files.size).toBe(2);
  });

  it("keeps the page width in this window's session, and resets it", async () => {
    markdown.setMode("preview");
    markdown.setWidth(60);
    expect(width).toBe("60em");
    expect(bar?.width).toBe(60);
    await app.flush();
    expect(backend.manifests.at(-1)?.workspace.markdownWidth).toBe(60);

    markdown.setWidth(500);
    expect(width).toBe("none");
    markdown.setWidth(null);
    expect(width).toBe("46em");
    expect(app.workspace.markdownWidth).toBeNull();
  });

  it("shows the formatting at the cursor in live mode only", () => {
    markdown.setMode("live");
    expect(bar?.format?.block).toBe("text");
    editor.formatting = { ...editor.formatting, block: "h2" };
    markdown.selectionChanged();
    expect(bar?.format?.block).toBe("h2");
    markdown.setMode("preview");
    expect(bar?.format).toBeNull();
  });

  it("asks for an image's address and description", async () => {
    markdown.setMode("live");
    picker.typed = ["a.png", "a picture"];
    await markdown.insertImage();
    expect(editor.formats).toEqual([{ kind: "image", src: "a.png", alt: "a picture" }]);
    picker.typed = [null];
    await markdown.insertImage();
    expect(editor.formats).toHaveLength(1);
  });

  it("asks for a link's address, starting from the one there", async () => {
    markdown.setMode("live");
    editor.url = "http://old";
    picker.typed = ["http://new"];
    await markdown.editLink();
    expect(editor.formats).toEqual([{ kind: "link", url: "http://new" }]);
    await markdown.editLink();
    expect(editor.formats).toHaveLength(1);
  });

  it("follows links: web outside, anchors in place, files in tabs", async () => {
    await markdown.openLink("https://example.com");
    expect(backend.openUrl).toHaveBeenCalledWith("https://example.com");
    await markdown.openLink("#part");
    expect(reveal).toHaveBeenCalledWith("part");
    await markdown.openLink("b.txt");
    expect(app.activePath).toBe("/p/b.txt");
    await markdown.openLink("file:///etc/passwd");
    expect(app.activePath).toBe("/p/b.txt");
  });

  it("loads images beside the document, not from the web", async () => {
    await markdown.loadImage("img/x.png");
    expect(backend.readImage).toHaveBeenCalledWith("/p/img/x.png");
    backend.readImage.mockClear();
    expect(await markdown.loadImage("https://a.b/x.png")).toBeNull();
    expect(backend.readImage).not.toHaveBeenCalled();
  });
});
