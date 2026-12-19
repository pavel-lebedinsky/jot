// The list of files in two or three compared folders: what differs, what is
// missing where. Double-click or Enter shows a file's versions side by
// side; ↑/↓ move through the list; Esc closes it.

import type { FolderRequest } from "../compare";
import { describeFile, type FileStatus } from "../core/dircompare";
import type { ComparedFile, FolderComparison } from "../core/types";
import { button, element, spacer } from "./diffview";
import { fileIconElement } from "./icons";

export function showFolders(host: HTMLElement, request: FolderRequest): Promise<void> {
  return new Promise((resolve) => {
    let comparison: FolderComparison = request.comparison;
    let onlyDifferences = true;
    let selected: string | null = null;
    let busy = false;

    const toolbar = element("div", "compare-toolbar");
    const title = element("span", "compare-title");
    title.textContent = request.title;
    const status = element("span", "compare-status");
    const filter = element("label", "compare-toggle");
    const filterInput = document.createElement("input");
    filterInput.type = "checkbox";
    filterInput.checked = onlyDifferences;
    filterInput.addEventListener("change", () => {
      onlyDifferences = filterInput.checked;
      render();
    });
    filter.append(filterInput, "Only differences");
    const refresh = button("Refresh", "Compare the folders again", () => void recompare());
    const close = button("Close", "Close (Esc)", () => finish());
    close.classList.add("compare-primary");
    toolbar.append(title, status, filter, spacer(), refresh, close);

    const legend = element("div", "folder-legend");
    legend.textContent = `Folders: ${request.names.map((name, i) => `${"ABC"[i] ?? i + 1} = ${name}`).join(", ")}. Double-click a file to compare it.`;
    const list = element("div", "folder-list");
    list.tabIndex = 0;
    list.setAttribute("role", "listbox");
    host.replaceChildren(toolbar, legend, list);

    function visibleFiles(): ComparedFile[] {
      return comparison.files.filter(
        (file) => !onlyDifferences || describeFile(file, request.names).status !== "identical",
      );
    }

    function render(): void {
      const files = visibleFiles();
      const counts: Record<FileStatus, number> = { identical: 0, different: 0, missing: 0 };
      for (const file of comparison.files) counts[describeFile(file, request.names).status]++;
      status.textContent =
        `${counts.different} different, ${counts.missing} only in some folders, ${counts.identical} identical` +
        (comparison.truncated ? " (too many files; the list stops early)" : "");

      if (files.length === 0) {
        const empty = element("div", "folder-empty");
        empty.textContent =
          comparison.files.length === 0 ? "The folders have no files." : "No differences.";
        list.replaceChildren(empty);
        return;
      }
      list.replaceChildren(
        ...files.map((file) => {
          const { status: kind, label } = describeFile(file, request.names);
          const row = element("div", `folder-row folder-${kind}`);
          row.dataset.path = file.path;
          row.setAttribute("role", "option");
          row.classList.toggle("selected", file.path === selected);
          const slash = file.path.lastIndexOf("/");
          const name = element("span", "folder-name");
          name.textContent = file.path.slice(slash + 1);
          const dir = element("span", "folder-dir");
          dir.textContent = slash === -1 ? "" : file.path.slice(0, slash);
          const where = element("span", "folder-presence");
          where.textContent = file.groups
            .map((group, i) => (group === null ? "·" : ("ABC"[i] ?? "?")))
            .join(" ");
          where.title = "Folders that have this file";
          const state = element("span", "folder-status");
          state.textContent = label;
          row.append(
            fileIconElement(file.path.slice(slash + 1)),
            name,
            dir,
            spacer(),
            where,
            state,
          );
          return row;
        }),
      );
    }

    function select(path: string | null): void {
      selected = path;
      for (const row of list.querySelectorAll<HTMLElement>(".folder-row")) {
        const on = row.dataset.path === path;
        row.classList.toggle("selected", on);
        if (on) row.scrollIntoView({ block: "nearest" });
      }
    }

    async function open(path: string): Promise<void> {
      const file = comparison.files.find((candidate) => candidate.path === path);
      if (!file || busy) return;
      busy = true;
      try {
        await request.open(file);
      } finally {
        busy = false;
        list.focus();
      }
    }

    async function recompare(): Promise<void> {
      const again = await request.recompare();
      if (again) {
        comparison = again;
        render();
        select(selected);
      }
    }

    list.addEventListener("click", (event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>(".folder-row");
      if (row?.dataset.path !== undefined) select(row.dataset.path);
    });
    list.addEventListener("dblclick", (event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>(".folder-row");
      if (row?.dataset.path !== undefined) void open(row.dataset.path);
    });

    function onKey(event: KeyboardEvent): void {
      if (event.defaultPrevented) return;
      const paths = visibleFiles().map((file) => file.path);
      const index = selected === null ? -1 : paths.indexOf(selected);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = paths[Math.max(0, Math.min(paths.length - 1, index + step))];
        if (next !== undefined) select(next);
      } else if (event.key === "Enter" && selected !== null) {
        event.preventDefault();
        void open(selected);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish();
      }
    }
    host.addEventListener("keydown", onKey);

    function finish(): void {
      if (busy) return;
      host.removeEventListener("keydown", onKey);
      host.replaceChildren();
      resolve();
    }

    render();
    list.focus();
  });
}
