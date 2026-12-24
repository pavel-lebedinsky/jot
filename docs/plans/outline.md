# Plan: outline and Go to Symbol

Jump between functions, classes and Markdown headings, from the syntax tree CodeMirror already
builds. No language server.

## Behaviour

- **Go to Symbol** (`go_to_symbol`): a list like Go to File, filtered as you type, indented by
  nesting, starting at the symbol the cursor is in. Choosing one jumps there.
- **Outline** (later): a sidebar view that follows the cursor and updates as you type. The sidebar
  now belongs to folder windows, so a window without a folder gets only Go to Symbol.
- Shortcuts: ⌘R for Jot and Sublime. VS Code uses ⇧⌘O, which is Open Folder today and would have
  to move. JetBrains uses ⌘F12. Check the VS Code and JetBrains keys against their documentation
  before adding them.

## Which languages

Only languages with a full (Lezer) parser have a tree to read: among them JavaScript, TypeScript,
Python, Rust, Java, C and C++, Go, PHP, CSS, Markdown. The older stream modes (shell, Ruby,
Swift, TOML and others) do not; for them the command says there are no symbols. List the exact set
from `@codemirror/language-data` in step 1.

## Design

- `src/core/symbols.ts`: `symbols(tree, text, language) → { name, kind, from, depth }[]`, with a
  small table of node names per language. Pure, so easy to test.
- The tree is parsed lazily: ask with `ensureSyntaxTree` and a time limit, and say the list is
  partial if it runs out.
- The list uses the existing picker; jumping uses `EditorPort.reveal`.
- Not offered for binary tabs.

## Steps

1. Markdown headings and JavaScript/TypeScript, the picker, the command.
2. Python, Rust, Go, Java, C/C++, then the rest, each with a sample file in the tests.
3. The outline view in the sidebar.

## Decide

- Is the picker enough, or do you want the sidebar view too?
- Which languages matter most to you? Planned: the order above.

## State

Go to Symbol is built (steps 1 and 2). ⌘R for Jot and Sublime, ⇧⌘O for VS Code (where Open
Folder loses it), ⌘F12 for JetBrains. The sidebar view (step 3) is built too, in folder windows.
