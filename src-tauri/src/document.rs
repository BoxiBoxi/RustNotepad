//! Đọc / ghi file: nhận diện bảng mã, BOM, kiểu xuống dòng; ghi file an toàn.
//!
//! Văn bản gửi lên giao diện luôn dùng `\n`; kiểu xuống dòng gốc được giữ riêng
//! và áp lại khi lưu.

use encoding_rs::{Encoding, UTF_16BE, UTF_16LE, UTF_8, WINDOWS_1258};
use serde::Serialize;
use std::fs;
use std::path::Path;
use unicode_normalization::char::{compose, is_combining_mark};
use unicode_normalization::UnicodeNormalization;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedDoc {
    pub path: String,
    pub name: String,
    pub text: String,
    pub encoding: String,
    pub bom: bool,
    pub line_ending: String,
    /// Có byte không giải mã được (đã thay bằng U+FFFD).
    pub had_errors: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

#[derive(Debug)]
pub struct Decoded {
    pub text: String,
    pub encoding: &'static Encoding,
    pub bom: bool,
    pub had_errors: bool,
}

pub fn file_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_owned())
}

fn lookup(label: &str) -> Result<&'static Encoding, String> {
    Encoding::for_label(label.trim().as_bytes()).ok_or_else(|| format!("Không hỗ trợ bảng mã \"{label}\""))
}

fn decode_with(enc: &'static Encoding, body: &[u8]) -> (String, bool) {
    let (text, had_errors) = enc.decode_without_bom_handling(body);
    let text = if enc == WINDOWS_1258 {
        // Windows-1258 lưu dấu thanh dưới dạng ký tự tổ hợp: chuẩn hoá về NFC
        // để tìm kiếm và hiển thị giống văn bản Unicode thông thường.
        text.nfc().collect()
    } else {
        text.into_owned()
    };
    (text, had_errors)
}

/// Giải mã bytes. `forced` = bảng mã người dùng chọn; nếu không có thì tự nhận diện:
/// BOM → UTF-8 hợp lệ → đoán bằng chardetng.
pub fn decode(bytes: &[u8], forced: Option<&'static Encoding>) -> Decoded {
    if let Some(enc) = forced {
        let (body, bom) = match Encoding::for_bom(bytes) {
            Some((e, len)) if e == enc => (&bytes[len..], true),
            _ => (bytes, false),
        };
        let (text, had_errors) = decode_with(enc, body);
        return Decoded { text, encoding: enc, bom, had_errors };
    }
    if let Some((enc, len)) = Encoding::for_bom(bytes) {
        let (text, had_errors) = decode_with(enc, &bytes[len..]);
        return Decoded { text, encoding: enc, bom: true, had_errors };
    }
    if let Ok(s) = std::str::from_utf8(bytes) {
        return Decoded { text: s.to_owned(), encoding: UTF_8, bom: false, had_errors: false };
    }
    let mut detector = chardetng::EncodingDetector::new();
    detector.feed(bytes, true);
    let enc = detector.guess(None, true);
    let (text, had_errors) = decode_with(enc, bytes);
    Decoded { text, encoding: enc, bom: false, had_errors }
}

pub fn default_line_ending() -> &'static str {
    if cfg!(windows) {
        "CRLF"
    } else {
        "LF"
    }
}

/// Kiểu xuống dòng chiếm đa số trong văn bản.
pub fn detect_line_ending(text: &str) -> &'static str {
    let crlf = text.matches("\r\n").count();
    let lf = text.matches('\n').count() - crlf;
    let cr = text.matches('\r').count() - crlf;
    if crlf == 0 && lf == 0 && cr == 0 {
        default_line_ending()
    } else if crlf >= lf && crlf >= cr {
        "CRLF"
    } else if cr > lf {
        "CR"
    } else {
        "LF"
    }
}

pub fn normalize_newlines(text: &str) -> String {
    if !text.contains('\r') {
        return text.to_owned();
    }
    text.replace("\r\n", "\n").replace('\r', "\n")
}

/// Windows-1258 có sẵn â ê ô ơ ư ă đ nhưng dấu thanh phải là ký tự tổ hợp.
/// Tách dấu thanh ra, giữ nguyên các chữ có mũ / móc / trăng.
/// Xử lý theo cụm "chữ gốc + các dấu": trong NFD dấu nặng (U+0323) đứng trước
/// dấu mũ (U+0302), nên phải gom cả cụm rồi mới ghép mũ / móc / trăng vào chữ gốc.
fn to_windows_1258_form(text: &str) -> String {
    fn flush(out: &mut String, base: &mut Option<char>, tones: &mut Vec<char>) {
        if let Some(b) = base.take() {
            out.push(b);
        }
        out.extend(tones.drain(..));
    }
    let mut out = String::with_capacity(text.len());
    let mut base: Option<char> = None;
    let mut tones: Vec<char> = Vec::new();
    for c in text.nfd() {
        if is_combining_mark(c) {
            if matches!(c, '\u{0302}' | '\u{0306}' | '\u{031B}') {
                if let Some(composed) = base.and_then(|b| compose(b, c)) {
                    base = Some(composed);
                    continue;
                }
            }
            tones.push(c);
        } else {
            flush(&mut out, &mut base, &mut tones);
            base = Some(c);
        }
    }
    flush(&mut out, &mut base, &mut tones);
    out
}

/// Mã hoá văn bản (dùng `\n`) theo bảng mã, BOM và kiểu xuống dòng đã chọn.
pub fn encode(text: &str, encoding: &str, bom: bool, line_ending: &str) -> Result<Vec<u8>, String> {
    let sep = match line_ending {
        "CRLF" => "\r\n",
        "CR" => "\r",
        _ => "\n",
    };
    let text = if sep == "\n" { text.to_owned() } else { text.replace('\n', sep) };
    let enc = lookup(encoding)?;
    let mut out = Vec::with_capacity(text.len() + 3);

    if enc == UTF_16LE || enc == UTF_16BE {
        // encoding_rs không mã hoá ra UTF-16, tự làm
        let le = enc == UTF_16LE;
        if bom {
            out.extend_from_slice(if le { &[0xFF, 0xFE] } else { &[0xFE, 0xFF] });
        }
        for unit in text.encode_utf16() {
            out.extend_from_slice(&if le { unit.to_le_bytes() } else { unit.to_be_bytes() });
        }
    } else if enc == UTF_8 {
        if bom {
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
        }
        out.extend_from_slice(text.as_bytes());
    } else {
        let source = if enc == WINDOWS_1258 { to_windows_1258_form(&text) } else { text };
        let (bytes, _, unmappable) = enc.encode(&source);
        if unmappable {
            return Err(format!(
                "Văn bản có ký tự không biểu diễn được trong bảng mã {}. Hãy chuyển sang UTF-8 rồi lưu lại.",
                enc.name()
            ));
        }
        out.extend_from_slice(&bytes);
    }
    Ok(out)
}

pub fn open(path: &str, forced: Option<&str>) -> Result<OpenedDoc, String> {
    let bytes = fs::read(path).map_err(|e| format!("Không mở được {}: {e}", file_name(path)))?;
    // Bảng mã tiếng Việt cũ: đọc byte thô rồi chuyển sang Unicode; khi lưu sẽ ghi UTF-8
    if let Some(kind @ ("tcvn3" | "vni" | "vn-auto")) = forced.map(|f| f.trim().to_ascii_lowercase()).as_deref() {
        let kind = if kind == "vn-auto" {
            let raw: String = bytes.iter().map(|&b| b as char).collect();
            crate::legacy_vn::guess(&raw).ok_or_else(|| "Không thấy dấu hiệu TCVN3 hay VNI trong văn bản".to_owned())?
        } else {
            kind
        };
        let text = crate::legacy_vn::decode_bytes(&bytes, kind);
        return Ok(OpenedDoc {
            path: path.to_owned(),
            name: file_name(path),
            line_ending: detect_line_ending(&text).to_owned(),
            text: normalize_newlines(&text),
            encoding: "UTF-8".to_owned(),
            bom: false,
            had_errors: false,
        });
    }
    let forced = forced.map(lookup).transpose()?;
    let d = decode(&bytes, forced);
    Ok(OpenedDoc {
        path: path.to_owned(),
        name: file_name(path),
        line_ending: detect_line_ending(&d.text).to_owned(),
        text: normalize_newlines(&d.text),
        encoding: d.encoding.name().to_owned(),
        bom: d.bom,
        had_errors: d.had_errors,
    })
}

/// Ghi ra file tạm cạnh file gốc rồi đổi tên, để không mất dữ liệu nếu ghi lỗi giữa chừng.
pub fn save(path: &str, text: &str, encoding: &str, bom: bool, line_ending: &str) -> Result<(), String> {
    let bytes = encode(text, encoding, bom, line_ending)?;
    let mut target = Path::new(path).to_path_buf();
    // Ghi vào file thật thay vì thay thế symlink
    if fs::symlink_metadata(&target).map(|m| m.file_type().is_symlink()).unwrap_or(false) {
        if let Ok(real) = fs::canonicalize(&target) {
            target = real;
        }
    }
    let name = target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let tmp = target.with_file_name(format!(".{name}.rnp-tmp"));
    let fail = |e: std::io::Error| format!("Không lưu được {name}: {e}");

    fs::write(&tmp, &bytes).map_err(fail)?;
    if let Ok(meta) = fs::metadata(&target) {
        // giữ quyền file (ví dụ script có quyền thực thi)
        let _ = fs::set_permissions(&tmp, meta.permissions());
    }
    fs::rename(&tmp, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        fail(e)
    })
}

/// Thư mục, kể cả liên kết tới thư mục (symlink, junction trên Windows) mà đích không đọc được:
/// `Path::is_dir` đi theo liên kết nên trả về false khi đích hỏng hoặc bị chặn quyền.
fn entry_is_dir(e: &fs::DirEntry) -> bool {
    if e.path().is_dir() {
        return true;
    }
    let Ok(ft) = e.file_type() else { return false };
    #[cfg(windows)]
    {
        use std::os::windows::fs::FileTypeExt;
        if ft.is_symlink_dir() {
            return true;
        }
    }
    ft.is_dir()
}

pub fn list_dir(path: &str) -> Result<Vec<DirEntry>, String> {
    let entries = fs::read_dir(path).map_err(|e| format!("Không đọc được thư mục: {e}"))?;
    let mut list: Vec<DirEntry> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            if name == ".git" || name == ".DS_Store" || name.ends_with(".rnp-tmp") {
                return None;
            }
            let path = e.path();
            Some(DirEntry { is_dir: entry_is_dir(&e), path: path.to_string_lossy().into_owned(), name })
        })
        .collect();
    list.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;

    const VI: &str = "Cộng hoà xã hội chủ nghĩa Việt Nam\nĐộc lập – Tự do – Hạnh phúc";

    #[test]
    fn utf8_without_bom() {
        let d = decode(VI.as_bytes(), None);
        assert_eq!(d.encoding, UTF_8);
        assert!(!d.bom);
        assert_eq!(d.text, VI);
    }

    #[test]
    fn utf8_bom_roundtrip() {
        let bytes = encode(VI, "UTF-8", true, "LF").unwrap();
        assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);
        let d = decode(&bytes, None);
        assert!(d.bom);
        assert_eq!(d.text, VI);
    }

    #[test]
    fn utf16_roundtrip() {
        for enc in ["UTF-16LE", "UTF-16BE"] {
            let bytes = encode(VI, enc, true, "CRLF").unwrap();
            let d = decode(&bytes, None);
            assert_eq!(d.encoding.name(), enc);
            assert_eq!(normalize_newlines(&d.text), VI);
            assert_eq!(detect_line_ending(&d.text), "CRLF");
        }
    }

    #[test]
    fn windows_1258_roundtrip() {
        let bytes = encode(VI, "windows-1258", false, "LF").unwrap();
        let d = decode(&bytes, Some(WINDOWS_1258));
        assert_eq!(d.text, VI);
        assert!(!d.had_errors);
    }

    #[test]
    fn unmappable_is_an_error() {
        let err = encode("Xin chào 😀", "windows-1252", false, "LF").unwrap_err();
        assert!(err.contains("UTF-8"));
    }

    #[test]
    fn latin1_is_detected_when_not_utf8() {
        let bytes = encode("Café crème brûlée, déjà vu. Où est la gare ? Très bien.", "windows-1252", false, "LF").unwrap();
        let d = decode(&bytes, None);
        assert_eq!(d.encoding.name(), "windows-1252");
        assert!(d.text.starts_with("Café"));
    }

    #[test]
    fn line_endings() {
        assert_eq!(detect_line_ending("a\r\nb\r\nc"), "CRLF");
        assert_eq!(detect_line_ending("a\nb\nc"), "LF");
        assert_eq!(detect_line_ending("a\rb\rc"), "CR");
        assert_eq!(normalize_newlines("a\r\nb\rc\n"), "a\nb\nc\n");
        assert_eq!(encode("a\nb", "UTF-8", false, "CRLF").unwrap(), b"a\r\nb");
    }

    #[test]
    fn save_and_open_file() {
        let dir = std::env::temp_dir().join(format!("rnp-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("ghi-chu.txt");
        let p = path.to_str().unwrap();
        save(p, VI, "UTF-8", false, "CRLF").unwrap();
        let doc = open(p, None).unwrap();
        assert_eq!(doc.text, VI);
        assert_eq!(doc.line_ending, "CRLF");
        assert_eq!(doc.name, "ghi-chu.txt");
        assert!(list_dir(dir.to_str().unwrap()).unwrap().iter().all(|e| !e.name.ends_with(".rnp-tmp")));
        fs::remove_dir_all(&dir).unwrap();
    }
}
