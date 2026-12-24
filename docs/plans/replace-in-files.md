# Plan: Replace in Files

Find in Files can search a folder but not change it. This adds replacing, with a preview, without
ever damaging a file or losing unsaved edits.

## Fix first

`read_searchable` (`src-tauri/src/search.rs`) calls a file binary if it has a zero byte in its
first 8 KB, **before** detecting the encoding. UTF-16 and UTF-32 text is full of zero bytes, so
those files are not searched. Let `encoding::detect` decide, and add a test with a UTF-16 file.

## Behaviour

- A Replace box under the search box, opened by a chevron (and by a command, `replace_in_files`).
- Each result shows the line before and after. Regex replacements may use `$1` groups; literal
  ones are inserted as typed.
- Matches can be left out one by one or by file. **Replace All** says how many matches in how many
  files and asks once.
- A file open in a tab is changed **in the tab**: it becomes unsaved, can be undone, and nothing
  on disk changes until it is saved. A file not open is rewritten on disk.
- Files keep their encoding, byte-order mark and line endings.
- Skipped, and listed with the reason: changed since the search, read-only, the replacement does
  not fit the encoding, over 4 MB, binary.
- When the search stopped at 5,000 matches, Replace All is disabled.

Undo across files on disk is not offered. In a Git folder the changes can be rolled back from the
Commit panel; elsewhere the confirmation says they cannot be undone.

## Design

- **Rust, `search.rs`:** results carry each file's modification time. A new `replace.rs` command
  takes the query, the replacement and the chosen matches (file, line, column) with those times.
  It re-reads each file, checks the time, replaces only the chosen matches, and writes with
  `files::write_encoded` (atomic). It returns what was replaced and what was skipped.
- Matching must be **the same code** for preview and replacement. `search_text` works line by
  line, so replace splits with `split_inclusive('\n')` and leaves the `\r\n` or `\n` alone.
- **Open tabs:** a controller, `src/replace.ts`, splits the choice into open and closed files and
  applies the open ones through `EditorPort.replaceRange`, last match first.
- **View:** move the search panel out of `src/ui/sidebar.ts` into its own file first; it is about
  to double.

## Steps

1. The UTF-16 fix (can ship alone).
2. Rust replace with tests: groups, literal `$`, CRLF, BOM, windows-1251, a character that does
   not fit, a file changed meanwhile, several matches on a line.
3. Move the search panel; add the replace box and preview.
4. The controller, open tabs, confirmation and summary, with fake-port tests.
5. README; drop "No replace in files, no Git integration" from the limitations.

## Decide

- Should Replace All save open tabs too? Planned: no.
- Is a preview line per match enough, or do you want a full diff per file? Planned: per line.

## State

Built. Differences from the design above: lines (not single matches) are chosen or left out; each
previewed line is checked by a fingerprint of its text instead of the file's time, which covers
open tabs too; the Rust part is in `search.rs`.
