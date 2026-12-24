// Side-by-side diff, JetBrains-style: changes highlighted down to the word,
// arrows to copy a change into the editable side, unchanged regions folded
// away, and F7 / Shift+F7 to step through differences.

import { GLYPHS, icon } from "./icon";
import { Change, MergeView } from "@codemirror/merge";
import { Compartment, EditorSelection, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import type { DiffRequest, DiffResult } from "../compare";
import { lineChanges, withoutWhitespace } from "../core/linediff";

export interface PaneEnvironment {
  paneExtensions(editable: boolean): Extension[];
  languageFor(fileName: string | null): Promise<Extension>;
}

const COLLAPSE = { margin: 3, minSize: 6 };

export function showDiff(
  host: HTMLElement,
  request: DiffRequest,
  env: PaneEnvironment,
): Promise<DiffResult> {
  return new Promise((resolve) => {
    let ignoreWhitespace = false;
    let collapse = true;

    const status = element("span", "compare-status");
    const toolbar = element("div", "compare-toolbar");
    const title = element("span", "compare-title");
    title.textContent = request.title;
    const previous = iconButton(GLYPHS.up, "Previous difference (⇧F7)", () => go(-1));
    const next = iconButton(GLYPHS.downward, "Next difference (F7)", () => go(1));
    const whitespace = toggle("Ignore whitespace", ignoreWhitespace, (on) => {
      ignoreWhitespace = on;
      reconfigure();
    });
    const folding = toggle("Collapse unchanged", collapse, (on) => {
      collapse = on;
      reconfigure();
    });
    const close = button("Close", "Close (Esc)", () => finish());
    close.classList.add("compare-primary");
    toolbar.append(title, status, previous, next, whitespace, folding, spacer(), close);

    const headers = element("div", "compare-headers");
    for (const side of [request.left, request.right]) {
      const header = element("div", "compare-pane-title");
      header.textContent = side.title + (side.editable ? "" : " (read-only)");
      header.title = side.title;
      headers.append(header);
    }
    const body = element("div", "compare-body");
    host.replaceChildren(toolbar, headers, body);

    const language = new Compartment();
    const paneExtensions = (editable: boolean) => [
      env.paneExtensions(editable),
      language.of([]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) scheduleStatus();
      }),
    ];
    const mergeView = new MergeView({
      a: { doc: request.left.text, extensions: paneExtensions(request.left.editable) },
      b: { doc: request.right.text, extensions: paneExtensions(request.right.editable) },
      parent: body,
      ...config(),
      ...(request.right.editable
        ? { revertControls: "a-to-b" as const }
        : request.left.editable
          ? { revertControls: "b-to-a" as const }
          : {}),
    });
    void env.languageFor(request.fileName).then((support) => {
      for (const view of [mergeView.a, mergeView.b]) {
        view.dispatch({ effects: language.reconfigure(support) });
      }
    });
    updateStatus();

    function config() {
      return {
        highlightChanges: true,
        gutter: true,
        ...(collapse ? { collapseUnchanged: COLLAPSE } : {}),
        diffConfig: ignoreWhitespace
          ? {
              override: (a: string, b: string) =>
                lineChanges(a, b, withoutWhitespace).map(
                  (c) => new Change(c.fromA, c.toA, c.fromB, c.toB),
                ),
            }
          : {},
      };
    }

    function reconfigure(): void {
      // reconfigure() only turns folding off when the key is present and
      // undefined, which the strict optional-property typing cannot express.
      const settings = collapse
        ? config()
        : ({ ...config(), collapseUnchanged: undefined } as unknown as ReturnType<typeof config>);
      mergeView.reconfigure(settings);
      updateStatus();
    }

    let statusTimer: ReturnType<typeof setTimeout> | null = null;
    function scheduleStatus(): void {
      // The diff is recomputed after the edit is drawn.
      if (statusTimer !== null) clearTimeout(statusTimer);
      statusTimer = setTimeout(updateStatus, 50);
    }

    function updateStatus(): void {
      const count = mergeView.chunks.length;
      status.textContent =
        count === 0 ? "Contents are identical" : `${count} difference${count === 1 ? "" : "s"}`;
      previous.disabled = next.disabled = count === 0;
    }

    /** Moves to the next (or previous) difference after the cursor, wrapping. */
    function go(direction: 1 | -1): void {
      const editable = request.left.editable && !request.right.editable ? "a" : "b";
      const view = editable === "a" ? mergeView.a : mergeView.b;
      const starts = mergeView.chunks.map((chunk) =>
        editable === "a" ? chunk.fromA : chunk.fromB,
      );
      if (starts.length === 0) return;
      const cursor = view.state.selection.main.head;
      const target =
        direction === 1
          ? (starts.find((start) => start > cursor) ?? starts[0])
          : ([...starts].reverse().find((start) => start < cursor) ?? starts.at(-1));
      if (target === undefined) return;
      view.dispatch({
        selection: EditorSelection.cursor(target),
        effects: EditorView.scrollIntoView(target, { y: "center" }),
      });
      view.focus();
    }

    function onKey(event: KeyboardEvent): void {
      if (event.key === "F7") {
        event.preventDefault();
        go(event.shiftKey ? -1 : 1);
      } else if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        finish();
      }
    }
    host.addEventListener("keydown", onKey);

    function finish(): void {
      if (statusTimer !== null) clearTimeout(statusTimer);
      host.removeEventListener("keydown", onKey);
      const result = {
        left: mergeView.a.state.doc.toString(),
        right: mergeView.b.state.doc.toString(),
      };
      mergeView.destroy();
      host.replaceChildren();
      resolve(result);
    }

    (request.right.editable ? mergeView.b : mergeView.a).focus();
  });
}

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  created.className = className;
  return created;
}

export function button(text: string, title: string, onClick: () => void): HTMLButtonElement {
  const created = element("button", "compare-button");
  created.textContent = text;
  created.title = title;
  created.addEventListener("click", onClick);
  return created;
}

/** A button showing only a drawing; `title` names it. */
export function iconButton(path: string, title: string, onClick: () => void): HTMLButtonElement {
  const created = button("", title, onClick);
  created.classList.add("icon-only");
  created.setAttribute("aria-label", title);
  created.append(icon(path));
  return created;
}

export function spacer(): HTMLElement {
  return element("span", "compare-spacer");
}

function toggle(label: string, checked: boolean, onChange: (on: boolean) => void): HTMLElement {
  const wrapper = element("label", "compare-toggle");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => onChange(input.checked));
  wrapper.append(input, label);
  return wrapper;
}
