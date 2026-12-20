//! Công cụ xử lý text: dòng, kiểu chữ, mã hoá, tiếng Việt, JSON.
//! Mọi công cụ nhận và trả về văn bản dùng `\n`.

use base64::engine::general_purpose::{STANDARD, URL_SAFE, URL_SAFE_NO_PAD, STANDARD_NO_PAD};
use base64::Engine;
use heck::{ToKebabCase, ToLowerCamelCase, ToShoutySnakeCase, ToSnakeCase, ToUpperCamelCase};
use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use std::collections::HashSet;
use unicode_normalization::UnicodeNormalization;

/// Giống encodeURIComponent: giữ lại chữ, số và - _ . ~
const URI_COMPONENT: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'~');

pub fn transform(tool: &str, text: &str) -> Result<String, String> {
    Ok(match tool {
        // Dòng
        "sort_asc" => with_lines(text, |l| sort_lines(l, false)),
        "sort_desc" => with_lines(text, |l| sort_lines(l, true)),
        "unique" => with_lines(text, unique_lines),
        "remove_empty" => with_lines(text, |l| l.into_iter().filter(|s| !s.trim().is_empty()).map(String::from).collect()),
        "trim_trailing" => map_lines(text, |l| l.trim_end().to_owned()),
        "reverse" => with_lines(text, |l| l.into_iter().rev().map(String::from).collect()),
        // Kiểu chữ
        "upper" => text.to_uppercase(),
        "lower" => text.to_lowercase(),
        "title" => title_case(text),
        "camel" => map_lines(text, |l| keep_indent(l, |s| s.to_lower_camel_case())),
        "pascal" => map_lines(text, |l| keep_indent(l, |s| s.to_upper_camel_case())),
        "snake" => map_lines(text, |l| keep_indent(l, |s| s.to_snake_case())),
        "kebab" => map_lines(text, |l| keep_indent(l, |s| s.to_kebab_case())),
        "constant" => map_lines(text, |l| keep_indent(l, |s| s.to_shouty_snake_case())),
        // Mã hoá
        "base64_encode" => STANDARD.encode(text.as_bytes()),
        "base64_decode" => base64_decode(text)?,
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
        _ => return Err(format!("Không có công cụ \"{tool}\"")),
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

fn title_case(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut at_word_start = true;
    for c in text.chars() {
        if c.is_alphanumeric() {
            if at_word_start {
                out.extend(c.to_uppercase());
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
    fn unknown_tool() {
        assert!(transform("xyz", "").is_err());
    }
}
