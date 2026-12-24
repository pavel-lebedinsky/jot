//! Find in Files: a search across every text file in a folder, honouring
//! `.gitignore`, with results shaped for display.

use std::{fs, path::Path, path::PathBuf};

use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

use crate::{
    error::{AppError, Result},
    workspace,
};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchQuery {
    pub pattern: String,
    pub case_sensitive: bool,
    /// Treat `pattern` as a regular expression instead of literal text.
    pub regex: bool,
    pub whole_word: bool,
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
        let (matches, count, cut) = search_text(&text, &regex, remaining, limits.max_preview_chars);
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
    }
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
