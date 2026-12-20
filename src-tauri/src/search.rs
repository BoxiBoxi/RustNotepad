//! Tìm / thay trong thư mục (Find in Files).
//! Duyệt thư mục bằng `ignore` (tôn trọng .gitignore, bỏ file ẩn), khớp bằng `regex`.
//! Mỗi file được giải mã theo bảng mã của nó; khi thay thì ghi lại đúng bảng mã,
//! BOM và kiểu xuống dòng cũ.

use crate::document;
use ignore::overrides::OverrideBuilder;
use ignore::WalkBuilder;
use regex::{NoExpand, Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use std::path::Path;

const MAX_FILE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_MATCHES: usize = 20_000;
const MAX_LINE_CHARS: usize = 300;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    pub query: String,
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default)]
    pub dot_all: bool,
    /// Mẫu file cần tìm, cách nhau bởi dấu phẩy: "*.rs, *.toml". Trống = mọi file.
    #[serde(default)]
    pub include: String,
    /// Mẫu cần bỏ qua: "target, *.min.js"
    #[serde(default)]
    pub exclude: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineHit {
    /// Số dòng, đếm từ 1
    pub line: usize,
    /// Nội dung dòng (cắt bớt nếu quá dài)
    pub text: String,
    /// Vị trí khớp trong `text`, tính theo đơn vị UTF-16 (giống chỉ số chuỗi JS)
    pub ranges: Vec<(usize, usize)>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHit {
    pub path: String,
    pub hits: Vec<LineHit>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub files: Vec<FileHit>,
    pub total_matches: usize,
    pub files_searched: usize,
    pub truncated: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceResult {
    pub files_changed: usize,
    pub replacements: usize,
    pub changed_paths: Vec<String>,
    pub skipped: Vec<String>,
}

pub fn build_regex(o: &SearchOptions) -> Result<Regex, String> {
    if o.query.is_empty() {
        return Err("Chưa nhập nội dung cần tìm".into());
    }
    let mut pattern = if o.regex { o.query.clone() } else { regex::escape(&o.query) };
    if o.whole_word {
        pattern = format!(r"\b(?:{pattern})\b");
    }
    RegexBuilder::new(&pattern)
        .case_insensitive(!o.case_sensitive)
        .multi_line(true)
        .dot_matches_new_line(o.dot_all)
        .build()
        .map_err(|e| format!("Biểu thức regex không hợp lệ: {e}"))
}

fn split_patterns(s: &str) -> impl Iterator<Item = &str> {
    s.split([',', ';']).map(str::trim).filter(|p| !p.is_empty())
}

fn walker(dir: &str, o: &SearchOptions) -> Result<ignore::Walk, String> {
    let root = Path::new(dir);
    if !root.is_dir() {
        return Err(format!("Không tìm thấy thư mục {dir}"));
    }
    let mut ob = OverrideBuilder::new(root);
    for p in split_patterns(&o.include) {
        ob.add(p).map_err(|e| format!("Mẫu file không hợp lệ \"{p}\": {e}"))?;
    }
    for p in split_patterns(&o.exclude) {
        let p = p.trim_end_matches(['/', '\\']);
        ob.add(&format!("!{p}")).map_err(|e| format!("Mẫu bỏ qua không hợp lệ \"{p}\": {e}"))?;
    }
    let overrides = ob.build().map_err(|e| e.to_string())?;
    Ok(WalkBuilder::new(root).hidden(true).git_ignore(true).overrides(overrides).build())
}

/// Đọc file văn bản; bỏ qua file nhị phân và file quá lớn.
fn read_text(path: &Path) -> Option<document::Decoded> {
    let meta = path.metadata().ok()?;
    if meta.len() > MAX_FILE_BYTES {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    let head = &bytes[..bytes.len().min(8000)];
    // UTF-16 có BOM chứa byte 0 nhưng vẫn là văn bản
    if head.contains(&0) && encoding_rs::Encoding::for_bom(&bytes).is_none() {
        return None;
    }
    let mut d = document::decode(&bytes, None);
    d.text = document::normalize_newlines(&d.text);
    Some(d)
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Tìm các vùng khớp trong một văn bản, gom theo dòng.
pub fn find_in_text(re: &Regex, text: &str, budget: usize) -> Vec<LineHit> {
    let line_starts: Vec<usize> = std::iter::once(0).chain(text.match_indices('\n').map(|(i, _)| i + 1)).collect();
    let mut hits: Vec<LineHit> = Vec::new();
    let mut count = 0;
    for m in re.find_iter(text) {
        if m.start() == m.end() {
            continue;
        }
        if count >= budget {
            break;
        }
        count += 1;
        let idx = line_starts.partition_point(|&s| s <= m.start()) - 1;
        let start = line_starts[idx];
        let end = text[start..].find('\n').map(|i| start + i).unwrap_or(text.len());
        let line = &text[start..end];
        let shown: String = line.chars().take(MAX_LINE_CHARS).collect();
        let shown_len = utf16_len(&shown);
        let from = utf16_len(&text[start..m.start()]);
        let to = utf16_len(&text[start..m.end().min(end)]);
        let range = (from.min(shown_len), to.min(shown_len).max(from.min(shown_len)));
        match hits.last_mut() {
            Some(h) if h.line == idx + 1 => h.ranges.push(range),
            _ => hits.push(LineHit { line: idx + 1, text: shown, ranges: vec![range] }),
        }
    }
    hits
}

pub fn find(dir: &str, o: &SearchOptions) -> Result<SearchResult, String> {
    let re = build_regex(o)?;
    let mut result = SearchResult { files: Vec::new(), total_matches: 0, files_searched: 0, truncated: false };
    for entry in walker(dir, o)? {
        let Ok(entry) = entry else { continue };
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let Some(doc) = read_text(entry.path()) else { continue };
        result.files_searched += 1;
        let budget = MAX_MATCHES - result.total_matches;
        let hits = find_in_text(&re, &doc.text, budget);
        if hits.is_empty() {
            continue;
        }
        result.total_matches += hits.iter().map(|h| h.ranges.len()).sum::<usize>();
        result.files.push(FileHit { path: entry.path().to_string_lossy().into_owned(), hits });
        if result.total_matches >= MAX_MATCHES {
            result.truncated = true;
            break;
        }
    }
    Ok(result)
}

pub fn replace(dir: &str, o: &SearchOptions, replacement: &str) -> Result<ReplaceResult, String> {
    let re = build_regex(o)?;
    let mut result = ReplaceResult { files_changed: 0, replacements: 0, changed_paths: Vec::new(), skipped: Vec::new() };
    for entry in walker(dir, o)? {
        let Ok(entry) = entry else { continue };
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let path = entry.path();
        let Some(doc) = read_text(path) else { continue };
        let n = re.find_iter(&doc.text).filter(|m| m.start() != m.end()).count();
        if n == 0 {
            continue;
        }
        let path_str = path.to_string_lossy().into_owned();
        if doc.had_errors {
            // giải mã không trọn vẹn: ghi lại sẽ làm hỏng file
            result.skipped.push(format!("{path_str}: có byte không đọc được theo {}", doc.encoding.name()));
            continue;
        }
        let new_text = if o.regex {
            re.replace_all(&doc.text, replacement)
        } else {
            re.replace_all(&doc.text, NoExpand(replacement))
        };
        // kiểu xuống dòng gốc: đọc lại từ bytes vì doc.text đã chuẩn hoá về \n
        let raw = std::fs::read(path).map_err(|e| e.to_string())?;
        let line_ending = document::detect_line_ending(&document::decode(&raw, Some(doc.encoding)).text);
        match document::save(&path_str, &new_text, doc.encoding.name(), doc.bom, line_ending) {
            Ok(()) => {
                result.files_changed += 1;
                result.replacements += n;
                result.changed_paths.push(path_str);
            }
            Err(e) => result.skipped.push(e),
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const CU: &str = "Bảng mã: encoding Windows-1258. Cộng hoà xã hội chủ nghĩa Việt Nam. Độc lập, tự do, hạnh phúc. Tiếng Việt có dấu rất đẹp, người dùng gõ chữ hằng ngày.";

    fn opts(query: &str) -> SearchOptions {
        SearchOptions {
            query: query.into(),
            regex: false,
            case_sensitive: false,
            whole_word: false,
            dot_all: false,
            include: String::new(),
            exclude: String::new(),
        }
    }

    fn fixture(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("rnp-search-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::create_dir_all(dir.join("target")).unwrap();
        fs::write(dir.join("src/main.rs"), "fn main() {\n    let encoding = 1;\n    detect_encoding(encoding);\n}\n").unwrap();
        fs::write(dir.join("ghi-chu.md"), "Tiếng Việt có dấu\r\nEncoding là bảng mã\r\n").unwrap();
        fs::write(dir.join("target/out.rs"), "encoding").unwrap();
        fs::write(dir.join("blob.bin"), [0u8, 1, 2, b'e', b'n', b'c']).unwrap();
        let bytes = document::encode(CU, "windows-1258", false, "LF").unwrap();
        fs::write(dir.join("cu.txt"), bytes).unwrap();
        dir
    }

    #[test]
    fn literal_whole_word_case_and_filters() {
        let dir = fixture("find");
        let d = dir.to_str().unwrap();

        let r = find(d, &opts("encoding")).unwrap();
        // main.rs (3), ghi-chu.md (1), target/out.rs (1), cu.txt (1); bỏ qua file nhị phân
        assert_eq!(r.total_matches, 6, "{r:?}");

        let mut o = opts("encoding");
        o.whole_word = true;
        o.case_sensitive = true;
        o.exclude = "target/".into();
        let r = find(d, &o).unwrap();
        assert_eq!(r.total_matches, 3, "{r:?}");

        let mut o = opts("encoding");
        o.include = "*.rs".into();
        o.exclude = "target".into();
        let r = find(d, &o).unwrap();
        assert_eq!(r.files.len(), 1);
        let hit = &r.files[0].hits[1];
        assert_eq!(hit.line, 3);
        assert_eq!(hit.ranges, vec![(11, 19), (20, 28)]);

        let r = find(d, &opts("bảng mã")).unwrap();
        assert_eq!(r.total_matches, 2, "tìm được cả trong file Windows-1258: {r:?}");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn utf16_ranges_for_vietnamese() {
        let re = build_regex(&opts("việt")).unwrap();
        let hits = find_in_text(&re, "Tiếng Việt 😀 việt", 100);
        assert_eq!(hits[0].ranges, vec![(6, 10), (14, 18)]);
    }

    #[test]
    fn regex_and_replace_keep_encoding() {
        let dir = fixture("replace");
        let d = dir.to_str().unwrap();
        let mut o = opts(r"enc(o)ding");
        o.regex = true;
        o.exclude = "target".into();
        let r = replace(d, &o, "ENC${1}DING").unwrap();
        assert_eq!(r.replacements, 5, "{r:?}");
        let md = fs::read(dir.join("ghi-chu.md")).unwrap();
        assert!(String::from_utf8(md).unwrap().contains("ENCoDING là bảng mã\r\n"), "giữ CRLF");
        let cu = document::open(dir.join("cu.txt").to_str().unwrap(), Some("windows-1258")).unwrap();
        assert_eq!(cu.text, CU.replace("encoding", "ENCoDING"));
        assert_eq!(fs::read_to_string(dir.join("target/out.rs")).unwrap(), "encoding");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn invalid_regex_is_reported() {
        let mut o = opts("(abc");
        o.regex = true;
        assert!(build_regex(&o).unwrap_err().contains("regex"));
    }
}
