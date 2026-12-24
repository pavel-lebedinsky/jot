// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FileChange, GitCommit } from "../core/types";
import { GitLog, type LogActions, type LogOptions } from "../gitlog";
import { FakeBackend, FakePicker, fakeDialogs } from "../testing/fakes";
import { graphElement, showLog } from "./logview";

const NOW = 1_750_000_000_000;
const hash = (n: number) => n.toString(16).padStart(40, "0");
const commit = (n: number): GitCommit => ({
  hash: hash(n),
  parents: n > 1 ? [hash(n - 1)] : [],
  author: "Ann",
  email: "ann@example.com",
  date: NOW / 1000 - n * 60,
  refs: [],
  subject: `Commit ${n}`,
  body: "",
  path: null,
});
const change = (path: string): FileChange => ({ status: "M", path, oldPath: null });
const commits = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => commit(from + i));

describe("the Git log view", () => {
  let backend: FakeBackend;
  let actions: { [K in keyof LogActions]: ReturnType<typeof vi.fn> & LogActions[K] };
  let host: HTMLElement;
  let scrolled: string[];
  let session: GitLog;
  let closed: Promise<void>;

  async function open(options: Partial<LogOptions> = {}): Promise<void> {
    session = new GitLog(
      {
        backend,
        dialogs: fakeDialogs(),
        picker: new FakePicker(),
        clipboard: { writeText: () => Promise.resolve() },
        actions,
        root: "/p",
        now: () => NOW,
      },
      { title: "Git Log", scope: "repository", path: null, ...options },
    );
    closed = showLog(host, session, { show: vi.fn(() => Promise.resolve()) });
    await session.start();
  }

  const $ = (selector: string): HTMLElement => {
    const found = host.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`no ${selector}`);
    return found;
  };
  const rows = () => [...host.querySelectorAll<HTMLElement>(".log-row")];
  const status = () => $(".compare-status").textContent;
  const key = (target: HTMLElement, name: string) =>
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }),
    );

  beforeEach(() => {
    backend = new FakeBackend();
    actions = {
      showChange: vi.fn(() => Promise.resolve()),
      compareWithLocal: vi.fn(() => Promise.resolve()),
      openVersion: vi.fn(() => Promise.resolve()),
      openLocal: vi.fn(() => Promise.resolve()),
      showHistory: vi.fn(() => Promise.resolve()),
      refresh: vi.fn(() => Promise.resolve()),
    };
    backend.gitLog.mockResolvedValue(commits(1, 3));
    backend.gitCommitChanges.mockResolvedValue([change("a.txt"), change("src/b.ts")]);
    backend.gitBranches.mockResolvedValue([]);
    host = document.createElement("div");
    document.body.append(host);
    scrolled = [];
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.dataset.hash ?? this.dataset.path ?? "");
    };
  });

  afterEach(() => {
    host.remove();
  });

  it("lists the commits and shows the selected one's message and files", async () => {
    await open();
    expect(rows().map((row) => row.querySelector(".log-subject")?.textContent)).toEqual([
      "Commit 1",
      "Commit 2",
      "Commit 3",
    ]);
    expect(rows()[0]?.classList.contains("selected")).toBe(true);
    expect($(".log-detail-subject").textContent).toBe("Commit 1");
    expect([...host.querySelectorAll(".log-file-name")].map((n) => n.textContent)).toEqual([
      "a.txt",
      "b.ts",
    ]);
    expect(status()).toBe("3 commits");
  });

  it("draws each row's branch tracks with its commit's dot", async () => {
    await open();
    const graphs = rows().map((row) => row.querySelector("svg.log-graph"));
    expect(graphs.every((graph) => graph !== null)).toBe(true);
    // Commit 1's parents are not listed: its track goes on down.
    expect(graphs[0]?.querySelectorAll("circle.log-dot")).toHaveLength(1);
    expect(graphs[0]?.getAttribute("height")).toBe("24");
  });

  it("keeps the graph while filtering", async () => {
    await open();
    await session.setFilter({ text: "Commit" });
    expect(host.querySelector("svg.log-graph")).not.toBeNull();
  });

  it("keeps the scroll position while more commits load", async () => {
    backend.gitLog.mockResolvedValueOnce(commits(1, 100)).mockResolvedValueOnce(commits(101, 5));
    await open();
    expect(scrolled).toEqual([hash(1)]);

    await session.loadMore();
    expect(rows()).toHaveLength(105);
    // Loading more must not pull the list back to the selected row.
    expect(scrolled).toEqual([hash(1)]);

    await session.select(hash(50));
    expect(scrolled).toEqual([hash(1), hash(50)]);
  });

  it("clears a search field with Esc before closing", async () => {
    await open();
    let done = false;
    void closed.then(() => (done = true));
    const search = $(".log-filter") as HTMLInputElement;
    search.value = "fix";
    key(search, "Escape");
    await Promise.resolve();
    expect(search.value).toBe("");
    expect(done).toBe(false);

    key(search, "Escape");
    await closed;
    expect(done).toBe(true);
  });

  it("stops redrawing once closed", async () => {
    await open();
    $(".compare-primary").click();
    await closed;
    const before = host.innerHTML;
    await session.setFilter({ text: "anything" });
    expect(host.innerHTML).toBe(before);
  });

  it("moves to the file list for a commit with several files, where Enter opens one", async () => {
    await open();
    const list = $(".log-list");
    key(list, "Enter");
    await vi.waitFor(() => expect(document.activeElement).toBe($(".log-files")));
    expect($(".log-file.active").dataset.path).toBe("a.txt");

    key($(".log-files"), "ArrowDown");
    expect($(".log-file.active").dataset.path).toBe("src/b.ts");
    key($(".log-files"), "Enter");
    await vi.waitFor(() =>
      expect(actions.showChange).toHaveBeenCalledWith(
        expect.objectContaining({ hash: hash(1) }),
        change("src/b.ts"),
      ),
    );

    key($(".log-files"), "ArrowLeft");
    expect(document.activeElement).toBe(list);
  });

  it("opens a commit's only file directly", async () => {
    backend.gitCommitChanges.mockResolvedValue([change("only.txt")]);
    await open();
    key($(".log-list"), "Enter");
    await vi.waitFor(() => expect(actions.showChange).toHaveBeenCalled());
  });

  it("asks for every branch from the branch selector", async () => {
    await open();
    const select = $(".log-select") as HTMLSelectElement;
    const all = [...select.options].find((o) => o.textContent === "All branches");
    if (!all) throw new Error("no All branches option");
    select.value = all.value;
    select.dispatchEvent(new Event("change"));
    await vi.waitFor(() =>
      expect(backend.gitLog).toHaveBeenLastCalledWith("/p", expect.objectContaining({ all: true })),
    );
    expect(session.model.filter.branch).toBeNull();
  });

  it("confirms a copy in the status line", async () => {
    await open();
    const copy = session
      .commitMenu(hash(1))
      .find((item) => "label" in item && item.label === "Copy Hash");
    if (!copy || !("action" in copy)) throw new Error("no Copy Hash");
    copy.action();
    await vi.waitFor(() => expect(status()).toBe("Copied the hash"));
  });
});

describe("graphElement", () => {
  it("draws straight and bending lines, and a ring for a merge", () => {
    const svg = graphElement({
      column: 0,
      color: 9,
      merge: true,
      width: 2,
      lines: [
        { kind: "out", from: 0, to: 0, color: 9 },
        { kind: "out", from: 0, to: 1, color: 2 },
        { kind: "through", from: 1, to: 1, color: 3 },
      ],
    });
    expect(svg.getAttribute("width")).toBe("28");
    const paths = [...svg.querySelectorAll("path")].map((path) => [
      path.getAttribute("d"),
      path.getAttribute("class"),
    ]);
    expect(paths).toEqual([
      ["M7 12V24", "log-track log-track-1"],
      ["M7 12C7 18 21 18 21 24", "log-track log-track-2"],
      ["M21 0V24", "log-track log-track-3"],
    ]);
    expect(svg.querySelector("circle")?.getAttribute("class")).toBe(
      "log-dot log-track-1 log-dot-merge",
    );
  });
});
