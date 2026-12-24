// Find in Files: a query box with options, a replacement, and results grouped
// by file.

import { errorMessage } from "../core/text";
import type { FileMatches, LineMatch, SearchQuery, SearchResults } from "../core/types";
import { chevronElement } from "./icons";
import { appendHighlighted } from "./picker";
import type { SidebarHandlers } from "./sidebar";

const SEARCH_DELAY_MS = 250;

export class FolderSearchPanel {
  readonly element = element("div", "search-panel");
  private readonly input = document.createElement("input");
  private readonly replacement = document.createElement("input");
  private readonly replaceRow = element("div", "search-replace");
  private readonly expand = element("button", "search-expand");
  private readonly apply = element("button", "compare-button");
  private readonly options: Record<"caseSensitive" | "wholeWord" | "regex", HTMLButtonElement>;
  private readonly summary = element("div", "search-summary");
  private readonly results = element("div", "search-results");
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Guards against an older, slower search overwriting a newer one. */
  private generation = 0;
  /** The results on screen and what they were found with. */
  private found: { query: SearchQuery; results: SearchResults } | null = null;

  constructor(private readonly handlers: SidebarHandlers) {
    this.input.className = "search-input";
    this.input.placeholder = "Search";
    this.input.spellcheck = false;
    this.options = {
      caseSensitive: toggle("Aa", "Match case"),
      wholeWord: toggle("ab", "Match whole word"),
      regex: toggle(".*", "Use regular expression"),
    };
    const box = element("div", "search-box");
    box.append(this.input, this.options.caseSensitive, this.options.wholeWord, this.options.regex);

    this.replacement.className = "search-input";
    this.replacement.placeholder = "Replace";
    this.replacement.spellcheck = false;
    const replaceBox = element("div", "search-box");
    replaceBox.append(this.replacement);
    this.apply.textContent = "Replace All";
    this.replaceRow.append(replaceBox, this.apply);
    this.replaceRow.hidden = true;

    this.expand.title = "Show Replace";
    this.expand.setAttribute("aria-label", "Show Replace");
    this.expand.setAttribute("aria-expanded", "false");
    this.expand.append(chevronElement("closed"));
    const fields = element("div", "search-fields");
    fields.append(box, this.replaceRow);
    const top = element("div", "search-top");
    top.append(this.expand, fields);
    this.element.append(top, this.summary, this.results);

    this.expand.addEventListener("click", () =>
      this.setReplacing(this.replaceRow.hidden !== false),
    );
    for (const field of [this.input, this.replacement]) {
      field.addEventListener("input", () => this.schedule());
      field.addEventListener("keydown", (event) => {
        if (event.key === "Enter") void this.run();
      });
    }
    for (const option of Object.values(this.options)) {
      option.addEventListener("click", () => {
        option.classList.toggle("active");
        option.setAttribute("aria-pressed", String(option.classList.contains("active")));
        void this.run();
      });
    }
    this.apply.addEventListener("click", () => void this.replaceAll());
    this.results.addEventListener("click", (event) => this.clicked(event));
    this.showState();
  }

  focus(): void {
    this.input.focus();
    this.input.select();
  }

  /** Opens the replace box and puts the cursor where typing is needed next. */
  showReplace(): void {
    this.setReplacing(true);
    if (this.input.value === "") this.input.focus();
    else this.replacement.focus();
  }

  private get replacing(): boolean {
    return !this.replaceRow.hidden;
  }

  private setReplacing(on: boolean): void {
    this.replaceRow.hidden = !on;
    this.expand.setAttribute("aria-expanded", String(on));
    void this.run();
  }

  private query(): SearchQuery {
    return {
      pattern: this.input.value,
      caseSensitive: this.options.caseSensitive.classList.contains("active"),
      wholeWord: this.options.wholeWord.classList.contains("active"),
      regex: this.options.regex.classList.contains("active"),
      ...(this.replacing && { replacement: this.replacement.value }),
    };
  }

  private schedule(): void {
    // What is shown no longer says what Replace All would do.
    this.found = null;
    this.showState();
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), SEARCH_DELAY_MS);
  }

  private async run(): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const generation = ++this.generation;
    const query = this.query();
    this.found = null;
    this.showState();
    if (query.pattern === "") {
      this.summary.textContent = "";
      this.results.replaceChildren();
      return;
    }
    this.summary.textContent = "Searching…";
    try {
      const results = await this.handlers.search(query);
      if (generation !== this.generation) return;
      this.found = { query, results };
      this.render();
    } catch (error) {
      if (generation !== this.generation) return;
      this.summary.textContent = errorMessage(error);
      this.results.replaceChildren();
    }
  }

  private async replaceAll(): Promise<void> {
    const found = this.found;
    if (!found || found.query.replacement === undefined) return;
    const { files } = found.results;
    this.apply.disabled = true;
    const done = await this.handlers.replaceAll({
      query: found.query,
      replacement: found.query.replacement,
      files: files.map((file) => ({
        path: file.path,
        lines: file.matches.map(({ line, hash }) => ({ line, hash })),
      })),
      matches: matchCount(files),
    });
    if (done === null) {
      this.showState();
      return;
    }
    await this.run();
    this.summary.textContent = done;
  }

  /** A row's × leaves it out; elsewhere the row opens its place. */
  private clicked(event: Event): void {
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>("[data-path]");
    const path = row?.dataset.path;
    if (!row || path === undefined) return;
    const { line, column, length } = row.dataset;
    if (target.closest(".search-dismiss")) {
      this.leaveOut(path, line === undefined ? null : Number(line));
      return;
    }
    this.handlers.openFile(
      path,
      line === undefined
        ? undefined
        : { line: Number(line), column: Number(column), length: Number(length) },
    );
  }

  private leaveOut(path: string, line: number | null): void {
    if (!this.found) return;
    const { results } = this.found;
    const files = results.files
      .map((file) =>
        file.path !== path
          ? file
          : { ...file, matches: file.matches.filter((m) => line !== null && m.line !== line) },
      )
      .filter((file) => file.matches.length > 0);
    this.found = { ...this.found, results: { ...results, files, matchCount: matchCount(files) } };
    this.render();
  }

  private showState(): void {
    const results = this.found?.results;
    // A search that stopped early has not seen everything it would change.
    this.apply.disabled = !results || results.files.length === 0 || results.truncated;
    this.apply.title = results?.truncated ? "Refine the search to replace" : "";
  }

  private render(): void {
    this.showState();
    if (!this.found) return;
    const { results, query } = this.found;
    const files = results.files.length;
    this.summary.textContent =
      results.matchCount === 0
        ? "No results."
        : `${results.matchCount} result${results.matchCount === 1 ? "" : "s"} in ${files} file${files === 1 ? "" : "s"}` +
          (results.truncated ? " (stopped early; refine the search)" : "");

    const replacing = query.replacement !== undefined;
    this.results.replaceChildren(
      ...results.files.map((file) => {
        const group = element("div", "search-file");
        const header = element("div", "search-file-name");
        header.dataset.path = file.path;
        header.title = file.path;
        header.textContent = file.relativePath;
        if (replacing) header.append(dismiss("Leave this file out"));
        group.append(header);
        for (const match of file.matches) group.append(matchRow(file.path, match, replacing));
        return group;
      }),
    );
  }
}

/** Matches on the lines listed. */
function matchCount(files: readonly FileMatches[]): number {
  return files.reduce(
    (sum, file) => sum + file.matches.reduce((n, match) => n + match.ranges.length, 0),
    0,
  );
}

function matchRow(path: string, match: LineMatch, replacing: boolean): HTMLElement {
  const row = element("div", "search-match");
  row.dataset.path = path;
  row.dataset.line = String(match.line);
  row.dataset.column = String(match.column);
  row.dataset.length = String(match.length);
  const number = element("span", "search-line");
  number.textContent = String(match.line);
  const preview = element("span", "search-preview");
  const positions = match.ranges.flatMap(([start, end]) =>
    Array.from({ length: end - start }, (_, i) => start + i),
  );
  appendHighlighted(preview, match.preview, positions);
  row.append(number, preview);
  if (replacing) {
    const after = element("span", "search-after");
    after.textContent = match.after ?? "";
    row.append(dismiss("Leave this line out"), after);
  }
  return row;
}

function dismiss(label: string): HTMLButtonElement {
  const created = element("button", "search-dismiss");
  created.textContent = "×";
  created.title = label;
  created.setAttribute("aria-label", label);
  return created;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  if (className !== undefined) created.className = className;
  return created;
}

function toggle(text: string, label: string): HTMLButtonElement {
  const created = element("button", "search-option");
  created.textContent = text;
  created.title = label;
  created.setAttribute("aria-label", label);
  created.setAttribute("aria-pressed", "false");
  return created;
}
