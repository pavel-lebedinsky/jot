// Find and replace, in place of the editor library's panel: the options sit in
// the search box, matches are counted, and the buttons are the app's own.

import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  search,
  SearchQuery,
  selectMatches,
  setSearchQuery,
} from "@codemirror/search";
import type { EditorState, Extension } from "@codemirror/state";
import { type EditorView, type Panel, runScopeHandlers, type ViewUpdate } from "@codemirror/view";

import { GLYPHS, icon } from "./icon";

/** Counting stops here, so a big file does not slow typing. */
const MOST = 1000;

/** "3 of 12": where the selection is among the matches. */
export function matchSummary(state: EditorState): string {
  const query = getSearchQuery(state);
  if (query.search === "") return "";
  if (!query.valid) return "Invalid pattern";
  const { from, to } = state.selection.main;
  const matches = query.getCursor(state);
  let count = 0;
  let current = 0;
  for (let next = matches.next(); !next.done && count <= MOST; next = matches.next()) {
    count++;
    if (next.value.from === from && next.value.to === to) current = count;
  }
  if (count === 0) return "No results";
  const total = count > MOST ? `${MOST}+` : String(count);
  return current > 0 ? `${current} of ${total}` : `${total} found`;
}

type Option = "caseSensitive" | "wholeWord" | "regexp";

const OPTIONS: [Option, string, string][] = [
  ["caseSensitive", "Aa", "Match case"],
  ["wholeWord", "ab", "Match whole word"],
  ["regexp", ".*", "Use regular expression"],
];

function searchPanel(view: EditorView): Panel {
  let query = getSearchQuery(view.state);
  const on: Record<Option, boolean> = {
    caseSensitive: query.caseSensitive,
    wholeWord: query.wholeWord,
    regexp: query.regexp,
  };

  const element = <K extends "div" | "span">(tag: K, className: string) => {
    const created = document.createElement(tag);
    created.className = className;
    return created;
  };
  const button = (name: string, title: string, run: () => void) => {
    const created = document.createElement("button");
    created.type = "button";
    created.name = name;
    created.title = title;
    created.setAttribute("aria-label", title);
    created.addEventListener("click", run);
    return created;
  };
  const drawn = (name: string, title: string, glyph: string, run: () => void) => {
    const created = button(name, title, run);
    created.append(icon(glyph));
    return created;
  };
  const worded = (name: string, label: string, title: string, run: () => void) => {
    const created = button(name, title, run);
    created.className = "find-action";
    created.textContent = label;
    return created;
  };
  const input = (name: string, label: string, value: string) => {
    const created = document.createElement("input");
    created.name = name;
    created.placeholder = label;
    created.setAttribute("aria-label", label);
    created.value = value;
    created.spellcheck = false;
    created.autocomplete = "off";
    return created;
  };

  const find = input("search", "Find", query.search);
  // Where "Find" puts the focus.
  find.setAttribute("main-field", "true");
  const replace = input("replace", "Replace", query.replace);
  const count = element("span", "find-count");
  count.setAttribute("aria-live", "polite");

  const commit = () => {
    const next = new SearchQuery({ search: find.value, replace: replace.value, ...on });
    if (next.eq(query)) return;
    query = next;
    view.dispatch({ effects: setSearchQuery.of(next) });
  };
  find.addEventListener("input", commit);
  replace.addEventListener("input", commit);

  const options = OPTIONS.map(([name, label, title]) => {
    const toggle = button(name, title, () => {
      on[name] = !on[name];
      toggle.setAttribute("aria-pressed", String(on[name]));
      commit();
    });
    toggle.className = "search-option";
    toggle.textContent = label;
    toggle.setAttribute("aria-pressed", String(on[name]));
    return toggle;
  });

  const findBox = element("div", "find-box");
  findBox.append(find, ...options);
  const replaceBox = element("div", "find-box");
  replaceBox.append(replace);

  const dom = element("div", "find-panel");
  const findTools = element("div", "find-tools");
  findTools.append(
    count,
    drawn("previous", "Previous match (⇧Enter)", GLYPHS.up, () => findPrevious(view)),
    drawn("next", "Next match (Enter)", GLYPHS.downward, () => findNext(view)),
    worded("select", "All", "Select all matches", () => selectMatches(view)),
    drawn("close", "Close (Esc)", GLYPHS.close, () => closeSearchPanel(view)),
  );
  dom.append(findBox, findTools);
  if (!view.state.readOnly) {
    const replaceTools = element("div", "find-tools");
    replaceTools.append(
      worded("replace-one", "Replace", "Replace this match (Enter)", () => replaceNext(view)),
      worded("replace-all", "Replace All", "Replace every match", () => replaceAll(view)),
    );
    dom.append(replaceBox, replaceTools);
  }

  dom.addEventListener("keydown", (event) => {
    // Escape, ⌘G and the like, as in the editor.
    if (runScopeHandlers(view, event, "find-panel")) {
      event.preventDefault();
    } else if (event.key === "Enter" && event.target === find) {
      event.preventDefault();
      (event.shiftKey ? findPrevious : findNext)(view);
    } else if (event.key === "Enter" && event.target === replace) {
      event.preventDefault();
      replaceNext(view);
    }
  });

  count.textContent = matchSummary(view.state);
  return {
    dom,
    top: true,
    mount: () => find.select(),
    update(update: ViewUpdate) {
      const current = getSearchQuery(update.state);
      // The query was set from outside, such as from the selection.
      if (!current.eq(query)) {
        query = current;
        find.value = current.search;
        replace.value = current.replace;
      }
      if (
        update.docChanged ||
        update.selectionSet ||
        update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setSearchQuery)))
      ) {
        count.textContent = matchSummary(update.state);
      }
    },
  };
}

export const findAndReplace = (): Extension => search({ top: true, createPanel: searchPanel });
