//! Find in Files: a search across every text file in a folder, honouring
//! `.gitignore`, with results shaped for display.

use std::{
    collections::HashMap,
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    path::{Path, PathBuf},
};

use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

use crate::{
    error::{AppError, Result},
    files, workspace,
};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchQuery {
    pub pattern: String,
    pub case_sensitive: bool,
    /// Treat `pattern` as a regular expression instead of literal text.
    pub regex: bool,
    pub whole_word: bool,
    /// What the matches would become; set to preview a replacement.
    pub replacement: Option<String>,
}

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub max_matches: usize,
    pub max_file_bytes: u64,
    pub max_preview_chars: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_matches: 5_000,
            max_file_bytes: 4 * 1024 * 1024,
            max_preview_chars: 240,
        }
    }
}

/// Positions are in UTF-16 code units, the unit JavaScript strings and the
/// editor use.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineMatch {
    /// 1-based line number.
    pub line: u32,
    /// Column of the first match on the line.
    pub column: u32,
    /// Length of the first match on the line.
    pub length: u32,
    /// The line, shortened around the first match if it is long.
    pub preview: String,
    /// `[start, end)` of each match within `preview`.
    pub ranges: Vec<[u32; 2]>,
    /// Identifies the line's text, so a replacement can tell that it changed.
    pub hash: String,
    /// The preview after replacing, when the query has a replacement.
    pub after: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMatches {
    pub path: PathBuf,
    pub relative_path: String,
    pub matches: Vec<LineMatch>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResults {
    pub files: Vec<FileMatches>,
    pub match_count: usize,
    /// True when the match limit cut the search short.
    pub truncated: bool,
}

pub fn search(root: &Path, query: &SearchQuery, limits: Limits) -> Result<SearchResults> {
    let mut results = SearchResults::default();
    if query.pattern.is_empty() {
        return Ok(results);
    }
    let regex = build_regex(query)?;

    for entry in workspace::walker(root).build().flatten() {
        if !entry.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        let Some(text) = read_searchable(entry.path(), limits.max_file_bytes) else {
            continue;
        };
        let remaining = limits.max_matches - results.match_count;
        let (mut matches, count, cut) =
            search_text(&text, &regex, remaining, limits.max_preview_chars);
        if let Some(replacement) = &query.replacement {
            preview_replacement(
                &text,
                &mut matches,
                &regex,
                replacement,
                query.regex,
                limits,
            );
        }
        if !matches.is_empty() {
            results.files.push(FileMatches {
                path: entry.path().to_path_buf(),
                relative_path: workspace::relative_path(root, entry.path()).unwrap_or_default(),
                matches,
            });
        }
        results.match_count += count;
        if cut {
            results.truncated = true;
            break;
        }
    }
    Ok(results)
}

fn build_regex(query: &SearchQuery) -> Result<Regex> {
    let mut pattern = if query.regex {
        query.pattern.clone()
    } else {
        regex::escape(&query.pattern)
    };
    if query.whole_word {
        pattern = format!(r"\b(?:{pattern})\b");
    }
    RegexBuilder::new(&pattern)
        .case_insensitive(!query.case_sensitive)
        .size_limit(1 << 20)
        .build()
        .map_err(|err| AppError::InvalidPattern(err.to_string()))
}

/// The file as text in any encoding, or `None` if it is too large or binary.
fn read_searchable(path: &Path, max_bytes: u64) -> Option<String> {
    if fs::metadata(path).ok()?.len() > max_bytes {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    let decoded = crate::encoding::detect(&bytes);
    (decoded.encoding != crate::encoding::BINARY).then_some(decoded.content)
}

/// Matches in `text`, at most `limit` of them. Returns the per-line results,
/// the number of matches and whether the limit was hit.
fn search_text(
    text: &str,
    regex: &Regex,
    limit: usize,
    max_preview_chars: usize,
) -> (Vec<LineMatch>, usize, bool) {
    let mut lines = Vec::new();
    let mut count = 0;
    for (index, line) in text.lines().enumerate() {
        let mut ranges = Vec::new();
        for found in regex.find_iter(line) {
            if found.start() == found.end() {
                continue;
            }
            if count == limit {
                if !ranges.is_empty() {
                    lines.push(line_match(index, line, &ranges, max_preview_chars));
                }
                return (lines, count, true);
            }
            ranges.push((found.start(), found.end()));
            count += 1;
        }
        if !ranges.is_empty() {
            lines.push(line_match(index, line, &ranges, max_preview_chars));
        }
    }
    (lines, count, false)
}

fn line_match(index: usize, line: &str, ranges: &[(usize, usize)], max_chars: usize) -> LineMatch {
    let (first_start, first_end) = ranges[0];
    let (preview, preview_ranges) = make_preview(line, ranges, max_chars);
    LineMatch {
        line: to_u32(index + 1),
        column: utf16_len(&line[..first_start]),
        length: utf16_len(&line[first_start..first_end]),
        preview,
        ranges: preview_ranges,
        hash: line_hash(line),
        after: None,
    }
}

/// Stable while the app runs, which is as long as a preview lives.
fn line_hash(line: &str) -> String {
    let mut hasher = DefaultHasher::new();
    line.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

/// A line without its ending, and the ending, as `str::lines` divides them.
fn split_ending(line: &str) -> (&str, &str) {
    let body = match line.strip_suffix('\n') {
        Some(rest) => rest.strip_suffix('\r').unwrap_or(rest),
        None => line,
    };
    (body, &line[body.len()..])
}

/// `line` with every match replaced, and how many there were. In a regex
/// replacement `$1` is the first group; a literal one is taken as typed.
fn replace_line(line: &str, regex: &Regex, replacement: &str, expand: bool) -> (String, usize) {
    let mut out = String::with_capacity(line.len());
    let (mut end, mut count) = (0, 0);
    for found in regex.captures_iter(line) {
        let Some(whole) = found.get(0).filter(|whole| !whole.is_empty()) else {
            continue;
        };
        out.push_str(&line[end..whole.start()]);
        if expand {
            found.expand(replacement, &mut out);
        } else {
            out.push_str(replacement);
        }
        end = whole.end();
        count += 1;
    }
    out.push_str(&line[end..]);
    (out, count)
}

fn preview_replacement(
    text: &str,
    matches: &mut [LineMatch],
    regex: &Regex,
    replacement: &str,
    expand: bool,
    limits: Limits,
) {
    let lines: Vec<&str> = text.lines().collect();
    for found in matches {
        let Some(line) = lines.get(found.line as usize - 1) else {
            continue;
        };
        let (changed, _) = replace_line(line, regex, replacement, expand);
        // Cut where the old line was, so the two previews line up.
        let at = byte_of_utf16(line, found.column);
        let start = at.min(changed.len());
        let start = (0..=start).rev().find(|&i| changed.is_char_boundary(i));
        let start = start.unwrap_or(0);
        let (preview, _) = make_preview(&changed, &[(start, start)], limits.max_preview_chars);
        found.after = Some(preview);
    }
}

fn byte_of_utf16(line: &str, column: u32) -> usize {
    let mut units = 0;
    for (index, char) in line.char_indices() {
        if units >= column {
            return index;
        }
        units += to_u32(char.len_utf16());
    }
    line.len()
}

/// A previewed line the user chose to change.
#[derive(Debug, Clone, Deserialize)]
pub struct ChosenLine {
    pub line: u32,
    pub hash: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Replaced {
    pub text: String,
    /// Matches replaced.
    pub count: usize,
    /// Chosen lines left alone because they are no longer what was previewed.
    pub changed: usize,
}

/// Replaces the matches on the chosen lines of `text`, keeping line endings.
pub fn replace_text(
    text: &str,
    query: &SearchQuery,
    replacement: &str,
    chosen: &[ChosenLine],
) -> Result<Replaced> {
    let regex = build_regex(query)?;
    let mut wanted: HashMap<u32, &str> = chosen.iter().map(|c| (c.line, c.hash.as_str())).collect();
    let mut out = String::with_capacity(text.len());
    let mut count = 0;
    for (index, line) in text.split_inclusive('\n').enumerate() {
        let (body, ending) = split_ending(line);
        let number = to_u32(index + 1);
        if wanted.get(&number) == Some(&line_hash(body).as_str()) {
            let (changed, found) = replace_line(body, &regex, replacement, query.regex);
            out.push_str(&changed);
            out.push_str(ending);
            count += found;
            wanted.remove(&number);
        } else {
            out.push_str(line);
        }
    }
    Ok(Replaced {
        text: out,
        count,
        changed: wanted.len(),
    })
}

#[derive(Debug, Clone, Deserialize)]
pub struct ChosenFile {
    pub path: PathBuf,
    pub lines: Vec<ChosenLine>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Skipped {
    pub path: PathBuf,
    pub reason: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceReport {
    /// Matches replaced, and the files they were in.
    pub count: usize,
    pub files: usize,
    pub skipped: Vec<Skipped>,
}

/// Rewrites files on disk, each in the encoding it has. A file that cannot be
/// changed safely is reported and left as it is; the others still go ahead.
pub fn replace_files(
    query: &SearchQuery,
    replacement: &str,
    files: &[ChosenFile],
    limits: Limits,
) -> Result<ReplaceReport> {
    // A bad pattern fails as a whole, before any file is touched.
    build_regex(query)?;
    let mut report = ReplaceReport::default();
    for file in files {
        match replace_file(query, replacement, file, limits) {
            Ok((count, changed)) => {
                report.count += count;
                report.files += usize::from(count > 0);
                if changed > 0 {
                    report.skipped.push(Skipped {
                        path: file.path.clone(),
                        reason: format!("{changed} line(s) changed since the search"),
                    });
                }
            }
            Err(reason) => report.skipped.push(Skipped {
                path: file.path.clone(),
                reason,
            }),
        }
    }
    Ok(report)
}

fn replace_file(
    query: &SearchQuery,
    replacement: &str,
    file: &ChosenFile,
    limits: Limits,
) -> std::result::Result<(usize, usize), String> {
    let meta = fs::metadata(&file.path).map_err(|err| err.to_string())?;
    if meta.permissions().readonly() {
        return Err("it is read-only".into());
    }
    if meta.len() > limits.max_file_bytes {
        return Err("it is too large".into());
    }
    let bytes = fs::read(&file.path).map_err(|err| err.to_string())?;
    let decoded = crate::encoding::detect(&bytes);
    if decoded.encoding == crate::encoding::BINARY {
        return Err("it is not text any more".into());
    }
    let result = replace_text(&decoded.content, query, replacement, &file.lines)
        .map_err(|err| err.to_string())?;
    if result.text != decoded.content {
        files::write_encoded(&file.path, &result.text, &decoded.encoding, decoded.bom)
            .map_err(|err| err.to_string())?;
    }
    Ok((result.count, result.changed))
}

/// Characters of context kept before the first match in a shortened line.
const CONTEXT_CHARS: usize = 40;

/// The part of `line` worth showing, and the byte `ranges` translated into
/// UTF-16 offsets within it. Leading indentation is dropped, and long lines
/// are cut to a window starting shortly before the first match.
fn make_preview(
    line: &str,
    ranges: &[(usize, usize)],
    max_chars: usize,
) -> (String, Vec<[u32; 2]>) {
    let first = ranges[0].0;
    let indent = line.len() - line.trim_start().len();
    let mut start = indent.min(first);
    if line[start..].chars().count() > max_chars {
        // Back up a little from the match so it has some context.
        start = line[..first]
            .char_indices()
            .rev()
            .nth(CONTEXT_CHARS - 1)
            .map_or(start, |(i, _)| i.max(start));
    }
    let end = line[start..]
        .char_indices()
        .nth(max_chars)
        .map_or(line.len(), |(i, _)| start + i);
    let preview = &line[start..end];
    let ranges = ranges
        .iter()
        .filter(|(s, _)| *s >= start && *s < end)
        .map(|&(s, e)| {
            [
                utf16_len(&line[start..s]),
                utf16_len(&line[start..e.min(end)]),
            ]
        })
        .collect();
    (preview.to_owned(), ranges)
}

fn utf16_len(text: &str) -> u32 {
    to_u32(text.encode_utf16().count())
}

fn to_u32(value: usize) -> u32 {
    u32::try_from(value).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn query(pattern: &str) -> SearchQuery {
        SearchQuery {
            pattern: pattern.into(),
            ..SearchQuery::default()
        }
    }

    fn folder(files: &[(&str, &[u8])]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (name, contents) in files {
            let path = dir.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, contents).unwrap();
        }
        dir
    }

    fn summary(results: &SearchResults) -> Vec<(String, u32, u32)> {
        results
            .files
            .iter()
            .flat_map(|f| {
                f.matches
                    .iter()
                    .map(|m| (f.relative_path.clone(), m.line, m.column))
            })
            .collect()
    }

    #[test]
    fn finds_literal_text_case_insensitively_by_default() {
        let dir = folder(&[
            ("a.txt", b"Hello world\nsay hello"),
            ("sub/b.md", b"nothing\n  HELLO there"),
        ]);
        let results = search(dir.path(), &query("hello"), Limits::default()).unwrap();
        assert_eq!(
            summary(&results),
            vec![
                ("a.txt".into(), 1, 0),
                ("a.txt".into(), 2, 4),
                ("sub/b.md".into(), 2, 2),
            ]
        );
        assert_eq!(results.match_count, 3);
        assert!(!results.truncated);
    }

    #[test]
    fn honours_case_whole_word_and_regex_options() {
        let dir = folder(&[("a.txt", b"Foo foo food\nfoo123")]);
        let case = SearchQuery {
            case_sensitive: true,
            ..query("Foo")
        };
        assert_eq!(
            search(dir.path(), &case, Limits::default())
                .unwrap()
                .match_count,
            1
        );

        let word = SearchQuery {
            whole_word: true,
            ..query("foo")
        };
        assert_eq!(
            search(dir.path(), &word, Limits::default())
                .unwrap()
                .match_count,
            2
        );

        let regex = SearchQuery {
            regex: true,
            ..query(r"foo\d+")
        };
        assert_eq!(
            summary(&search(dir.path(), &regex, Limits::default()).unwrap()),
            vec![("a.txt".into(), 2, 0)]
        );
    }

    #[test]
    fn finds_text_full_of_zero_bytes_but_not_binary_files() {
        let text = "one\nneedle here";
        let wide = |name, bom| crate::encoding::encode(text, name, bom).unwrap();
        let dir = folder(&[
            ("utf16le.txt", &wide("UTF-16LE", true)),
            ("utf16be.txt", &wide("UTF-16BE", true)),
            ("utf32.txt", &wide("UTF-32LE", true)),
            ("data.bin", b"needle\0\x01\x02\0\0needle\x03\0"),
        ]);
        let mut found = summary(&search(dir.path(), &query("needle"), Limits::default()).unwrap());
        found.sort();
        assert_eq!(
            found,
            vec![
                ("utf16be.txt".into(), 2, 0),
                ("utf16le.txt".into(), 2, 0),
                ("utf32.txt".into(), 2, 0),
            ]
        );
    }

    fn replacing(pattern: &str, replacement: &str) -> SearchQuery {
        SearchQuery {
            replacement: Some(replacement.into()),
            ..query(pattern)
        }
    }

    /// Every previewed line of `results`, chosen.
    fn chosen(results: &SearchResults) -> Vec<ChosenFile> {
        results
            .files
            .iter()
            .map(|file| ChosenFile {
                path: file.path.clone(),
                lines: file
                    .matches
                    .iter()
                    .map(|m| ChosenLine {
                        line: m.line,
                        hash: m.hash.clone(),
                    })
                    .collect(),
            })
            .collect()
    }

    fn replace_all(dir: &tempfile::TempDir, query: &SearchQuery) -> ReplaceReport {
        let found = search(dir.path(), query, Limits::default()).unwrap();
        let replacement = query.replacement.as_deref().unwrap();
        replace_files(query, replacement, &chosen(&found), Limits::default()).unwrap()
    }

    #[test]
    fn replaces_keeping_line_endings_encoding_and_mark() {
        let wide = crate::encoding::encode("old\r\nkeep old\r\n", "UTF-16LE", true).unwrap();
        let cyrillic =
            crate::encoding::encode(&"старое слово здесь\n".repeat(9), "windows-1251", false)
                .unwrap();
        let dir = folder(&[("a.txt", &wide), ("b.txt", &cyrillic)]);
        let report = replace_all(&dir, &replacing("old", "new"));
        assert_eq!((report.count, report.files), (2, 1));
        assert_eq!(
            fs::read(dir.path().join("a.txt")).unwrap(),
            crate::encoding::encode("new\r\nkeep new\r\n", "UTF-16LE", true).unwrap()
        );

        let report = replace_all(&dir, &replacing("старое", "новое"));
        assert_eq!(report.count, 9);
        let bytes = fs::read(dir.path().join("b.txt")).unwrap();
        assert_eq!(crate::encoding::detect(&bytes).encoding, "windows-1251");
    }

    #[test]
    fn regex_replacements_use_groups_and_literal_ones_do_not() {
        let dir = folder(&[("a.txt", b"key=value key=other")]);
        let regex = SearchQuery {
            regex: true,
            ..replacing(r"(\w+)=(\w+)", "$2=$1")
        };
        let found = search(dir.path(), &regex, Limits::default()).unwrap();
        assert_eq!(
            found.files[0].matches[0].after.as_deref(),
            Some("value=key other=key")
        );
        let literal = replacing("key", "$1");
        replace_all(&dir, &literal);
        assert_eq!(
            fs::read_to_string(dir.path().join("a.txt")).unwrap(),
            "$1=value $1=other"
        );
    }

    #[test]
    fn leaves_lines_that_changed_or_were_not_chosen() {
        let query = replacing("x", "y");
        let dir = folder(&[("a.txt", b"x one\nx two\nx three\n")]);
        let found = search(dir.path(), &query, Limits::default()).unwrap();
        let mut files = chosen(&found);
        files[0].lines.remove(0);
        fs::write(dir.path().join("a.txt"), "x one\nx 2\nx three\n").unwrap();
        let report = replace_files(&query, "y", &files, Limits::default()).unwrap();
        assert_eq!(report.count, 1);
        assert_eq!(report.skipped.len(), 1);
        assert_eq!(
            fs::read_to_string(dir.path().join("a.txt")).unwrap(),
            "x one\nx 2\ny three\n"
        );
    }

    #[test]
    fn reports_files_it_cannot_write_and_does_the_rest() {
        let latin =
            crate::encoding::encode(&"café old crème\n".repeat(9), "windows-1252", false).unwrap();
        let dir = folder(&[("a.txt", &latin), ("b.txt", b"old"), ("c.txt", b"old")]);
        let locked = dir.path().join("c.txt");
        let mut permissions = fs::metadata(&locked).unwrap().permissions();
        permissions.set_readonly(true);
        fs::set_permissions(&locked, permissions.clone()).unwrap();

        // windows-1252 has no Cyrillic.
        let report = replace_all(&dir, &replacing("old", "новый"));

        assert_eq!((report.count, report.files), (1, 1));
        assert_eq!(report.skipped.len(), 2);
        assert_eq!(fs::read(dir.path().join("a.txt")).unwrap(), latin);
        assert_eq!(fs::read(&locked).unwrap(), b"old");
        #[allow(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
        fs::set_permissions(&locked, permissions).unwrap();
    }

    #[test]
    fn literal_mode_escapes_regex_syntax() {
        let dir = folder(&[("a.txt", b"call(a.b)\ncallXaYb")]);
        let results = search(dir.path(), &query("(a.b)"), Limits::default()).unwrap();
        assert_eq!(results.match_count, 1);
    }

    #[test]
    fn reports_invalid_regexes() {
        let dir = folder(&[]);
        let bad = SearchQuery {
            regex: true,
            ..query("(")
        };
        assert_eq!(
            search(dir.path(), &bad, Limits::default())
                .unwrap_err()
                .kind(),
            "invalidPattern"
        );
    }

    #[test]
    fn skips_ignored_binary_and_oversized_files() {
        let dir = folder(&[
            (".gitignore", b"build/\n"),
            ("build/out.txt", b"needle"),
            ("image.bin", b"needle\0\x01"),
            ("big.txt", b"needle needle needle"),
            ("ok.txt", b"needle"),
        ]);
        let limits = Limits {
            max_file_bytes: 10,
            ..Limits::default()
        };
        let results = search(dir.path(), &query("needle"), limits).unwrap();
        assert_eq!(summary(&results), vec![("ok.txt".into(), 1, 0)]);
    }

    #[test]
    fn stops_at_the_match_limit() {
        let dir = folder(&[("a.txt", b"x x x\nx x")]);
        let limits = Limits {
            max_matches: 4,
            ..Limits::default()
        };
        let results = search(dir.path(), &query("x"), limits).unwrap();
        assert_eq!(results.match_count, 4);
        assert!(results.truncated);
        let ranges: usize = results.files[0]
            .matches
            .iter()
            .map(|m| m.ranges.len())
            .sum();
        assert_eq!(ranges, 4);
    }

    #[test]
    fn empty_pattern_finds_nothing() {
        let dir = folder(&[("a.txt", b"abc")]);
        assert_eq!(
            search(dir.path(), &query(""), Limits::default()).unwrap(),
            SearchResults::default()
        );
    }

    #[test]
    fn positions_are_utf16_and_previews_drop_indentation() {
        let dir = folder(&[("a.txt", "    é😀 needle".as_bytes())]);
        let results = search(dir.path(), &query("needle"), Limits::default()).unwrap();
        let m = &results.files[0].matches[0];
        // "    é😀 " is 4 + 1 + 2 + 1 UTF-16 units.
        assert_eq!((m.column, m.length), (8, 6));
        assert_eq!(m.preview, "é😀 needle");
        assert_eq!(m.ranges, vec![[4, 10]]);
    }

    #[test]
    fn long_lines_are_cut_around_the_first_match() {
        let line = format!("{}needle{}", "a".repeat(500), "b".repeat(500));
        let (preview, ranges) = make_preview(&line, &[(500, 506)], 100);
        assert_eq!(preview.chars().count(), 100);
        assert!(preview.starts_with(&"a".repeat(CONTEXT_CHARS)));
        assert_eq!(ranges, vec![[40, 46]]);
    }
}
