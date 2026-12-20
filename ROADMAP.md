# ROADMAP — RustNotepad

> Text editor đa nền tảng (ưu tiên macOS). Lệnh CLI: `rnp`. Thiết kế: `design/logo/`, `design/mockup/`.

> Định vị: **"Notepad++ cho Mac" — nhẹ, miễn phí, có sẵn bộ công cụ xử lý text và tiện ích tiếng Việt.**
> Chạy trên macOS (ưu tiên), Windows, Linux.

## Công nghệ

- **Tauri 2** (backend Rust) + **CodeMirror 6** (editor trong WebView)
- Rust lo: đọc/ghi file, encoding, tìm trong thư mục, khôi phục phiên, theo dõi file, công cụ chuyển đổi text
- Lý do chọn: IME tiếng Việt trên Mac chạy chuẩn, app nhẹ (~5–10 MB), CodeMirror có sẵn multi-cursor, chọn theo cột, folding, highlight, tìm kiếm

### Crate / thư viện dự kiến

| Việc | Thư viện |
|---|---|
| Encoding | `encoding_rs`, `chardetng` |
| Tìm trong thư mục | `grep-searcher`, `grep-regex`, `ignore` |
| Regex | `regex` |
| Theo dõi file | `notify` |
| Đổi kiểu chữ | `heck` |
| JSON / XML / YAML | `serde_json`, `quick-xml`, `serde_yaml` |
| Markdown | `pulldown-cmark` |
| Diff | `similar` (+ `@codemirror/merge`) |
| Tính toán nhanh | `meval` |
| Unicode NFC/NFD | `unicode-normalization` |

### Lưu ý pháp lý

- Notepad++ dùng giấy phép **GPL v3**: không copy hay port code của nó nếu không muốn app cũng phải là GPL. Chỉ học ý tưởng.
- **Không dùng tên và logo "Notepad++"**. App có tên và thương hiệu riêng.

---

## Các app tham khảo

| App | Nền tảng | Học được gì | Khoảng trống |
|---|---|---|---|
| Notepad++ | Windows | Tiện ích text, column mode, plugin | Không có bản Mac |
| Notepad Next | Win/Mac/Linux | Bản Notepad++ chạy được nhiều nền tảng (Qt + Scintilla) | Còn thô, giao diện trên Mac kém |
| CotEditor | Mac | Native, nhẹ, miễn phí | Chỉ có trên Mac, ít tiện ích |
| BBEdit | Mac | Text factory, so sánh file, grep | Trả phí, giao diện cũ |
| Sublime Text | Đa nền tảng | Tốc độ, khôi phục phiên, command palette | Trả phí |
| Zed / VS Code | Đa nền tảng | Mạnh cho lập trình | Nặng với nhu cầu ghi chú nhanh |
| EmEditor | Windows | File hàng GB, xem CSV dạng bảng | Trả phí, chỉ có trên Windows |
| Boop / DevToys | Mac / Win | Công cụ chuyển đổi text | Là app riêng, không gắn với editor |
| Kate | Linux | Nhiều tính năng | Trên Mac dùng không tốt |

---

## MVP — v0.1 (khoảng 4–6 tuần)

### Lõi
- [x] Tab, mở / lưu / lưu thành, danh sách file gần đây, kéo thả file vào cửa sổ
- [x] Nhận diện và chuyển encoding (UTF-8, UTF-8 có BOM, UTF-16 LE/BE, Windows-1252, Windows-1258…)
- [x] Chuyển kiểu xuống dòng CRLF / LF
- [x] Syntax highlight và code folding cho các ngôn ngữ phổ biến
- [x] Find / Replace (regex, phân biệt hoa thường, cả từ)
- [x] **Find in Files** (tìm / thay trong thư mục, lọc theo đuôi file, bỏ qua .gitignore)
- [x] **Khôi phục phiên**: tắt app vẫn giữ tab chưa lưu (tự lưu định kỳ)
- [x] Multi-cursor, chọn theo cột (Alt+kéo chuột)
- [x] Thanh trạng thái: dòng/cột, encoding, kiểu xuống dòng, ngôn ngữ, số từ

### Nhóm A — rất dễ, giá trị cao
- [x] Command palette (Cmd+Shift+P), Go to file (Cmd+P)
- [x] Công cụ dòng: sắp xếp, xoá dòng trùng, xoá dòng trống, trim, đảo thứ tự
- [x] Đổi kiểu chữ: UPPER, lower, Title, camelCase, snake_case, kebab-case
- [x] Encode/decode: Base64, Base64URL, URL, HTML entities, Hex, JWT decode, escape JS/JSON/\uXXXX/regex/SQL
- [x] Hash (MD5, SHA-1, SHA-256), tạo UUID, đổi Unix timestamp ↔ ngày giờ
- [ ] Format, minify, kiểm tra lỗi ~~JSON~~ (xong, có nhảy tới chỗ lỗi, sắp key) / XML / YAML
- [ ] Tự tải lại khi file bị sửa ở ngoài, chế độ theo dõi log kiểu `tail -f`
- [x] Hiện ký tự ẩn, phát hiện ký tự zero-width hoặc ký tự lạ
- [ ] Tự đổi dark/light theo hệ thống (xong), chế độ Zen
- [x] Lệnh CLI `rnp file.txt` để mở từ terminal (macOS: alias `open -a`, xem README)
- [ ] Phím tắt kiểu Vim (tuỳ chọn)
- [ ] Tính toán nhanh: bôi đen biểu thức rồi bấm phím tắt để ra kết quả

## v0.2 — Tiếng Việt và xem file

### Nhóm B — tiện ích tiếng Việt
- [ ] Chuyển bảng mã TCVN3 (ABC), VNI-Windows sang Unicode
- [x] Chuẩn hoá Unicode NFC / NFD (sửa lỗi tìm kiếm với text copy từ Finder trên Mac)
- [x] Bỏ dấu tiếng Việt, tạo slug URL
- [x] Đếm từ, đếm ký tự chính xác với tiếng Việt

### Nhóm C (phần 1)
- [x] So sánh 2 file (diff đặt cạnh nhau)
- [x] Xem trước Markdown trực tiếp (kèm xem trước HTML)
- [x] Xem CSV dạng bảng, tô màu từng cột

## v0.3 — Năng suất

- [ ] Minimap
- [x] Regex tester: tô sáng kết quả khớp ngay khi gõ (trong bảng Tìm, chế độ Regex)
- [ ] Snippet
- [x] Đánh dấu dòng (bookmark), Mark All
- [ ] Column Editor: ~~chèn dãy số 1, 2, 3 theo con trỏ~~ (xong), còn bước nhảy, số có định dạng

## Để sau

- Hệ thống plugin
- User Defined Language (người dùng tự định nghĩa cách highlight)
- Mở file hàng GB (mmap, chỉ load phần đang xem)
- Chế độ hex
- Macro đầy đủ (ghi lại và phát lại thao tác)
- Tính năng AI (người dùng tự nhập API key)

---

## Các bước trước khi viết code

1. [x] Logo / app icon (`design/logo/`)
2. [x] Mockup giao diện v1 (`design/mockup/`)
3. [x] Dựng khung Tauri + CodeMirror
