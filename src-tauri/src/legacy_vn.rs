//! Chuyển bảng mã tiếng Việt cũ sang Unicode: TCVN3 (ABC, font .Vn…) và VNI-Windows (font VNI-…).
//!
//! Cả hai là bảng mã một byte dựa trên font. Văn bản loại này thường được mở
//! ra như Windows-1252, nên ta xử lý trên chuỗi: mỗi ký tự ≤ U+00FF là một byte.

use unicode_normalization::UnicodeNormalization;

// ---------------------------------------------------------------- TCVN3

/// Byte TCVN3 (0xA1–0xFE) → ký tự Unicode. Chữ hoa có dấu thanh nằm ở font
/// riêng (.VnTimeH…) dùng chung mã với chữ thường, nên không có trong bảng.
const TCVN3: &[(u8, char)] = &[
    (0xA1, 'Ă'), (0xA2, 'Â'), (0xA3, 'Ê'), (0xA4, 'Ô'), (0xA5, 'Ơ'), (0xA6, 'Ư'), (0xA7, 'Đ'),
    (0xA8, 'ă'), (0xA9, 'â'), (0xAA, 'ê'), (0xAB, 'ô'), (0xAC, 'ơ'), (0xAD, 'ư'), (0xAE, 'đ'),
    (0xB5, 'à'), (0xB6, 'ả'), (0xB7, 'ã'), (0xB8, 'á'), (0xB9, 'ạ'),
    (0xBB, 'ằ'), (0xBC, 'ẳ'), (0xBD, 'ẵ'), (0xBE, 'ắ'), (0xC6, 'ặ'),
    (0xC7, 'ầ'), (0xC8, 'ẩ'), (0xC9, 'ẫ'), (0xCA, 'ấ'), (0xCB, 'ậ'),
    (0xCC, 'è'), (0xCE, 'ẻ'), (0xCF, 'ẽ'), (0xD0, 'é'), (0xD1, 'ẹ'),
    (0xD2, 'ề'), (0xD3, 'ể'), (0xD4, 'ễ'), (0xD5, 'ế'), (0xD6, 'ệ'),
    (0xD7, 'ì'), (0xD8, 'ỉ'), (0xDC, 'ĩ'), (0xDD, 'í'), (0xDE, 'ị'),
    (0xDF, 'ò'), (0xE1, 'ỏ'), (0xE2, 'õ'), (0xE3, 'ó'), (0xE4, 'ọ'),
    (0xE5, 'ồ'), (0xE6, 'ổ'), (0xE7, 'ỗ'), (0xE8, 'ố'), (0xE9, 'ộ'),
    (0xEA, 'ờ'), (0xEB, 'ở'), (0xEC, 'ỡ'), (0xED, 'ớ'), (0xEE, 'ợ'),
    (0xEF, 'ù'), (0xF1, 'ủ'), (0xF2, 'ũ'), (0xF3, 'ú'), (0xF4, 'ụ'),
    (0xF5, 'ừ'), (0xF6, 'ử'), (0xF7, 'ữ'), (0xF8, 'ứ'), (0xF9, 'ự'),
    (0xFA, 'ỳ'), (0xFB, 'ỷ'), (0xFC, 'ỹ'), (0xFD, 'ý'), (0xFE, 'ỵ'),
];

fn tcvn3_char(c: char) -> char {
    let code = c as u32;
    if !(0xA1..=0xFE).contains(&code) {
        return c;
    }
    TCVN3.iter().find(|(b, _)| *b as u32 == code).map(|(_, u)| *u).unwrap_or(c)
}

pub fn tcvn3_to_unicode(text: &str) -> String {
    text.chars().map(tcvn3_char).collect()
}

// ---------------------------------------------------------------- VNI-Windows

const GRAVE: char = '\u{0300}'; // huyền
const ACUTE: char = '\u{0301}'; // sắc
const HOOK: char = '\u{0309}'; // hỏi
const TILDE: char = '\u{0303}'; // ngã
const DOT: char = '\u{0323}'; // nặng
const CIRC: char = '\u{0302}';
const BREVE: char = '\u{0306}';

/// Ký tự đánh dấu đứng sau nguyên âm (so sánh không phân biệt hoa thường).
/// Trả về (dấu mũ / trăng, dấu thanh).
fn vni_mark(c: char) -> Option<(Option<char>, Option<char>)> {
    let lower = c.to_lowercase().next().unwrap_or(c);
    Some(match lower {
        // dấu thanh trên nguyên âm thường, ơ, ư
        'ø' => (None, Some(GRAVE)),
        'ù' => (None, Some(ACUTE)),
        'û' => (None, Some(HOOK)),
        'õ' => (None, Some(TILDE)),
        'ï' => (None, Some(DOT)),
        // dấu mũ (â ê ô), có hoặc không kèm thanh
        'â' => (Some(CIRC), None),
        'à' => (Some(CIRC), Some(GRAVE)),
        'á' => (Some(CIRC), Some(ACUTE)),
        'å' => (Some(CIRC), Some(HOOK)),
        'ã' => (Some(CIRC), Some(TILDE)),
        'ä' => (Some(CIRC), Some(DOT)),
        // dấu trăng (ă), có hoặc không kèm thanh
        'ê' => (Some(BREVE), None),
        'è' => (Some(BREVE), Some(GRAVE)),
        'é' => (Some(BREVE), Some(ACUTE)),
        'ú' => (Some(BREVE), Some(HOOK)),
        'ü' => (Some(BREVE), Some(TILDE)),
        'ë' => (Some(BREVE), Some(DOT)),
        _ => return None,
    })
}

/// Ký tự đứng riêng có nghĩa khác trong VNI.
fn vni_single(c: char) -> Option<char> {
    Some(match c {
        'ñ' => 'đ', 'Ñ' => 'Đ',
        'ô' => 'ơ', 'Ô' => 'Ơ',
        'ö' => 'ư', 'Ö' => 'Ư',
        'ì' => 'ì', 'Ì' => 'Ì',
        'í' => 'í', 'Í' => 'Í',
        'æ' => 'ỉ', 'Æ' => 'Ỉ',
        'ó' => 'ĩ', 'Ó' => 'Ĩ',
        'ò' => 'ị', 'Ò' => 'Ị',
        'î' => 'ỵ', 'Î' => 'Ỵ',
        _ => return None,
    })
}

fn compose(base: char, marks: &[char]) -> String {
    let mut s = String::new();
    s.push(base);
    s.extend(marks);
    s.nfc().collect()
}

pub fn vni_to_unicode(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        // ơ / ư (viết bằng ô / ö) + dấu thanh
        if let Some(base @ ('ơ' | 'Ơ' | 'ư' | 'Ư')) = vni_single(c) {
            if let Some((None, Some(tone))) = next.and_then(vni_mark) {
                out.push_str(&compose(base, &[tone]));
                i += 2;
                continue;
            }
        }
        if let (true, Some((modifier, tone))) = ("aeiouyAEIOUY".contains(c), next.and_then(vni_mark)) {
            let lower = c.to_ascii_lowercase();
            let ok = match modifier {
                None => true,
                Some(CIRC) => matches!(lower, 'a' | 'e' | 'o'),
                Some(BREVE) => lower == 'a',
                _ => false,
            };
            if ok {
                let marks: Vec<char> = modifier.into_iter().chain(tone).collect();
                out.push_str(&compose(c, &marks));
                i += 2;
                continue;
            }
        }
        out.push(vni_single(c).unwrap_or(c));
        i += 1;
    }
    out
}

/// Đoán văn bản là TCVN3 hay VNI (đếm dấu hiệu đặc trưng). Dùng khi người dùng chọn "tự nhận".
pub fn guess(text: &str) -> Option<&'static str> {
    let chars: Vec<char> = text.chars().collect();
    let vni = chars.windows(2).filter(|w| "aeouyAEOUY".contains(w[0]) && vni_mark(w[1]).is_some()).count();
    let tcvn = chars.iter().filter(|c| TCVN3.iter().any(|(b, _)| *b as u32 == **c as u32)).count();
    match (vni, tcvn) {
        (0, 0) => None,
        (v, t) if v * 2 >= t => Some("vni"),
        _ => Some("tcvn3"),
    }
}

/// Byte thô (đọc từ file) → chuỗi mà mỗi byte là một ký tự, rồi chuyển.
pub fn decode_bytes(bytes: &[u8], kind: &str) -> String {
    let raw: String = bytes.iter().map(|&b| b as char).collect();
    match kind {
        "vni" => vni_to_unicode(&raw),
        _ => tcvn3_to_unicode(&raw),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bytes_str(b: &[u8]) -> String {
        b.iter().map(|&x| x as char).collect()
    }

    #[test]
    fn tcvn3() {
        // "Tiếng Việt" trong TCVN3: Ti + ế(D5) + ng Vi + ệ(D6) + t
        assert_eq!(tcvn3_to_unicode(&bytes_str(b"Ti\xD5ng Vi\xD6t")), "Tiếng Việt");
        // "đường phố" : đ(AE) ư(AD)? -> đ ư ờ(EA) ng ph ố(E8)
        assert_eq!(tcvn3_to_unicode(&bytes_str(b"\xAE\xAD\xEAng ph\xE8")), "đường phố");
        assert_eq!(tcvn3_to_unicode("abc 123"), "abc 123");
    }

    #[test]
    fn vni() {
        // "Tiếng Việt" trong VNI: Tie + á + ng Vie + ä + t
        assert_eq!(vni_to_unicode("Tieáng Vieät"), "Tiếng Việt");
        // "đường phố" : ñ ö ô ø ng ph o á
        assert_eq!(vni_to_unicode("ñöôøng phoá"), "đường phố");
        // ă, ắ, ơ, ư, ỉ, ỵ, chữ hoa
        assert_eq!(vni_to_unicode("aê aé ô ö æ î"), "ă ắ ơ ư ỉ ỵ");
        assert_eq!(vni_to_unicode("VIEÄT NAM"), "VIỆT NAM");
        assert_eq!(vni_to_unicode("Ñaø Naüng"), "Đà Nẵng");
    }

    #[test]
    fn open_files() {
        let dir = std::env::temp_dir();
        let t = dir.join("rnp-tcvn3.txt");
        let v = dir.join("rnp-vni.txt");
        std::fs::write(&t, b"C\xE9ng h\xDFa x\xB7 h\xE9i ch\xF1 ngh\xDCa Vi\xD6t Nam\r\n").unwrap();
        // VNI: byte của chuỗi đã viết theo Windows-1252
        let vni: Vec<u8> = "Coäng hoøa xaõ hoäi chuû nghóa Vieät Nam\n".chars().map(|c| c as u8).collect();
        std::fs::write(&v, vni).unwrap();
        let a = crate::document::open(t.to_str().unwrap(), Some("vn-auto")).unwrap();
        let b = crate::document::open(v.to_str().unwrap(), Some("vn-auto")).unwrap();
        assert_eq!(a.text, "Cộng hòa xã hội chủ nghĩa Việt Nam\n");
        assert_eq!(b.text, "Cộng hòa xã hội chủ nghĩa Việt Nam\n");
        assert_eq!(a.line_ending, "CRLF");
        let _ = std::fs::remove_file(t);
        let _ = std::fs::remove_file(v);
    }

    #[test]
    fn sample_files() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../samples");
        let want = "Cộng hòa xã hội chủ nghĩa Việt Nam\nĐộc lập - Tự do - Hạnh phúc\n";
        for f in ["tcvn3-mau.txt", "vni-mau.txt"] {
            let doc = crate::document::open(dir.join(f).to_str().unwrap(), Some("vn-auto")).unwrap();
            assert_eq!(doc.text, want, "{f}");
        }
    }

    #[test]
    fn guessing() {
        assert_eq!(guess("Tieáng Vieät"), Some("vni"));
        assert_eq!(guess(&bytes_str(b"Ti\xD5ng Vi\xD6t")), Some("tcvn3"));
        assert_eq!(guess("hello"), None);
    }
}
