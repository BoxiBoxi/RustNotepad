# Đưa RustNotepad lên Microsoft Store

Store nhận gói **MSIX** upload thẳng trong Partner Center. Store tự ký số gói khi phát hành,
nên **không cần mua chứng chỉ ký mã**.

## 1. Đặt tên trong Partner Center

1. Vào <https://partner.microsoft.com/dashboard> › Apps and games › **New product** › MSIX or PWA app.
2. Giữ tên **RustNotepad** (tên này phải trùng `DisplayName` trong gói).
3. Mở app vừa tạo › Product management › **Product identity**. Chép ba dòng:
   - `Package/Identity/Name` (vd `12345TenBan.RustNotepad`)
   - `Package/Identity/Publisher` (vd `CN=1A2B3C4D-…`)
   - `Package/Properties/PublisherDisplayName`

## 2. Build gói MSIX

```powershell
npm run tauri build
.\scripts\build-msix.ps1 -IdentityName "<Name>" -Publisher "<Publisher>" -PublisherDisplayName "<PublisherDisplayName>"
```

Gói nằm ở `src-tauri\target\msix\RustNotepad_<phiên bản>.0_x64.msix`.
Mỗi lần nộp bản mới phải tăng `version` trong `src-tauri/tauri.conf.json` (vd 0.1.0 → 0.1.1).

**Cài thử trên máy trước khi nộp** (gói ký bằng chứng chỉ tự tạo):

```powershell
.\scripts\build-msix.ps1 -Sign
```

Sau đó mở `RustNotepad-test.cer` › Install Certificate › Local Machine › đặt vào **Trusted People**,
rồi mở file `.msix` để cài.

## 3. Nộp bài (Submission)

| Mục | Điền |
|---|---|
| Pricing and availability | Free, các thị trường muốn bán |
| Properties | Category: **Developer tools**; không thu thập dữ liệu cá nhân |
| Age ratings | Làm bảng câu hỏi IARC (app soạn thảo văn bản, không có nội dung người dùng chia sẻ) |
| Packages | Kéo file `.msix` vào |
| Store listings | Mô tả, ít nhất 1 ảnh chụp màn hình (1366×768 trở lên), từ khoá: text editor, notepad, code editor, csv, json |
| Submission options › Restricted capabilities | Giải thích `runFullTrust` (xem dưới) |

Lời giải thích cho `runFullTrust` (dán vào ô restricted capabilities):

> RustNotepad is a desktop text and code editor (Win32 app packaged as MSIX). It needs runFullTrust to
> open, edit and save files and folders that the user picks anywhere on disk, to search inside folders,
> and to be launched from file associations and the "rnp" command-line alias.

Mô tả ngắn gợi ý cho trang Store:

> RustNotepad is a lightweight, fast text and code editor built with Rust. Tabs, syntax highlighting for
> 100+ languages, multi-cursor editing, find and replace across folders with regex, Markdown / HTML /
> CSV preview, file compare, JSON / XML / YAML tools, encoders, Vietnamese tools (TCVN3 / VNI to Unicode),
> and English / Vietnamese interface.

## Ghi chú

- App cần **WebView2**: có sẵn trên Windows 11 và Windows 10 đã cập nhật. Gói khai báo tối thiểu Windows 10 1809.
- Gói MSIX có liên kết sẵn các đuôi file (txt, md, json, csv, rs, py…) và lệnh `rnp` trong terminal.
- Trong MSIX, dữ liệu phiên (`%APPDATA%`) được Windows tách riêng cho app, gỡ app là mất theo.
- File `.msi` và `.exe` (NSIS) trong `src-tauri\target\release\bundle\` dùng để phát hành ngoài Store
  (GitHub Releases). Muốn nộp dạng MSI/EXE lên Store thì phải ký mã bằng chứng chỉ trả phí, nên dùng MSIX.
