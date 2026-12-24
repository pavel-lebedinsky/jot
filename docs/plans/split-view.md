# Plan: split view

Two files side by side, or two places in one file. The largest of the four: the app assumes one
editor and one active tab throughout.

## Behaviour

- **Split Right** and **Split Down** (at most two panes to start). Each pane has its own tab bar
  and active tab; one pane has the focus, and menu commands, the status bar and Find act on it.
- Move a tab to the other pane from its menu, or by dragging it.
- Closing a pane's last tab closes the pane.
- The divider can be dragged. Layout, tabs and cursor positions are restored after a restart, like
  everything else.
- Default shortcuts: Split Right ⌥⌘\, Focus Other Pane ⌥⌘→ / ⌥⌘←. Each preset needs a check for
  clashes (Sublime uses ⌥⌘→ for the next tab).

## Design

- **Documents apart from views.** `EditorHost` (`src/ui/editor.ts`) holds both the tab states and
  the single `EditorView`. Split it into a document store and a `Pane` (view, hex view, minimap).
  Do this first, with no visible change.
- **Tabs:** `src/core/tabs.ts` gets groups; `App` gets a focused group. Every use of `activeId`
  means "active in the focused pane".
- **Session:** the manifest gains the groups and the divider position. New fields only, with
  defaults, so 0.3.x sessions open as one pane, and an older Jot still sees every tab. Update
  `src-tauri/src/session.rs` to match, with a test loading a current manifest.
- **One file in both panes** (stage 2): two views with their own selection and scrolling over one
  text, keeping them in step by forwarding changes, as in CodeMirror's split-view example. Undo
  history is shared.
- **What exists once today:** the Markdown bar and preview, compare views, the hex editor. The
  Markdown bar and preview move into the pane; compare views keep the whole area.

## Steps

1. Separate documents from the view. All existing tests pass unchanged.
2. Groups in the tab model and session, still showing one pane.
3. Two panes: layout, focus, divider, commands, menu.
4. Moving tabs, drag and drop.
5. The same file in both panes.
6. Layout checks in WebKit (see [ui-checks.md](ui-checks.md)): both panes, both directions,
   narrow window, hex in one pane.

## Risks

Losing unsaved text is the worst failure here, and steps 1 and 2 touch how it is kept. Back up the
session before installing, and test restoring from a current session after each step.

## Decide

- Is two panes enough? Planned: yes.
- Do you need "one file twice" in the first release? Planned: after moving tabs works.
