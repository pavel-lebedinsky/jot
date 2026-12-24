//! Text in any encoding, and files that are not text at all.
//!
//! One rule keeps saving safe: a file is opened as text in an encoding only if
//! writing that text back gives exactly the bytes that were read. Anything
//! else is opened as bytes, each shown to the editor as the character of the
//! same number (U+0000–U+00FF), so it can be changed and written back exactly.

use chardetng::{EncodingDetector, Iso2022JpDetection, Utf8Detection};
use encoding_rs::Encoding;

/// The "encoding" of a file edited as bytes.
pub const BINARY: &str = "binary";
pub const UTF_8: &str = "UTF-8";

/// Bytes looked at to tell text from binary.
const SAMPLE: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Decoded {
    pub content: String,
    pub encoding: String,
    /// The file starts with a byte-order mark, which is kept when saving.
    pub bom: bool,
}

fn bom_of(name: &str) -> &'static [u8] {
    match name {
        "UTF-8" => &[0xEF, 0xBB, 0xBF],
        "UTF-16LE" => &[0xFF, 0xFE],
        "UTF-16BE" => &[0xFE, 0xFF],
        "UTF-32LE" => &[0xFF, 0xFE, 0, 0],
        "UTF-32BE" => &[0, 0, 0xFE, 0xFF],
        _ => &[],
    }
}

/// The DOS code pages `encoding_rs` does not have (it has IBM866).
fn dos_number(name: &str) -> Option<u16> {
    let number = name.strip_prefix("IBM")?.parse().ok()?;
    matches!(number, 437 | 737 | 850 | 852 | 855 | 857 | 865).then_some(number)
}

fn dos_decode(name: &str, bytes: &[u8]) -> Option<Option<String>> {
    let table = oem_cp::code_table::DECODING_TABLE_CP_MAP.get(&dos_number(name)?)?;
    Some(table.decode_string_checked(bytes))
}

fn web_encoding(name: &str) -> Option<&'static Encoding> {
    Encoding::for_label(name.as_bytes()).filter(|found| found.name() == name)
}

/// The text of `body` (no byte-order mark) in `name`; `None` if it is not
/// valid there.
fn decode_body(body: &[u8], name: &str) -> Option<String> {
    match name {
        "UTF-8" => String::from_utf8(body.to_vec()).ok(),
        "UTF-16LE" | "UTF-16BE" => {
            if !body.len().is_multiple_of(2) {
                return None;
            }
            let units: Vec<u16> = body
                .as_chunks::<2>()
                .0
                .iter()
                .map(|&pair| {
                    if name == "UTF-16LE" {
                        u16::from_le_bytes(pair)
                    } else {
                        u16::from_be_bytes(pair)
                    }
                })
                .collect();
            String::from_utf16(&units).ok()
        }
        "UTF-32LE" | "UTF-32BE" => {
            if !body.len().is_multiple_of(4) {
                return None;
            }
            body.as_chunks::<4>()
                .0
                .iter()
                .map(|&quad| {
                    char::from_u32(if name == "UTF-32LE" {
                        u32::from_le_bytes(quad)
                    } else {
                        u32::from_be_bytes(quad)
                    })
                })
                .collect()
        }
        _ => match dos_decode(name, body) {
            Some(text) => text,
            None => web_encoding(name)?
                .decode_without_bom_handling_and_without_replacement(body)
                .map(std::borrow::Cow::into_owned),
        },
    }
}

/// `content` as the bytes of a file; `Err` with a character `name` lacks.
pub fn encode(content: &str, name: &str, bom: bool) -> Result<Vec<u8>, EncodeError> {
    let mut out = if bom {
        bom_of(name).to_vec()
    } else {
        Vec::new()
    };
    match name {
        BINARY => {
            for char in content.chars() {
                out.push(u8::try_from(char).map_err(|_| EncodeError::Missing(char))?);
            }
        }
        "UTF-8" => out.extend_from_slice(content.as_bytes()),
        "UTF-16LE" => out.extend(content.encode_utf16().flat_map(u16::to_le_bytes)),
        "UTF-16BE" => out.extend(content.encode_utf16().flat_map(u16::to_be_bytes)),
        "UTF-32LE" => out.extend(content.chars().flat_map(|c| u32::from(c).to_le_bytes())),
        "UTF-32BE" => out.extend(content.chars().flat_map(|c| u32::from(c).to_be_bytes())),
        _ => {
            if let Some(number) = dos_number(name) {
                let table = oem_cp::code_table::ENCODING_TABLE_CP_MAP
                    .get(&number)
                    .ok_or(EncodeError::Unknown)?;
                for char in content.chars() {
                    out.push(match u8::try_from(char) {
                        Ok(byte) if byte < 0x80 => byte,
                        _ => *table.get(&char).ok_or(EncodeError::Missing(char))?,
                    });
                }
            } else {
                let encoding = web_encoding(name).ok_or(EncodeError::Unknown)?;
                let (bytes, _, unmappable) = encoding.encode(content);
                if unmappable {
                    let missing = content
                        .chars()
                        .find(|c| encoding.encode(c.encode_utf8(&mut [0; 4])).2)
                        .unwrap_or('\u{FFFD}');
                    return Err(EncodeError::Missing(missing));
                }
                out.extend_from_slice(&bytes);
            }
        }
    }
    Ok(out)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EncodeError {
    /// The encoding has no such character.
    Missing(char),
    Unknown,
}

/// `bytes` read as `name`, if that loses nothing.
pub fn decode_as(bytes: &[u8], name: &str) -> Option<Decoded> {
    if name == BINARY {
        return Some(as_binary(bytes));
    }
    let mark = bom_of(name);
    let bom = !mark.is_empty() && bytes.starts_with(mark);
    let body = if bom { &bytes[mark.len()..] } else { bytes };
    let content = decode_body(body, name)?;
    (encode(&content, name, bom).ok()? == bytes).then(|| Decoded {
        content,
        encoding: name.to_owned(),
        bom,
    })
}

pub fn as_binary(bytes: &[u8]) -> Decoded {
    Decoded {
        content: bytes.iter().map(|&byte| char::from(byte)).collect(),
        encoding: BINARY.to_owned(),
        bom: false,
    }
}

/// UTF-16 or UTF-32 without a byte-order mark, told by where the zeros are.
fn wide_encoding(sample: &[u8]) -> Option<&'static str> {
    if sample.len() < 4 {
        return None;
    }
    let zeros = |step: usize, at: usize| {
        let total = sample.len() / step;
        let zero = sample.chunks_exact(step).filter(|c| c[at] == 0).count();
        zero * 100 / total.max(1)
    };
    if zeros(4, 2) > 95 && zeros(4, 3) > 95 && zeros(4, 0) < 50 {
        return Some("UTF-32LE");
    }
    if zeros(4, 0) > 95 && zeros(4, 1) > 95 && zeros(4, 3) < 50 {
        return Some("UTF-32BE");
    }
    if zeros(2, 1) > 40 && zeros(2, 0) < 5 {
        return Some("UTF-16LE");
    }
    if zeros(2, 0) > 40 && zeros(2, 1) < 5 {
        return Some("UTF-16BE");
    }
    None
}

/// Zero bytes, or many control bytes that text has no use for.
fn looks_binary(sample: &[u8]) -> bool {
    let odd = sample
        .iter()
        .filter(|&&byte| byte < 0x20 && !matches!(byte, 8 | 9 | 10 | 12 | 13 | 27))
        .count();
    sample.contains(&0) || odd * 20 > sample.len()
}

/// The best reading of `bytes`: text in the likeliest encoding, or bytes.
pub fn detect(bytes: &[u8]) -> Decoded {
    // UTF-32LE's mark begins with UTF-16LE's, so it is tried first.
    for name in ["UTF-8", "UTF-32LE", "UTF-32BE", "UTF-16LE", "UTF-16BE"] {
        if bytes.starts_with(bom_of(name))
            && let Some(found) = decode_as(bytes, name)
        {
            return found;
        }
    }
    let sample = &bytes[..bytes.len().min(SAMPLE)];
    if let Some(found) = wide_encoding(sample).and_then(|name| decode_as(bytes, name)) {
        // Zeros in a regular pattern are also common in binary formats.
        if !looks_binary(found.content.as_bytes()) {
            return found;
        }
    }
    if looks_binary(sample) {
        return as_binary(bytes);
    }
    if let Some(found) = decode_as(bytes, UTF_8) {
        return found;
    }
    let mut detector = EncodingDetector::new(Iso2022JpDetection::Allow);
    detector.feed(bytes, true);
    let guess = detector.guess(None, Utf8Detection::Allow).name();
    decode_as(bytes, guess)
        .or_else(|| decode_as(bytes, "windows-1252"))
        .unwrap_or_else(|| as_binary(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bytes(text: &str, name: &str, bom: bool) -> Vec<u8> {
        encode(text, name, bom).unwrap()
    }

    #[test]
    fn every_listed_encoding_round_trips() {
        for name in [
            "UTF-8",
            "UTF-16LE",
            "UTF-16BE",
            "UTF-32LE",
            "UTF-32BE",
            "windows-1250",
            "windows-1251",
            "windows-1252",
            "ISO-8859-2",
            "KOI8-R",
            "KOI8-U",
            "IBM866",
            "IBM437",
            "IBM737",
            "IBM850",
            "IBM852",
            "IBM855",
            "IBM857",
            "IBM865",
            "macintosh",
            "Shift_JIS",
            "EUC-JP",
            "EUC-KR",
            "GBK",
            "gb18030",
            "Big5",
        ] {
            let data = bytes("plain text, 1 2 3\n", name, false);
            let found = decode_as(&data, name).unwrap_or_else(|| panic!("{name}"));
            assert_eq!(found.content, "plain text, 1 2 3\n", "{name}");
        }
    }

    #[test]
    fn detects_marked_and_unmarked_unicode() {
        let text = "Hello, мир\n";
        for name in ["UTF-8", "UTF-16LE", "UTF-16BE", "UTF-32LE", "UTF-32BE"] {
            let found = detect(&bytes(text, name, true));
            assert_eq!(
                (found.content.as_str(), found.encoding.as_str(), found.bom),
                (text, name, true)
            );
        }
        let plain = "Only English words here.\n".repeat(4);
        for name in ["UTF-16LE", "UTF-16BE", "UTF-32LE", "UTF-32BE"] {
            assert_eq!(detect(&bytes(&plain, name, false)).encoding, name);
        }
    }

    #[test]
    fn detects_legacy_encodings() {
        let russian = "Съешь же ещё этих мягких французских булок, да выпей чаю. ".repeat(3);
        for name in ["windows-1251", "KOI8-R", "IBM866"] {
            let found = detect(&bytes(&russian, name, false));
            // KOI8-U is KOI8-R with Ukrainian letters added.
            assert_eq!(found.encoding.replace("KOI8-U", "KOI8-R"), name);
            assert_eq!(found.content, russian);
        }
        let japanese = "これは日本語の文章です。エンコーディングを判定します。".repeat(3);
        for name in ["Shift_JIS", "EUC-JP"] {
            assert_eq!(detect(&bytes(&japanese, name, false)).encoding, name);
        }
    }

    #[test]
    fn opens_binary_files_as_bytes() {
        let data: Vec<u8> = (0..=255).collect();
        let found = detect(&data);
        assert_eq!(found.encoding, BINARY);
        assert_eq!(found.content.chars().count(), 256);
        assert_eq!(encode(&found.content, BINARY, false).unwrap(), data);
        assert_eq!(detect(b"\x7fELF\x02\x01\x01\0\0\0").encoding, BINARY);
    }

    #[test]
    fn never_loses_bytes_whatever_it_guesses() {
        // A small generator: the same "random" files on every run.
        let mut seed = 0x2545_F491_u32;
        for length in 1..400 {
            let data: Vec<u8> = (0..length)
                .map(|_| {
                    seed ^= seed << 13;
                    seed ^= seed >> 17;
                    seed ^= seed << 5;
                    // Mostly high bytes, to tempt the guesser.
                    (seed % 160) as u8 + 0x60
                })
                .collect();
            let found = detect(&data);
            assert_eq!(encode(&found.content, &found.encoding, found.bom), Ok(data));
        }
    }

    #[test]
    fn says_which_character_cannot_be_saved() {
        assert_eq!(
            encode("a€Ω", "windows-1251", false),
            Err(EncodeError::Missing('Ω'))
        );
        assert_eq!(encode("é", "IBM866", false), Err(EncodeError::Missing('é')));
        assert_eq!(encode("x", "no-such", false), Err(EncodeError::Unknown));
    }

    #[test]
    fn refuses_a_reading_that_would_lose_bytes() {
        assert_eq!(decode_as(&[0xFF, 0x41], UTF_8), None);
        assert_eq!(decode_as(&[0x41], "UTF-16LE"), None);
        assert_eq!(decode_as(&[0x81, 0x20], "Shift_JIS"), None);
    }
}
