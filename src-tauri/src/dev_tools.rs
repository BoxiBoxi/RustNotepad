//! Công cụ cho dev: JSON (kiểm tra, sắp key, escape), JWT, mã hoá thêm, escape chuỗi,
//! thao tác dòng có tham số (lọc, tiền tố/hậu tố, nối/tách), trích xuất.
//! Gọi qua `text_tools::transform` với id dạng "ten" hoặc "ten:tham_so".

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use regex::Regex;
use serde_json::{Map, Value};
use sha2::Digest;

pub fn transform(tool: &str, arg: &str, text: &str) -> Option<Result<String, String>> {
    let r = match tool {
        // JSON
        "json_validate" => json_validate(text),
        "json_sort_keys" => parse(text).and_then(|v| pretty(&sort_keys(v))),
        "json_escape" => serde_json::to_string(text).map_err(|e| e.to_string()),
        "json_unescape" => json_unescape(text),
        // Bảng mã tiếng Việt cũ
        "tcvn3_to_unicode" => Ok(crate::legacy_vn::tcvn3_to_unicode(text)),
        "vni_to_unicode" => Ok(crate::legacy_vn::vni_to_unicode(text)),
        "legacy_to_unicode" => match crate::legacy_vn::guess(text) {
            Some("vni") => Ok(crate::legacy_vn::vni_to_unicode(text)),
            Some(_) => Ok(crate::legacy_vn::tcvn3_to_unicode(text)),
            None => Err("Không thấy dấu hiệu TCVN3 hay VNI trong văn bản".into()),
        },
        // XML / YAML
        "xml_format" => xml_rewrite(text, true),
        "xml_minify" => xml_rewrite(text, false),
        "yaml_to_json" => serde_yaml::from_str::<Value>(text).map_err(|e| format!("YAML lỗi: {e}")).and_then(|v| pretty(&v)),
        "json_to_yaml" => parse(text).and_then(|v| serde_yaml::to_string(&v).map_err(|e| e.to_string())),
        // JWT
        "jwt_decode" => jwt_decode(text),
        // Mã hoá
        "base64url_encode" => Ok(URL_SAFE_NO_PAD.encode(text.as_bytes())),
        "base64url_decode" => base64url_decode(text),
        "hex_encode" => Ok(text.as_bytes().iter().map(|b| format!("{b:02x}")).collect()),
        "hex_decode" => hex_decode(text),
        "sha512" => Ok(hex(&sha2::Sha512::digest(text.as_bytes()))),
        "crc32" => Ok(format!("{:08x}", crc32(text.as_bytes()))),
        // Escape chuỗi
        "js_escape" => Ok(js_escape(text)),
        "js_unescape" => Ok(unescape(text)),
        "unicode_escape" => Ok(unicode_escape(text)),
        "unicode_unescape" => Ok(unescape(text)),
        "regex_escape" => Ok(regex::escape(text)),
        "sql_escape" => Ok(text.replace('\'', "''")),
        // Dòng (có tham số)
        "filter_keep" => filter_lines(text, arg, true),
        "filter_remove" => filter_lines(text, arg, false),
        "prefix" => Ok(map_lines(text, |l| format!("{arg}{l}"))),
        "suffix" => Ok(map_lines(text, |l| format!("{l}{arg}"))),
        "wrap" => {
            let (open, close) = wrap_pair(if arg.is_empty() { "\"" } else { arg });
            Ok(map_lines(text, |l| if l.is_empty() { String::new() } else { format!("{open}{l}{close}") }))
        }
        "join_with" => Ok(lines(text).join(&unescape(arg))),
        "split_by" => {
            let sep = unescape(arg);
            if sep.is_empty() {
                return Some(Err("Chưa nhập dấu phân cách".into()));
            }
            Ok(text.split(sep.as_str()).map(str::trim).collect::<Vec<_>>().join("\n"))
        }
        "sql_in" => Ok(format!(
            "({})",
            lines(text).iter().map(|l| if is_number(l) { (*l).to_owned() } else { format!("'{}'", l.replace('\'', "''")) }).collect::<Vec<_>>().join(", ")
        )),
        "json_array" => {
            let items: Vec<Value> =
                lines(text).iter().map(|l| if is_number(l) { serde_json::from_str(l).unwrap_or(Value::String((*l).into())) } else { Value::String((*l).into()) }).collect();
            pretty(&Value::Array(items))
        }
        "count_dupes" => Ok(count_dupes(text)),
        // Trích xuất (mỗi kết quả một dòng)
        "extract_emails" => Ok(extract(text, r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")),
        "extract_urls" => Ok(extract(text, r#"(?i)\b(?:https?|ftp)://[^\s<>"'()]+[^\s<>"'().,;:!?]"#)),
        "extract_ips" => Ok(extract(text, r"\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b")),
        "extract_numbers" => Ok(extract(text, r"-?\b\d+(?:[.,]\d+)?\b")),
        _ => return None,
    };
    Some(r)
}

// ---------------------------------------------------------------- JSON

fn parse(text: &str) -> Result<Value, String> {
    serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| json_error(&e))
}

fn json_error(e: &serde_json::Error) -> String {
    // serde_json ghi "... at line X column Y": tách vị trí ra để giao diện nhảy tới chỗ lỗi
    let msg = e.to_string();
    let msg = msg.split(" at line ").next().unwrap_or(&msg).to_owned();
    format!("JSON lỗi ở dòng {}, cột {}: {}", e.line(), e.column(), msg)
}

fn pretty(v: &Value) -> Result<String, String> {
    serde_json::to_string_pretty(v).map_err(|e| e.to_string())
}

fn json_validate(text: &str) -> Result<String, String> {
    parse(text).map(|_| text.to_owned())
}

fn sort_keys(v: Value) -> Value {
    match v {
        Value::Object(m) => {
            let mut entries: Vec<(String, Value)> = m.into_iter().collect();
            entries.sort_by(|a, b| a.0.cmp(&b.0));
            Value::Object(entries.into_iter().map(|(k, v)| (k, sort_keys(v))).collect::<Map<_, _>>())
        }
        Value::Array(a) => Value::Array(a.into_iter().map(sort_keys).collect()),
        other => other,
    }
}

fn json_unescape(text: &str) -> Result<String, String> {
    let t = text.trim();
    let quoted = if t.starts_with('"') && t.ends_with('"') && t.len() >= 2 { t.to_owned() } else { format!("\"{t}\"") };
    serde_json::from_str::<String>(&quoted).map_err(|e| json_error(&e))
}

// ---------------------------------------------------------------- XML

fn xml_rewrite(text: &str, indent: bool) -> Result<String, String> {
    use quick_xml::events::{BytesText, Event};
    use quick_xml::{Reader, Writer};
    let mut reader = Reader::from_str(text.trim_start_matches('\u{feff}'));
    reader.config_mut().trim_text(true);
    let mut writer = if indent { Writer::new_with_indent(Vec::new(), b' ', 2) } else { Writer::new(Vec::new()) };
    loop {
        let ev = reader.read_event().map_err(|e| {
            let pos = reader.buffer_position() as usize;
            let before = &text[..pos.min(text.len())];
            let line = before.matches('\n').count() + 1;
            let col = before.len() - before.rfind('\n').map(|i| i + 1).unwrap_or(0) + 1;
            format!("XML lỗi ở dòng {line}, cột {col}: {e}")
        })?;
        match ev {
            Event::Eof => break,
            // giữ nguyên khoảng trắng đáng kể bên trong chữ
            Event::Text(t) if t.is_empty() => {}
            Event::Text(t) => writer.write_event(Event::Text(BytesText::from_escaped(String::from_utf8_lossy(&t).into_owned()))).map_err(|e| e.to_string())?,
            other => writer.write_event(other).map_err(|e| e.to_string())?,
        }
    }
    let mut out = String::from_utf8(writer.into_inner()).map_err(|e| e.to_string())?;
    if indent {
        out.push('\n');
    }
    Ok(out)
}

// ---------------------------------------------------------------- JWT

fn base64url_decode_bytes(s: &str) -> Result<Vec<u8>, String> {
    let s: String = s.trim().chars().filter(|c| !c.is_whitespace()).collect();
    let s = s.trim_end_matches('=');
    URL_SAFE_NO_PAD
        .decode(s)
        .or_else(|_| STANDARD.decode(pad(s)))
        .map_err(|_| "Không phải Base64URL hợp lệ".to_owned())
}

fn pad(s: &str) -> String {
    let mut s = s.to_owned();
    while s.len() % 4 != 0 {
        s.push('=');
    }
    s
}

fn base64url_decode(text: &str) -> Result<String, String> {
    String::from_utf8(base64url_decode_bytes(text)?).map_err(|_| "Kết quả giải mã không phải văn bản UTF-8".to_owned())
}

fn jwt_decode(text: &str) -> Result<String, String> {
    let token = text.trim().trim_start_matches("Bearer ").trim();
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() < 2 {
        return Err("Không phải JWT (cần dạng header.payload.signature)".into());
    }
    let part = |i: usize| -> Result<Value, String> {
        let bytes = base64url_decode_bytes(parts[i])?;
        serde_json::from_slice(&bytes).map_err(|_| "Phần JWT không phải JSON".to_owned())
    };
    let header = part(0)?;
    let payload = part(1)?;
    let mut out = format!("// Header\n{}\n\n// Payload\n{}\n", pretty(&header)?, pretty(&payload)?);
    let mut dates = Vec::new();
    for key in ["iat", "nbf", "exp"] {
        if let Some(n) = payload.get(key).and_then(Value::as_i64) {
            dates.push(format!("// {key}: {} UTC", unix_to_utc(n)));
        }
    }
    if !dates.is_empty() {
        out.push('\n');
        out.push_str(&dates.join("\n"));
        out.push('\n');
    }
    out.push_str(&format!("\n// Chữ ký (chưa kiểm tra): {}\n", parts.get(2).copied().unwrap_or("")));
    Ok(out)
}

/// Unix giây → "YYYY-MM-DD HH:MM:SS" (UTC), không cần thư viện ngày giờ.
fn unix_to_utc(secs: i64) -> String {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // thuật toán civil_from_days (Howard Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02}", rem / 3600, rem % 3600 / 60, rem % 60)
}

// ---------------------------------------------------------------- mã hoá

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hex_decode(text: &str) -> Result<String, String> {
    let clean: String = text.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    let clean = clean.strip_prefix("0x").unwrap_or(&clean);
    if clean.len() % 2 != 0 {
        return Err("Chuỗi hex phải có số ký tự chẵn".into());
    }
    let bytes: Result<Vec<u8>, _> = (0..clean.len()).step_by(2).map(|i| u8::from_str_radix(&clean[i..i + 2], 16)).collect();
    String::from_utf8(bytes.map_err(|_| "Chuỗi hex không hợp lệ".to_owned())?).map_err(|_| "Kết quả giải mã không phải văn bản UTF-8".to_owned())
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc = !0u32;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

// ---------------------------------------------------------------- escape

fn js_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\'' => out.push_str("\\'"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\0' => out.push_str("\\0"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\x{:02x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn unicode_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if c.is_ascii() {
            out.push(c);
        } else {
            let mut buf = [0u16; 2];
            for unit in c.encode_utf16(&mut buf) {
                out.push_str(&format!("\\u{:04x}", unit));
            }
        }
    }
    out
}

/// Hiểu \n \r \t \0 \' \" \\ \xHH \uHHHH (cả cặp surrogate) và \u{H…}.
pub fn unescape(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut pending_high: Option<u32> = None;
    let mut i = 0;
    let hex_at = |from: usize, n: usize| -> Option<u32> {
        if from + n > chars.len() {
            return None;
        }
        let s: String = chars[from..from + n].iter().collect();
        u32::from_str_radix(&s, 16).ok()
    };
    while i < chars.len() {
        let c = chars[i];
        if c != '\\' || i + 1 >= chars.len() {
            out.push(c);
            i += 1;
            continue;
        }
        let n = chars[i + 1];
        i += 2;
        let code = match n {
            'n' => Some('\n' as u32),
            'r' => Some('\r' as u32),
            't' => Some('\t' as u32),
            '0' => Some(0),
            'b' => Some(8),
            'f' => Some(12),
            'v' => Some(11),
            'x' => hex_at(i, 2).inspect(|_| i += 2),
            'u' if chars.get(i) == Some(&'{') => {
                let end = chars[i..].iter().position(|&c| c == '}').map(|p| p + i);
                match end {
                    Some(e) => {
                        let v = u32::from_str_radix(&chars[i + 1..e].iter().collect::<String>(), 16).ok();
                        i = e + 1;
                        v
                    }
                    None => None,
                }
            }
            'u' => hex_at(i, 4).inspect(|_| i += 4),
            other => Some(other as u32),
        };
        match code {
            Some(u) if (0xD800..0xDC00).contains(&u) => pending_high = Some(u),
            Some(u) if (0xDC00..0xE000).contains(&u) => {
                if let Some(h) = pending_high.take() {
                    if let Some(c) = char::from_u32(0x10000 + ((h - 0xD800) << 10) + (u - 0xDC00)) {
                        out.push(c);
                    }
                }
            }
            Some(u) => {
                pending_high = None;
                out.push(char::from_u32(u).unwrap_or('\u{fffd}'));
            }
            None => {
                out.push('\\');
                out.push(n);
            }
        }
    }
    out
}

// ---------------------------------------------------------------- dòng

fn lines(text: &str) -> Vec<&str> {
    text.lines().map(str::trim).filter(|l| !l.is_empty()).collect()
}

fn map_lines(text: &str, f: impl Fn(&str) -> String) -> String {
    let (body, trailing) = match text.strip_suffix('\n') {
        Some(b) => (b, true),
        None => (text, false),
    };
    let mut out = body.split('\n').map(|l| {
        let (l, cr) = l.strip_suffix('\r').map(|x| (x, "\r")).unwrap_or((l, ""));
        format!("{}{cr}", f(l))
    }).collect::<Vec<_>>().join("\n");
    if trailing {
        out.push('\n');
    }
    out
}

fn wrap_pair(arg: &str) -> (String, String) {
    match arg {
        "(" | "()" => ("(".into(), ")".into()),
        "[" | "[]" => ("[".into(), "]".into()),
        "{" | "{}" => ("{".into(), "}".into()),
        "<" | "<>" => ("<".into(), ">".into()),
        _ => (arg.into(), arg.into()),
    }
}

fn is_number(s: &str) -> bool {
    let s = s.trim();
    !s.is_empty() && s.parse::<f64>().is_ok() && !s.starts_with('+') && !(s.len() > 1 && s.starts_with('0') && !s.starts_with("0."))
}

/// Mẫu dạng /…/ là regex (thêm i sau dấu / cuối để không phân biệt hoa thường), còn lại là chữ thường.
fn pattern(arg: &str) -> Result<Regex, String> {
    if let Some(rest) = arg.strip_prefix('/') {
        if let Some(end) = rest.rfind('/') {
            let (body, flags) = (&rest[..end], &rest[end + 1..]);
            let src = if flags.contains('i') { format!("(?i){body}") } else { body.to_owned() };
            return Regex::new(&src).map_err(|e| format!("Biểu thức regex không hợp lệ: {e}"));
        }
    }
    Regex::new(&format!("(?i){}", regex::escape(arg))).map_err(|e| e.to_string())
}

fn filter_lines(text: &str, arg: &str, keep: bool) -> Result<String, String> {
    if arg.is_empty() {
        return Err("Chưa nhập nội dung cần lọc".into());
    }
    let re = pattern(arg)?;
    let trailing = text.ends_with('\n');
    let mut out = text.lines().filter(|l| re.is_match(l) == keep).collect::<Vec<_>>().join("\n");
    if trailing && !out.is_empty() {
        out.push('\n');
    }
    Ok(out)
}

fn count_dupes(text: &str) -> String {
    let mut order: Vec<&str> = Vec::new();
    let mut counts: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    for l in text.lines() {
        let e = counts.entry(l).or_insert(0);
        if *e == 0 {
            order.push(l);
        }
        *e += 1;
    }
    order.sort_by(|a, b| counts[b].cmp(&counts[a]));
    let w = counts.values().max().map(|n| n.to_string().len()).unwrap_or(1);
    order.iter().map(|l| format!("{:>w$}  {l}", counts[l])).collect::<Vec<_>>().join("\n") + "\n"
}

fn extract(text: &str, re: &str) -> String {
    let re = Regex::new(re).expect("regex trích xuất");
    let mut seen = std::collections::HashSet::new();
    let found: Vec<&str> = re.find_iter(text).map(|m| m.as_str()).filter(|s| seen.insert(*s)).collect();
    if found.is_empty() {
        String::new()
    } else {
        found.join("\n") + "\n"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(tool: &str, arg: &str, text: &str) -> String {
        transform(tool, arg, text).unwrap().unwrap()
    }

    #[test]
    fn json_tools() {
        assert_eq!(run("json_sort_keys", "", r#"{"b":1,"a":{"d":2,"c":3}}"#), "{\n  \"a\": {\n    \"c\": 3,\n    \"d\": 2\n  },\n  \"b\": 1\n}");
        let err = transform("json_validate", "", "{\n  \"a\": 1,\n}").unwrap().unwrap_err();
        assert!(err.starts_with("JSON lỗi ở dòng 3, cột 1"), "{err}");
        assert_eq!(run("json_escape", "", "a\"b\nc"), r#""a\"b\nc""#);
        assert_eq!(run("json_unescape", "", r#"a\"b\nc"#), "a\"b\nc");
    }

    #[test]
    fn xml_yaml() {
        assert_eq!(run("xml_format", "", "<a><b x=\"1\">hi</b><c/></a>"), "<a>\n  <b x=\"1\">hi</b>\n  <c/>\n</a>\n");
        assert_eq!(run("xml_minify", "", "<a>\n  <b>hi</b>\n</a>"), "<a><b>hi</b></a>");
        let err = transform("xml_format", "", "<a>\n<b></a>").unwrap().unwrap_err();
        assert!(err.starts_with("XML lỗi ở dòng 2"), "{err}");
        assert_eq!(run("yaml_to_json", "", "a: 1\nb: [x, y]\n"), "{\n  \"a\": 1,\n  \"b\": [\n    \"x\",\n    \"y\"\n  ]\n}");
        assert_eq!(run("json_to_yaml", "", r#"{"a":1,"b":["x"]}"#), "a: 1\nb:\n- x\n");
    }

    #[test]
    fn jwt() {
        // {"alg":"HS256","typ":"JWT"} . {"sub":"1","exp":1766217600}
        let tok = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIiwiZXhwIjoxNzY2MjE3NjAwfQ.sig";
        let out = run("jwt_decode", "", tok);
        assert!(out.contains("\"alg\": \"HS256\""));
        assert!(out.contains("// exp: 2025-12-20 08:00:00 UTC"), "{out}");
    }

    #[test]
    fn encodings() {
        assert_eq!(run("crc32", "", "123456789"), "cbf43926");
        assert_eq!(run("hex_decode", "", &run("hex_encode", "", "Việt")), "Việt");
        assert_eq!(run("base64url_decode", "", &run("base64url_encode", "", "a?b>c")), "a?b>c");
        assert_eq!(run("unicode_escape", "", "Việt 😀"), "Vi\\u1ec7t \\ud83d\\ude00");
        assert_eq!(run("unicode_unescape", "", "Vi\\u1ec7t \\ud83d\\ude00 \\u{1F600}"), "Việt 😀 😀");
        assert_eq!(run("js_unescape", "", &run("js_escape", "", "a'b\"c\\\n\t")), "a'b\"c\\\n\t");
    }

    #[test]
    fn line_tools() {
        assert_eq!(run("filter_keep", "err", "ok\nERROR 1\nfine\nerr 2\n"), "ERROR 1\nerr 2\n");
        assert_eq!(run("filter_remove", "/^\\d+$/", "1\na\n22\nb"), "a\nb");
        assert_eq!(run("sql_in", "", "1\nAn\nO'Neil\n"), "(1, 'An', 'O''Neil')");
        assert_eq!(run("json_array", "", "1\nAn\n"), "[\n  1,\n  \"An\"\n]");
        assert_eq!(run("wrap", "(", "a\nb\n"), "(a)\n(b)\n");
        assert_eq!(run("join_with", ", ", "a\nb\n\nc"), "a, b, c");
        assert_eq!(run("split_by", ",", "a, b,c"), "a\nb\nc");
        assert_eq!(run("count_dupes", "", "x\ny\nx\n"), "2  x\n1  y\n");
        assert_eq!(run("extract_emails", "", "mail a@b.co and c.d@e.org, a@b.co"), "a@b.co\nc.d@e.org\n");
    }
}
