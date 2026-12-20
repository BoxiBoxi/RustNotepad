//! Công cụ xử lý text: dòng, kiểu chữ, mã hoá, tiếng Việt, JSON.
//! Mọi công cụ nhận và trả về văn bản dùng `\n`.

use base64::engine::general_purpose::{STANDARD, URL_SAFE, URL_SAFE_NO_PAD, STANDARD_NO_PAD};
use base64::Engine;
use heck::{ToKebabCase, ToLowerCamelCase, ToShoutySnakeCase, ToSnakeCase, ToUpperCamelCase};
use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use sha2::Digest;
use std::collections::HashSet;
use unicode_normalization::UnicodeNormalization;

/// Giống encodeURIComponent: giữ lại chữ, số và - _ . ~
const URI_COMPONENT: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'~');

/// `tool` có thể kèm tham số sau dấu hai chấm, ví dụ `tabs_to_spaces:4`.
pub fn transform(tool: &str, text: &str) -> Result<String, String> {
    let (tool, arg) = tool.split_once(':').unwrap_or((tool, ""));
    let width: usize = arg.parse().unwrap_or(4).clamp(1, 16);
    Ok(match tool {
        // Dòng
        "sort_asc" => with_lines(text, |l| sort_lines(l, false)),
        "sort_desc" => with_lines(text, |l| sort_lines(l, true)),
        "sort_asc_cs" => with_lines(text, |mut l| {
            l.sort();
            l.into_iter().map(String::from).collect()
        }),
        "sort_desc_cs" => with_lines(text, |mut l| {
            l.sort_by(|a, b| b.cmp(a));
            l.into_iter().map(String::from).collect()
        }),
        "sort_num_asc" => with_lines(text, |l| sort_numeric(l, false)),
        "sort_num_desc" => with_lines(text, |l| sort_numeric(l, true)),
        "sort_len_asc" => with_lines(text, |mut l| {
            l.sort_by_key(|s| s.chars().count());
            l.into_iter().map(String::from).collect()
        }),
        "sort_len_desc" => with_lines(text, |mut l| {
            l.sort_by_key(|s| std::cmp::Reverse(s.chars().count()));
            l.into_iter().map(String::from).collect()
        }),
        "shuffle" => with_lines(text, shuffle_lines),
        "unique" => with_lines(text, unique_lines),
        "unique_consecutive" => with_lines(text, |mut l| {
            l.dedup();
            l.into_iter().map(String::from).collect()
        }),
        "remove_empty" => with_lines(text, |l| l.into_iter().filter(|s| !s.trim().is_empty()).map(String::from).collect()),
        "trim_trailing" => map_lines(text, |l| l.trim_end().to_owned()),
        "trim_leading" => map_lines(text, |l| l.trim_start().to_owned()),
        "trim_both" => map_lines(text, |l| l.trim().to_owned()),
        "eol_to_space" => text.trim_end_matches('\n').split('\n').map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" "),
        "tabs_to_spaces" => map_lines(text, |l| expand_tabs(l, width)),
        "spaces_to_tabs_leading" => map_lines(text, |l| leading_spaces_to_tabs(l, width)),
        "spaces_to_tabs_all" => map_lines(text, |l| l.replace(&" ".repeat(width), "\t")),
        "reverse" => with_lines(text, |l| l.into_iter().rev().map(String::from).collect()),
        // Kiểu chữ
        "upper" => text.to_uppercase(),
        "lower" => text.to_lowercase(),
        "title" => title_case(text, false),
        "title_blend" => title_case(text, true),
        "sentence" => sentence_case(text, false),
        "sentence_blend" => sentence_case(text, true),
        "invert" => text.chars().map(invert_case).collect(),
        "random" => random_case(text),
        "camel" => map_lines(text, |l| keep_indent(l, |s| s.to_lower_camel_case())),
        "pascal" => map_lines(text, |l| keep_indent(l, |s| s.to_upper_camel_case())),
        "snake" => map_lines(text, |l| keep_indent(l, |s| s.to_snake_case())),
        "kebab" => map_lines(text, |l| keep_indent(l, |s| s.to_kebab_case())),
        "constant" => map_lines(text, |l| keep_indent(l, |s| s.to_shouty_snake_case())),
        // Mã hoá
        "base64_encode" => STANDARD.encode(text.as_bytes()),
        "base64_decode" => base64_decode(text)?,
        "html_encode" => html_encode(text),
        "html_decode" => html_decode(text),
        "md5" => hex(&md5::Md5::digest(text.as_bytes())),
        "sha1" => hex(&sha1::Sha1::digest(text.as_bytes())),
        "sha256" => hex(&sha2::Sha256::digest(text.as_bytes())),
        "url_encode" => utf8_percent_encode(text, URI_COMPONENT).to_string(),
        "url_decode" => percent_decode_str(&text.replace('+', " "))
            .decode_utf8()
            .map_err(|_| "Kết quả giải mã không phải văn bản UTF-8".to_owned())?
            .into_owned(),
        // Tiếng Việt / Unicode
        "nfc" => text.nfc().collect(),
        "nfd" => text.nfd().collect(),
        "remove_diacritics" => remove_diacritics(text),
        "slug" => map_lines(text, slugify),
        // JSON
        "json_format" => serde_json::to_string_pretty(&parse_json(text)?).map_err(|e| e.to_string())?,
        "json_minify" => serde_json::to_string(&parse_json(text)?).map_err(|e| e.to_string())?,
        _ => match crate::dev_tools::transform(tool, arg, text) {
            Some(r) => r?,
            None => return Err(format!("Không có công cụ \"{tool}\"")),
        },
    })
}

/// Tách dòng, giữ nguyên dấu xuống dòng cuối văn bản nếu có.
fn with_lines(text: &str, f: impl FnOnce(Vec<&str>) -> Vec<String>) -> String {
    let (body, trailing) = match text.strip_suffix('\n') {
        Some(b) => (b, true),
        None => (text, false),
    };
    let mut out = f(body.split('\n').collect()).join("\n");
    if trailing {
        out.push('\n');
    }
    out
}

fn map_lines(text: &str, f: impl Fn(&str) -> String) -> String {
    with_lines(text, |lines| lines.into_iter().map(|l| f(l)).collect())
}

fn keep_indent(line: &str, f: impl Fn(&str) -> String) -> String {
    let body = line.trim_start();
    if body.is_empty() {
        return line.to_owned();
    }
    let indent = &line[..line.len() - body.len()];
    format!("{indent}{}", f(body))
}

/// Sắp xếp không phân biệt hoa thường và dấu trước, rồi mới xét đúng từng ký tự.
fn sort_lines(lines: Vec<&str>, desc: bool) -> Vec<String> {
    let mut keyed: Vec<(String, &str)> = lines.into_iter().map(|l| (remove_diacritics(&l.to_lowercase()), l)).collect();
    keyed.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(b.1)));
    if desc {
        keyed.reverse();
    }
    keyed.into_iter().map(|(_, l)| l.to_owned()).collect()
}

fn unique_lines(lines: Vec<&str>) -> Vec<String> {
    let mut seen = HashSet::new();
    lines.into_iter().filter(|l| seen.insert(*l)).map(String::from).collect()
}

/// Proper Case. `blend` = giữ nguyên các chữ còn lại ("iPhone" → "IPhone").
fn title_case(text: &str, blend: bool) -> String {
    let mut out = String::with_capacity(text.len());
    let mut at_word_start = true;
    for c in text.chars() {
        if c.is_alphanumeric() {
            if at_word_start {
                out.extend(c.to_uppercase());
            } else if blend {
                out.push(c);
            } else {
                out.extend(c.to_lowercase());
            }
            at_word_start = false;
        } else {
            out.push(c);
            at_word_start = c.is_whitespace() || matches!(c, '-' | '(' | '[' | '"' | '“');
        }
    }
    out
}

/// Viết hoa đầu câu: đầu văn bản, sau . ! ? … rồi khoảng trắng, và sau dòng trống.
fn sentence_case(text: &str, blend: bool) -> String {
    let mut out = String::with_capacity(text.len());
    let mut cap = true;
    let mut end_punct = false;
    let mut newlines = 0;
    for c in text.chars() {
        if c.is_alphabetic() {
            if cap {
                out.extend(c.to_uppercase());
            } else if blend {
                out.push(c);
            } else {
                out.extend(c.to_lowercase());
            }
            cap = false;
            end_punct = false;
            newlines = 0;
            continue;
        }
        out.push(c);
        if c == '\n' {
            newlines += 1;
            if newlines >= 2 {
                cap = true;
            }
        } else if !c.is_whitespace() {
            newlines = 0;
        }
        if matches!(c, '.' | '!' | '?' | '…') {
            end_punct = true;
        } else if c.is_whitespace() {
            if end_punct {
                cap = true;
            }
        } else if c.is_numeric() {
            end_punct = false;
        }
    }
    out
}

fn invert_case(c: char) -> char {
    if c.is_uppercase() {
        c.to_lowercase().next().unwrap_or(c)
    } else if c.is_lowercase() {
        c.to_uppercase().next().unwrap_or(c)
    } else {
        c
    }
}

/// Bộ sinh số ngẫu nhiên đơn giản (xorshift), đủ cho trộn dòng / chữ ngẫu nhiên.
struct Rng(u64);
impl Rng {
    fn new() -> Self {
        let seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0x9E37_79B9_7F4A_7C15);
        Rng(seed | 1)
    }
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
}

fn random_case(text: &str) -> String {
    let mut rng = Rng::new();
    text.chars()
        .flat_map(|c| -> Vec<char> {
            if rng.next() & 1 == 0 {
                c.to_uppercase().collect()
            } else {
                c.to_lowercase().collect()
            }
        })
        .collect()
}

fn shuffle_lines(lines: Vec<&str>) -> Vec<String> {
    let mut v: Vec<String> = lines.into_iter().map(String::from).collect();
    let mut rng = Rng::new();
    for i in (1..v.len()).rev() {
        let j = (rng.next() % (i as u64 + 1)) as usize;
        v.swap(i, j);
    }
    v
}

/// Sắp theo số ở đầu dòng; dòng không bắt đầu bằng số đứng cuối, giữ thứ tự cũ.
fn sort_numeric(lines: Vec<&str>, desc: bool) -> Vec<String> {
    fn leading_number(line: &str) -> Option<f64> {
        let t = line.trim_start();
        let end = t
            .char_indices()
            .take_while(|&(i, c)| c.is_ascii_digit() || c == '.' || ((c == '-' || c == '+') && i == 0))
            .map(|(i, c)| i + c.len_utf8())
            .last()?;
        t[..end].parse().ok()
    }
    let mut keyed: Vec<(Option<f64>, &str)> = lines.into_iter().map(|l| (leading_number(l), l)).collect();
    keyed.sort_by(|a, b| match (a.0, b.0) {
        (Some(x), Some(y)) => {
            let o = x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal);
            if desc { o.reverse() } else { o }
        }
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => std::cmp::Ordering::Equal,
    });
    keyed.into_iter().map(|(_, l)| l.to_owned()).collect()
}

fn expand_tabs(line: &str, width: usize) -> String {
    let mut out = String::with_capacity(line.len());
    let mut col = 0;
    for c in line.chars() {
        if c == '\t' {
            let n = width - col % width;
            out.extend(std::iter::repeat(' ').take(n));
            col += n;
        } else {
            out.push(c);
            col += 1;
        }
    }
    out
}

fn leading_spaces_to_tabs(line: &str, width: usize) -> String {
    let body = line.trim_start_matches([' ', '\t']);
    let indent = &line[..line.len() - body.len()];
    let cols = expand_tabs(indent, width).len();
    format!("{}{}{body}", "\t".repeat(cols / width), " ".repeat(cols % width))
}

fn html_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

fn html_decode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let decoded = rest.find(';').filter(|&end| end <= 10).and_then(|end| {
            let ent = &rest[1..end];
            let c = match ent {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some('\u{a0}'),
                _ if ent.starts_with("#x") || ent.starts_with("#X") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32),
                _ if ent.starts_with('#') => ent[1..].parse().ok().and_then(char::from_u32),
                _ => None,
            };
            c.map(|c| (c, end + 1))
        });
        match decoded {
            Some((c, len)) => {
                out.push(c);
                rest = &rest[len..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn base64_decode(text: &str) -> Result<String, String> {
    let cleaned: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = [&STANDARD, &STANDARD_NO_PAD, &URL_SAFE, &URL_SAFE_NO_PAD]
        .iter()
        .find_map(|engine| engine.decode(&cleaned).ok())
        .ok_or_else(|| "Không phải chuỗi Base64 hợp lệ".to_owned())?;
    String::from_utf8(bytes).map_err(|_| "Kết quả giải mã không phải văn bản UTF-8".to_owned())
}

/// "Tiếng Việt" → "Tieng Viet"
pub fn remove_diacritics(text: &str) -> String {
    text.nfd()
        .filter(|c| !('\u{0300}'..='\u{036F}').contains(c))
        .map(|c| match c {
            'đ' => 'd',
            'Đ' => 'D',
            c => c,
        })
        .nfc()
        .collect()
}

/// "Xin chào Thế Giới!" → "xin-chao-the-gioi"
pub fn slugify(text: &str) -> String {
    let plain = remove_diacritics(text).to_lowercase();
    let mut slug = String::with_capacity(plain.len());
    for c in plain.chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if !slug.ends_with('-') && !slug.is_empty() {
            slug.push('-');
        }
    }
    slug.trim_end_matches('-').to_owned()
}

fn parse_json(text: &str) -> Result<serde_json::Value, String> {
    serde_json::from_str(text).map_err(|e| format!("JSON lỗi ở dòng {}, cột {}: {e}", e.line(), e.column()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(tool: &str, text: &str) -> String {
        transform(tool, text).unwrap()
    }

    #[test]
    fn diacritics_and_slug() {
        assert_eq!(t("remove_diacritics", "Tiếng Việt Đẹp Lắm"), "Tieng Viet Dep Lam");
        assert_eq!(t("slug", "  Xin chào Thế Giới! "), "xin-chao-the-gioi");
        assert_eq!(t("slug", "Đường số 1\nCà phê sữa đá"), "duong-so-1\nca-phe-sua-da");
    }

    #[test]
    fn nfc_nfd() {
        let composed = "Báo cáo";
        let decomposed: String = composed.nfd().collect();
        assert_ne!(composed, decomposed);
        assert_eq!(t("nfc", &decomposed), composed);
        assert_eq!(t("nfd", composed), decomposed);
    }

    #[test]
    fn line_tools_keep_trailing_newline() {
        assert_eq!(t("sort_asc", "chuối\nan\nBưởi\nắng\n"), "an\nắng\nBưởi\nchuối\n");
        assert_eq!(t("sort_desc", "a\nc\nb"), "c\nb\na");
        assert_eq!(t("unique", "a\nb\na\nc\nb"), "a\nb\nc");
        assert_eq!(t("remove_empty", "a\n\n  \nb\n"), "a\nb\n");
        assert_eq!(t("trim_trailing", "a  \nb\t\n"), "a\nb\n");
        assert_eq!(t("reverse", "1\n2\n3"), "3\n2\n1");
    }

    #[test]
    fn case_tools() {
        assert_eq!(t("upper", "tiếng việt"), "TIẾNG VIỆT");
        assert_eq!(t("title", "xin CHÀO thế giới"), "Xin Chào Thế Giới");
        assert_eq!(t("camel", "user name\n  max retry count"), "userName\n  maxRetryCount");
        assert_eq!(t("snake", "userName"), "user_name");
        assert_eq!(t("kebab", "UserName"), "user-name");
        assert_eq!(t("constant", "max retry"), "MAX_RETRY");
        assert_eq!(t("pascal", "file path"), "FilePath");
    }

    #[test]
    fn encoders() {
        let s = "Xin chào & tạm biệt";
        assert_eq!(t("base64_decode", &t("base64_encode", s)), s);
        assert_eq!(t("url_encode", "a b&c/đ"), "a%20b%26c%2F%C4%91");
        assert_eq!(t("url_decode", "a%20b+c%C4%91"), "a b cđ");
        assert!(transform("base64_decode", "@@@").is_err());
    }

    #[test]
    fn json_tools() {
        let src = r#"{"b":1,"a":[1,2],"tên":"Việt"}"#;
        let pretty = t("json_format", src);
        assert!(pretty.starts_with("{\n  \"b\": 1"), "giữ thứ tự khoá: {pretty}");
        assert_eq!(t("json_minify", &pretty), src);
        let err = transform("json_format", "{\"a\": }").unwrap_err();
        assert!(err.contains("dòng 1"));
    }

    #[test]
    fn more_case_tools() {
        assert_eq!(t("title_blend", "xin chào iPhone"), "Xin Chào IPhone");
        assert_eq!(t("sentence", "XIN CHÀO. tôi là AN! bạn khỏe không? giá 3.5 đô"), "Xin chào. Tôi là an! Bạn khỏe không? Giá 3.5 đô");
        assert_eq!(t("sentence_blend", "gặp iPhone. mua nhé"), "Gặp iPhone. Mua nhé");
        assert_eq!(t("invert", "Việt NAM"), "vIỆT nam");
        let r = t("random", "abcdefgh");
        assert_eq!(r.to_lowercase(), "abcdefgh");
    }

    #[test]
    fn more_line_tools() {
        assert_eq!(t("sort_num_asc", "10 a\n2 b\nx\n-1 c\n2.5 d"), "-1 c\n2 b\n2.5 d\n10 a\nx");
        assert_eq!(t("sort_num_desc", "1\n3\n2"), "3\n2\n1");
        assert_eq!(t("sort_len_asc", "ccc\na\nbb"), "a\nbb\nccc");
        assert_eq!(t("sort_asc_cs", "b\nB\na"), "B\na\nb");
        assert_eq!(t("unique_consecutive", "a\na\nb\na"), "a\nb\na");
        let mut s: Vec<String> = t("shuffle", "1\n2\n3\n4\n5").split('\n').map(String::from).collect();
        s.sort();
        assert_eq!(s, ["1", "2", "3", "4", "5"]);
    }

    #[test]
    fn blank_tools() {
        assert_eq!(t("trim_leading", "  a\n\tb"), "a\nb");
        assert_eq!(t("trim_both", "  a  \n b "), "a\nb");
        assert_eq!(t("eol_to_space", "a\n  b\n\nc\n"), "a b c");
        assert_eq!(t("tabs_to_spaces:4", "\ta\tb"), "    a   b");
        assert_eq!(t("spaces_to_tabs_leading:4", "      x  y"), "\t  x  y");
        assert_eq!(t("spaces_to_tabs_all:2", "a  b    c"), "a\tb\t\tc");
    }

    #[test]
    fn html_and_hash() {
        assert_eq!(t("html_encode", "<a href=\"x\">Tôm & Cá</a>"), "&lt;a href=&quot;x&quot;&gt;Tôm &amp; Cá&lt;/a&gt;");
        assert_eq!(t("html_decode", "&lt;b&gt; &amp;amp; &#273; &#x1EBF; & ;"), "<b> &amp; đ ế & ;");
        assert_eq!(t("md5", "abc"), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(t("sha1", "abc"), "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(t("sha256", "abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn unknown_tool() {
        assert!(transform("xyz", "").is_err());
    }
}
