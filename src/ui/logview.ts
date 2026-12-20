// The Git log: a table of commits on top; below it the selected commit's
// files (left) and full message (right). The same view shows a file's or
// folder's history, with that file marked in each commit's file list.
// ↑/↓ move through the commits; Enter or double-click opens the change (or,
// for a commit with several files, moves to its file list, where ↑/↓ and
// Enter work the same and ← goes back). Esc clears a search field, otherwise
// closes. Right-click for the menus.

import type { GraphRow } from "../core/loggraph";
import type { LogFileRow, LogModel, LogRow, LogSession } from "../gitlog";
import type { ContextMenuPort } from "../ports";
import { button, element, spacer } from "./diffview";
import { fileIconElement } from "./icons";

/** How close to the bottom of the list (in pixels) before the next page loads. */
const LOAD_MORE_DISTANCE = 240;
const FILTER_DELAY_MS = 300;
/** The branch selector's value for "All branches" (no branch is called that: refs cannot hold a NUL). */
const ALL_BRANCHES = "\0all";

export function showLog(
  host: HTMLElement,
  session: LogSession,
  menu: ContextMenuPort,
): Promise<void> {
  return new Promise((resolve) => {
    const { model } = session;

    // ---- toolbar
    const toolbar = element("div", "compare-toolbar");
    const title = element("span", "compare-title");
    title.textContent = model.title;
    const text = input("Search messages", "Commits whose message contains this");
    const author = input("Author", "Commits by this author");
    const branch = element("select", "log-select");
    branch.title = "Show commits of";
    const status = element("span", "compare-status");
    const close = button("Close", "Close (Esc)", () => finish());
    close.classList.add("compare-primary");
    toolbar.append(title, text, author, branch, status, spacer(), close);

    // ---- body
    const list = element("div", "log-list");
    list.tabIndex = 0;
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Commits");
    const files = element("div", "log-files");
    files.tabIndex = 0;
    files.setAttribute("role", "listbox");
    files.setAttribute("aria-label", "Files changed by the commit");
    const message = element("div", "log-message");
    const details = element("div", "log-details");
    details.append(files, message);
    const body = element("div", "log-body");
    body.append(list, details);
    host.replaceChildren(toolbar, body);

    // ---- rendering
    let renderedRows: string[] = [];
    /** The branch list the selector shows; `null` until it is first filled. */
    let renderedBranches: string | null = null;

    function render(): void {
      renderToolbar(model);
      renderList(model);
      renderDetails(model);
    }

    function renderToolbar(current: LogModel): void {
      const key = current.branches.join("\n");
      if (key !== renderedBranches) {
        renderedBranches = key;
        branch.replaceChildren(
          option("HEAD", "Current branch"),
          option(ALL_BRANCHES, "All branches"),
          ...current.branches.map((name) => option(name, name)),
        );
      }
      const wanted = current.filter.branch ?? ALL_BRANCHES;
      if (branch.value !== wanted) {
        if (![...branch.options].some((entry) => entry.value === wanted)) {
          branch.append(option(wanted, wanted));
        }
        branch.value = wanted;
      }
      status.textContent = current.loading
        ? "Loading…"
        : current.error !== null
          ? current.error
          : (current.notice ?? `${current.rows.length}${current.hasMore ? "+" : ""} commits`);
      status.classList.toggle("log-error", current.error !== null);
    }

    /** The row last scrolled into view: only a new selection scrolls, not loading more. */
    let scrolledTo: string | null = null;

    function renderList(current: LogModel): void {
      const hashes = current.rows.map((row) => row.hash);
      const sameStart = renderedRows.every((hash, index) => hashes[index] === hash);
      if (!sameStart || hashes.length < renderedRows.length) {
        list.replaceChildren();
        renderedRows = [];
      }
      if (current.rows.length === 0 && !current.loading) {
        const empty = element("div", "log-empty");
        empty.textContent = current.error ?? "No commits.";
        list.replaceChildren(empty);
        renderedRows = [];
        return;
      }
      list.querySelector(".log-empty")?.remove();
      for (const row of current.rows.slice(renderedRows.length)) list.append(rowElement(row));
      renderedRows = hashes;
      for (const element_ of list.querySelectorAll<HTMLElement>(".log-row")) {
        const selected = element_.dataset.hash === current.selected;
        element_.classList.toggle("selected", selected);
        element_.setAttribute("aria-selected", String(selected));
        if (selected && scrolledTo !== current.selected) {
          scrolledTo = current.selected;
          element_.scrollIntoView({ block: "nearest" });
        }
      }
    }

    function rowElement(row: LogRow): HTMLElement {
      const element_ = element("div", "log-row");
      element_.dataset.hash = row.hash;
      element_.setAttribute("role", "option");
      element_.title = `${row.shortHash}  ${row.when}`;
      const subject = element("span", "log-subject");
      for (const ref of row.refs) {
        const label = element("span", `log-ref log-ref-${ref.kind}`);
        label.textContent = ref.name;
        subject.append(label);
      }
      subject.append(row.subject);
      const who = element("span", "log-author");
      who.textContent = row.author;
      const when = element("span", "log-age");
      when.textContent = row.age;
      if (row.graph !== null) element_.append(graphElement(row.graph));
      element_.append(subject, who, when);
      return element_;
    }

    let shownDetails: string | null = null;
    let shownFilesKey = "";
    function renderDetails(current: LogModel): void {
      const info = current.details;
      if (info === null) {
        shownDetails = null;
        shownFilesKey = "";
        files.replaceChildren();
        message.replaceChildren();
        return;
      }
      if (shownDetails !== info.hash) {
        shownDetails = info.hash;
        const subject = element("div", "log-detail-subject");
        subject.textContent = info.subject;
        const meta = element("div", "log-detail-meta");
        meta.textContent = `${info.hash.slice(0, 10)} · ${info.author} <${info.email}> · ${info.when}`;
        const parents = element("div", "log-detail-meta");
        parents.textContent =
          info.parents.length === 0 ? "Root commit" : `Parent: ${info.parents.join(", ")}`;
        const refs = element("div", "log-detail-refs");
        for (const ref of info.refs) {
          const label = element("span", `log-ref log-ref-${ref.kind}`);
          label.textContent = ref.name;
          refs.append(label);
        }
        const bodyText = element("pre", "log-detail-body");
        bodyText.textContent = info.body;
        message.replaceChildren(subject, meta, parents, refs, bodyText);
        shownFilesKey = "";
      }
      const key = info.files === null ? "loading" : info.files.map((file) => file.path).join("\n");
      if (key === shownFilesKey) return;
      shownFilesKey = key;
      if (info.files === null) {
        const loading = element("div", "log-empty");
        loading.textContent = "Loading files…";
        files.replaceChildren(loading);
        return;
      }
      const header = element("div", "log-files-header");
      header.textContent = `${info.files.length} file${info.files.length === 1 ? "" : "s"} changed`;
      files.replaceChildren(header, ...info.files.map((file) => fileElement(file)));
      activeFile = null;
    }

    /** The file row picked with the keyboard in the file list. */
    let activeFile: string | null = null;
    function setActiveFile(path: string | null): void {
      activeFile = path;
      for (const row of files.querySelectorAll<HTMLElement>(".log-file")) {
        const active = row.dataset.path === path;
        row.classList.toggle("active", active);
        row.setAttribute("aria-selected", String(active));
        if (active) row.scrollIntoView({ block: "nearest" });
      }
    }
    function filePaths(): string[] {
      return (model.details?.files ?? []).map((file) => file.path);
    }
    /** Moves the keyboard into the file list, on its first file. */
    function enterFiles(): void {
      const first = filePaths()[0];
      if (first === undefined) return;
      files.focus();
      setActiveFile(activeFile ?? first);
    }
    async function openCommit(hash: string): Promise<void> {
      if (!(await session.open(hash))) enterFiles();
    }

    function fileElement(file: LogFileRow): HTMLElement {
      const row = element("div", `log-file log-file-${file.change.status}`);
      row.dataset.path = file.path;
      row.setAttribute("role", "option");
      row.classList.toggle("focused", file.focused);
      row.title =
        file.change.oldPath === null ? file.path : `${file.change.oldPath} → ${file.path}`;
      const letter = element("span", "log-file-status");
      letter.textContent = file.change.status;
      letter.title = file.status;
      const name = element("span", "log-file-name");
      name.textContent = file.name;
      const dir = element("span", "log-file-dir");
      dir.textContent = file.dir;
      row.append(letter, fileIconElement(file.name), name, dir);
      return row;
    }

    // ---- events
    function hashOf(event: Event): string | null {
      return (event.target as HTMLElement).closest<HTMLElement>(".log-row")?.dataset.hash ?? null;
    }

    list.addEventListener("click", (event) => {
      const hash = hashOf(event);
      if (hash !== null) void session.select(hash);
    });
    list.addEventListener("dblclick", (event) => {
      const hash = hashOf(event);
      if (hash !== null) void openCommit(hash);
    });
    list.addEventListener("contextmenu", (event) => {
      const hash = hashOf(event);
      if (hash === null) return;
      event.preventDefault();
      void (async () => {
        // The menu depends on the commit's files, so wait for the selection.
        if (model.selected !== hash || model.details?.files == null) await session.select(hash);
        await menu.show(session.commitMenu(hash));
      })();
    });
    list.addEventListener("scroll", () => {
      if (list.scrollHeight - list.scrollTop - list.clientHeight < LOAD_MORE_DISTANCE) {
        void session.loadMore();
      }
    });

    const pathOf = (event: Event): string | null =>
      (event.target as HTMLElement).closest<HTMLElement>(".log-file")?.dataset.path ?? null;
    files.addEventListener("dblclick", (event) => {
      const path = pathOf(event);
      if (path !== null && model.selected !== null) void session.openFile(model.selected, path);
    });
    files.addEventListener("contextmenu", (event) => {
      const path = pathOf(event);
      if (path === null || model.selected === null) return;
      event.preventDefault();
      void menu.show(session.fileMenu(model.selected, path));
    });

    list.addEventListener("keydown", (event) => {
      const hashes = model.rows.map((row) => row.hash);
      const at = model.selected === null ? -1 : hashes.indexOf(model.selected);
      let next: number;
      if (event.key === "ArrowDown") next = Math.min(at + 1, hashes.length - 1);
      else if (event.key === "ArrowUp") next = Math.max(at - 1, 0);
      else if (event.key === "PageDown") next = Math.min(at + 10, hashes.length - 1);
      else if (event.key === "PageUp") next = Math.max(at - 10, 0);
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = hashes.length - 1;
      else if (event.key === "Enter" && model.selected !== null) {
        void openCommit(model.selected);
        event.preventDefault();
        return;
      } else if (event.key === "ArrowRight") {
        enterFiles();
        event.preventDefault();
        return;
      } else return;
      event.preventDefault();
      const hash = hashes[next];
      if (hash !== undefined) void session.select(hash);
      if (next >= hashes.length - 3) void session.loadMore();
    });

    files.addEventListener("keydown", (event) => {
      const paths = filePaths();
      const at = activeFile === null ? -1 : paths.indexOf(activeFile);
      let next: number;
      if (event.key === "ArrowDown") next = Math.min(at + 1, paths.length - 1);
      else if (event.key === "ArrowUp") next = Math.max(at - 1, 0);
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = paths.length - 1;
      else if (event.key === "Enter" && activeFile !== null && model.selected !== null) {
        void session.openFile(model.selected, activeFile);
        event.preventDefault();
        return;
      } else if (event.key === "ArrowLeft") {
        list.focus();
        event.preventDefault();
        return;
      } else return;
      event.preventDefault();
      setActiveFile(paths[next] ?? null);
    });
    files.addEventListener("click", (event) => {
      const path = pathOf(event);
      if (path !== null) setActiveFile(path);
    });

    let timer: ReturnType<typeof setTimeout> | null = null;
    const filterChanged = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(
        () => void session.setFilter({ text: text.value, author: author.value }),
        FILTER_DELAY_MS,
      );
    };
    text.addEventListener("input", filterChanged);
    author.addEventListener("input", filterChanged);
    // Esc in a search field that has text clears it, and only that.
    for (const field of [text, author]) {
      field.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || field.value === "") return;
        event.preventDefault();
        field.value = "";
        filterChanged();
      });
    }
    branch.addEventListener("change", () => {
      void session.setFilter({ branch: branch.value === ALL_BRANCHES ? null : branch.value });
    });

    host.addEventListener("keydown", onEscape);
    function onEscape(event: KeyboardEvent): void {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        finish();
      }
    }

    function finish(): void {
      if (timer !== null) clearTimeout(timer);
      host.removeEventListener("keydown", onEscape);
      stopListening();
      resolve();
    }

    const stopListening = session.onChange(render);
    render();
    list.focus();
  });
}

const SVG = "http://www.w3.org/2000/svg";
/** Width of one track's column and height of a row, in pixels (rows are 24px high). */
const LANE_WIDTH = 14;
const ROW_HEIGHT = 24;
const DOT_RADIUS = 4;
/** Track colors repeat after this many. */
const TRACK_COLORS = 8;

/** One row's share of the branch tracks: the lines crossing it and the commit's dot. */
export function graphElement(row: GraphRow): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  const width = row.width * LANE_WIDTH;
  svg.classList.add("log-graph");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(ROW_HEIGHT));
  svg.setAttribute("viewBox", `0 0 ${width} ${ROW_HEIGHT}`);
  svg.setAttribute("aria-hidden", "true");
  const x = (column: number) => column * LANE_WIDTH + LANE_WIDTH / 2;
  const middle = ROW_HEIGHT / 2;
  for (const line of row.lines) {
    const [x1, y1, x2, y2] =
      line.kind === "through"
        ? [x(line.from), 0, x(line.to), ROW_HEIGHT]
        : line.kind === "in"
          ? [x(line.from), 0, x(line.to), middle]
          : [x(line.from), middle, x(line.to), ROW_HEIGHT];
    const path = document.createElementNS(SVG, "path");
    // A change of column bends smoothly, as a vertical-tangent curve.
    const bend = (y2 - y1) / 2;
    path.setAttribute(
      "d",
      x1 === x2
        ? `M${x1} ${y1}V${y2}`
        : `M${x1} ${y1}C${x1} ${y1 + bend} ${x2} ${y2 - bend} ${x2} ${y2}`,
    );
    path.classList.add("log-track", `log-track-${line.color % TRACK_COLORS}`);
    svg.append(path);
  }
  const dot = document.createElementNS(SVG, "circle");
  dot.setAttribute("cx", String(x(row.column)));
  dot.setAttribute("cy", String(middle));
  dot.setAttribute("r", String(DOT_RADIUS));
  dot.classList.add("log-dot", `log-track-${row.color % TRACK_COLORS}`);
  if (row.merge) dot.classList.add("log-dot-merge");
  svg.append(dot);
  return svg;
}

function input(placeholder: string, title: string): HTMLInputElement {
  const created = element("input", "log-filter");
  created.type = "search";
  created.placeholder = placeholder;
  created.title = title;
  created.spellcheck = false;
  return created;
}

function option(value: string, label: string): HTMLOptionElement {
  const created = document.createElement("option");
  created.value = value;
  created.textContent = label;
  return created;
}
