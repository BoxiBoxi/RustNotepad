<p align="center"><img src="design/logo/v2/mac/RustNotepad.svg" width="112" alt="Oxpad"></p>

<h1 align="center">Oxpad</h1>

<p align="center">Text editor nhẹ, miễn phí, đa nền tảng (ưu tiên macOS). Có sẵn bộ công cụ xử lý text và tiện ích tiếng Việt.</p>

---

Viết bằng **Tauri 2** (lõi Rust) và **CodeMirror 6**. Gõ tiếng Việt (Telex/VNI) chạy chuẩn trên Mac vì editor dùng WebKit của hệ điều hành.

## Đã có trong v0.1 (khung app)

- Tab, mở / lưu / lưu thành, kéo thả file hoặc thư mục vào cửa sổ, mở file từ Finder hoặc dòng lệnh
- Nhận diện bảng mã khi mở (BOM → UTF-8 → đoán bằng `chardetng`), giữ nguyên bảng mã, BOM và kiểu xuống dòng khi lưu; đổi bảng mã khi lưu hoặc mở lại với bảng mã khác (có Windows-1258)
- Lưu file an toàn (ghi file tạm rồi đổi tên, giữ quyền file và symlink)
- **Khôi phục phiên**: tắt app vẫn giữ tab và nội dung chưa lưu
- Tô màu cú pháp cho khoảng 100 ngôn ngữ, thu gọn code, multi-cursor (`⌘D`), chọn theo cột (Alt + kéo chuột)
- **Tìm kiếm kiểu Notepad++** (`⌘F`): các tab Tìm / Thay / Trong thư mục / Đánh dấu; khớp hoa thường, nguyên từ, quay vòng, tìm ngược, trong vùng chọn; chế độ Thường / Mở rộng (`\n \t \xHH`) / Regex (có `. khớp xuống dòng`, `$1` khi thay); đếm, chọn hết thành multi-cursor, tìm hết trong file hoặc mọi tab, lịch sử tìm, bảng mờ khi rời
- **Tìm / thay trong thư mục** chạy bằng Rust (bỏ qua file nhị phân và theo `.gitignore`, giữ nguyên bảng mã khi thay); kết quả nhóm theo file, bấm để nhảy tới, `F4` để duyệt
- **Đánh dấu (Mark)** mọi chỗ khớp và bookmark dòng; copy / xoá / chỉ giữ các dòng có bookmark
- **Tô sáng khi bôi đen**: mọi chỗ trùng với vùng chọn được tô, thanh trạng thái báo số chỗ trùng
- **Menu chuột phải** giống Notepad++: Chèn, Sao chép vào clipboard, Thụt lề, Đổi kiểu chữ, Thao tác dòng, Comment, Tự gợi ý, Chuyển xuống dòng, Khoảng trắng, Tiếng Việt, Mã hoá, JSON, Trên vùng chọn (mở file/URL, tìm Google), Bookmark
- Thao tác cho dev: nhân đôi dòng `⌘D`, xoá dòng, chuyển/sao chép dòng, nối dòng, thêm con trỏ dòng trên/dưới, comment, gợi ý từ trong văn bản, tự đóng ngoặc
- **Bảng lệnh** `⌘⇧P` (gõ không dấu vẫn tìm ra lệnh có dấu), **Đi tới file** `⌘P`
- Công cụ text chạy bằng Rust: sắp xếp dòng, xoá dòng trùng/trống, đổi kiểu chữ (camelCase, snake_case…), Base64, URL, JSON format/minify, chuẩn hoá Unicode NFC/NFD, bỏ dấu tiếng Việt, tạo slug
- Thanh bên có cây thư mục và danh sách tab đang mở (chưa mở thư mục thì cây hiện thư mục chứa file đang mở, bấm "Mở làm thư mục" để giữ lại); thanh trạng thái hiện dòng/cột, số từ, bảng mã, kiểu xuống dòng, ngôn ngữ (bấm vào để đổi)
- **Thanh công cụ** (mặc định bật trên Windows/Linux): nút một chạm cho lệnh hay dùng và nút thả xuống cho Đổi kiểu chữ, Thao tác dòng, Khoảng trắng, Chèn, Tiếng Việt, Mã hoá, JSON; tắt hoặc chọn nút trong Cài đặt, hay chuột phải vào thanh
- **TCVN3 (ABC) / VNI-Windows → Unicode**: tự nhận loại mã, chuyển trên vùng chọn hoặc đọc lại byte gốc của file cũ (file mẫu trong `samples/`)
- **Công cụ cho dev**: kiểm tra JSON (nhảy tới chỗ lỗi), sắp key JSON, escape/unescape (JSON, JS/C, \uXXXX, regex, SQL), giải mã JWT, Base64URL, Hex, SHA-512, CRC32
- **XML / YAML**: format và minify XML (báo dòng, cột lỗi), đổi JSON ↔ YAML
- **Tự tải lại** khi file bị sửa bên ngoài (giữ con trỏ; con trỏ ở cuối thì bám theo cuối như `tail -f`), hỏi trước nếu tab đang sửa dở
- **Minimap**, **phím Vim** (tuỳ chọn) và **chế độ Zen** (ẩn mọi thanh, Esc để thoát)
- **Lọc và biến đổi dòng**: giữ/xoá dòng theo chữ hoặc /regex/, thêm tiền tố/hậu tố, bọc dòng, nối bằng / tách theo dấu phân cách, dòng → SQL IN (…) / mảng JSON, đếm dòng lặp, trích email / URL / IP / số
- **Tính nhanh** biểu thức (`Ctrl/⌘+Shift+Y`), ô Σ tổng / trung bình các số đang chọn ở thanh trạng thái, đổi hệ số 10 ↔ 16 ↔ 2
- **Mở rộng / thu hẹp vùng chọn** (`Shift+Alt+→ / ←`), gập / mở tất cả, đường kẻ thụt lề
- **CSV / TSV**: tô màu từng cột, xem dạng bảng (tiêu đề dính, bấm để sắp xếp, bấm hàng để nhảy tới dòng), tự nhận dấu phân cách, căn thẳng cột, chuyển sang JSON / bảng Markdown
- **So sánh file** (Công cụ › So sánh với…): hai bên cạnh nhau, tô chữ thay đổi trong dòng; so với bản đã lưu, một tab khác hoặc file trên đĩa; F7 / Shift+F7 nhảy giữa các chỗ khác, ẩn đoạn giống nhau
- **Xem trước Markdown / HTML** (`⌘⇧V`): chia đôi màn hình, cập nhật khi gõ; Markdown cuộn theo editor, HTML chạy trong khung cách ly (JavaScript tắt mặc định)
- **Hai ngôn ngữ giao diện**: Tiếng Việt và English, tự chọn theo ngôn ngữ hệ thống, đổi trong Cài đặt › Chung (cả menu macOS)
- **Cài đặt** (`⌘,`): giao diện sáng/tối, màu nhấn (8 màu có sẵn hoặc tự chọn), phông và cỡ chữ editor, cỡ chữ giao diện, các tuỳ chọn editor, nút trên thanh công cụ
- Thanh menu tiếng Việt: menu hệ thống trên macOS, thanh menu tự vẽ theo giao diện sáng/tối trên Windows và Linux (Alt hoặc F10 để mở bằng bàn phím)

Lộ trình các phiên bản tiếp theo: [ROADMAP.md](ROADMAP.md). Thiết kế: [logo](design/logo/index.html), [mockup](design/mockup/index.html).

## Phím tắt

Trên Windows/Linux thay `⌘` bằng `Ctrl`.

| Phím | Việc |
|---|---|
| `⌘⇧P` / `F1` | Bảng lệnh |
| `⌘P` | Đi tới file (tab đang mở, file gần đây, file trong thư mục) |
| `⌘N` / `⌘O` / `⌘⇧O` | Tab mới / mở file / mở thư mục |
| `⌘S` / `⌘⇧S` | Lưu / lưu thành |
| `⌘W` | Đóng tab |
| `Ctrl+Tab`, `⌘1`…`⌘9` | Chuyển tab |
| `⌘F` / `⌘⌥F` (Win: `Ctrl+H`) | Tìm / thay |
| `⌘⇧F` | Tìm / thay trong thư mục |
| `⌘G` `⌘⇧G` (Win: `F3` `Shift+F3`) | Tìm tiếp / tìm ngược |
| `⌘E` (Win: `Ctrl+F3`) | Tìm từ đang chọn |
| `F4` / `⇧F4` | Kết quả tìm tiếp / trước |
| `⌘L` (Win: `Ctrl+G`) | Đi tới dòng |
| `⌘D` | Nhân đôi dòng / vùng chọn |
| `⌘⇧D` / `⌘⇧L` | Chọn thêm chỗ trùng tiếp theo / chọn mọi chỗ trùng |
| `⌘⌥↑` `⌘⌥↓` | Thêm con trỏ dòng trên / dưới |
| `⇧⌥I` | Con trỏ ở cuối mỗi dòng đã chọn |
| `⌘⇧K` | Xoá dòng |
| `⌥↑` `⌥↓` (Win thêm `Ctrl+Shift+↑↓`) | Chuyển dòng lên / xuống |
| `⇧⌥↑` `⇧⌥↓` | Sao chép dòng lên / xuống |
| `⌘J` | Nối dòng |
| `⌘↵` / `⌘⇧↵` | Chèn dòng trống bên dưới / bên trên |
| `⌘/` / `⇧⌥A` | Comment dòng / khối |
| `⌘⇧U` / `⌘U` | CHỮ HOA / chữ thường |
| `⌃U` `⌃⇧U` (Win: `Alt+U` `Alt+Shift+U`) | Viết Hoa Đầu Từ |
| `⌃⌥U` (Win: `Ctrl+Alt+U`) | Viết hoa đầu câu |
| `⌘F2` / `F2` / `⇧F2` | Bật/tắt bookmark / tới bookmark sau / trước |
| `Ctrl+Space` | Gợi ý từ |
| `⌘B` | Ẩn/hiện thanh bên |
| `⌥Z` | Tự xuống dòng |
| `⌘+` / `⌘-` / `⌘0` | Cỡ chữ |

## Chạy từ mã nguồn

### Cần cài

- [Rust](https://rustup.rs) 1.80 trở lên
- [Node.js](https://nodejs.org) 20 trở lên
- **macOS**: Xcode Command Line Tools (`xcode-select --install`)
- **Windows**: Visual Studio Build Tools (C++), WebView2 (có sẵn trên Windows 10/11)
- **Linux**: các gói hệ thống trong [hướng dẫn của Tauri](https://v2.tauri.app/start/prerequisites/#linux)

### Lệnh

```sh
npm install
npm run tauri dev      # chạy app ở chế độ phát triển
npm run tauri build    # đóng gói: .app/.dmg (macOS), .msi/.exe (Windows), .deb/.AppImage (Linux)
```

Chỉ xem giao diện trong trình duyệt (dữ liệu giả, không cần Rust): `npm run dev` rồi mở http://localhost:1420.

Chạy test lõi Rust:

```sh
cd src-tauri && cargo test
```

### Mở file từ terminal (`rnp`)

macOS, sau khi đã cài app vào Applications:

```sh
echo "alias rnp='open -a Oxpad'" >> ~/.zshrc
rnp ghi-chu.txt
```

Windows/Linux: gọi thẳng file chạy kèm đường dẫn file, ví dụ `rustnotepad ghi-chu.txt`.

## Cấu trúc

```
src/                 giao diện (TypeScript + CodeMirror 6)
  app.ts             tab, lệnh, thanh trạng thái, phiên làm việc
  editor.ts          cấu hình CodeMirror, màu cú pháp, ngôn ngữ
  palette.ts         bảng lệnh / chọn nhanh
  sidebar.ts         cây thư mục
  platform.ts        hộp thoại, cửa sổ, sự kiện Tauri
  mock.ts            dữ liệu giả khi chạy trong trình duyệt
src-tauri/src/       lõi Rust
  document.rs        đọc/ghi file, bảng mã, BOM, kiểu xuống dòng
  text_tools.rs      công cụ xử lý text
  session.rs         lưu / khôi phục phiên
  menu.rs            menu macOS
  commands.rs        các lệnh giao diện gọi qua invoke
design/              logo và mockup
```

## Giấy phép

Mã nguồn mở theo giấy phép [MIT](LICENSE). Oxpad không dùng mã nguồn của Notepad++.

Nếu Oxpad giúp ích cho bạn, hãy tặng repo một ⭐ để nhiều người tìm thấy hơn.

## Phát hành

- Bản mới trên GitHub, tự cập nhật, link tải cố định: [docs/RELEASE.md](docs/RELEASE.md)
- Windows / Microsoft Store: [docs/MICROSOFT_STORE.md](docs/MICROSOFT_STORE.md) (gói MSIX: `scripts/build-msix.ps1`)
- Kiểm tra trên macOS: [docs/MAC_TEST.md](docs/MAC_TEST.md)
