# Phát hành bản mới (GitHub Releases + tự cập nhật)

Bản tải từ oxpad.app / GitHub tự kiểm tra bản mới lúc mở app (Trợ giúp › Kiểm tra cập nhật để kiểm tra tay).
App đọc `https://github.com/BoxiBoxi/RustNotepad/releases/latest/download/latest.json`, hỏi người dùng,
rồi tải bản cài, **kiểm chữ ký** bằng khoá công khai trong `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`) và cài.

| Bản | Cập nhật |
|---|---|
| Windows setup.exe / .msi, macOS .dmg, Linux AppImage | Tự cập nhật qua GitHub (cần file `.sig`) |
| Microsoft Store (MSIX), Mac App Store | Store tự cập nhật, app không tự kiểm tra |
| Linux .deb / .rpm | Trình quản lý gói / tải lại; app không tự cập nhật |

## Khoá ký cập nhật

- Khoá bí mật: `~/.tauri/oxpad-updater.key` (Windows: `C:\Users\<bạn>\.tauri\oxpad-updater.key`), không mật khẩu.
  **Không commit, không chia sẻ.** Sao lưu ở nơi an toàn (trình quản lý mật khẩu).
  Mất khoá thì các bản đã cài không nhận được cập nhật nữa (phải tải bản mới bằng tay).
- Máy Mac: chép cùng file khoá vào `~/.tauri/oxpad-updater.key`.
- GitHub Actions: secret `TAURI_SIGNING_PRIVATE_KEY` = toàn bộ nội dung file khoá (xem mục Secrets bên dưới).
- `src-tauri/tauri.updater.conf.json` bật `createUpdaterArtifacts` (tạo file `.sig`); chỉ dùng khi phát hành,
  build thường (`npm run tauri build`) không cần khoá.

## Các bước (build tự động trên GitHub)

Workflow [.github/workflows/release.yml](../.github/workflows/release.yml) build cả ba nền tảng trên máy GitHub
khi đăng release, không cần máy Mac hay Windows:

1. Tăng `version` trong `src-tauri/tauri.conf.json` (vd 0.1.2), `package.json`, `src-tauri/Cargo.toml`; commit, push.
2. Đăng release: `gh release create v0.1.2 --title "Oxpad 0.1.2" --notes "…"`
   (tag phải khớp version, nếu không workflow dừng ở bước kiểm tra). Ghi chú release hiện trong hộp thoại cập nhật.
3. Chờ khoảng 15–20 phút (Actions › Release). Workflow:
   - Linux x64 + ARM: `.deb`, `.rpm`, AppImage (+ `.sig`)
   - Windows x64: `setup.exe`, `.msi` (+ `.sig`)
   - macOS universal: `.dmg` đã ký + notarize, `.app.tar.gz` (+ `.sig`)
   - cuối cùng chạy `scripts/publish-release.mjs`: `latest.json` + file tên cố định cho oxpad.app/download/*
4. Một nền tảng lỗi thì các nền tảng khác vẫn lên. Sửa xong chạy lại: `gh workflow run release.yml -f tag=v0.1.2`.
5. Microsoft Store: build MSIX (`docs/MICROSOFT_STORE.md`) và nộp bản mới trong Partner Center.

Build tay vẫn dùng được khi cần: `.\scripts\release-windows.ps1` (Windows), `scripts/build-mac-release.sh` (Mac),
rồi `node scripts/publish-release.mjs v0.1.2`.

## Secrets cho GitHub Actions

Settings › Secrets and variables › Actions. Đặt bằng `gh secret set` (giá trị đọc từ stdin, không hiện ra màn hình):

| Secret | Nội dung |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | nội dung file `oxpad-updater.key` (đã có) |
| `APPLE_CERTIFICATE` | chứng chỉ **Developer ID Application** (kèm khoá riêng) xuất ra `.p12`, mã hoá base64 |
| `APPLE_CERTIFICATE_PASSWORD` | mật khẩu đặt khi xuất `.p12` |
| `APPLE_ID` | email Apple ID dùng notarize |
| `APPLE_PASSWORD` | mật khẩu riêng cho app (app-specific password, tạo ở account.apple.com) |
| `APPLE_TEAM_ID` | Team ID 10 ký tự (developer.apple.com › Membership) |

Thiếu `APPLE_CERTIFICATE` thì workflow bỏ qua bản macOS. Thiếu ba secret notarize thì DMG vẫn ký nhưng chưa notarize.

### Đưa chữ ký Mac lên (làm trên máy Mac có chứng chỉ)

```bash
# 1. Xuất chứng chỉ: Keychain Access › My Certificates › "Developer ID Application: …"
#    (mở ra thấy khoá riêng bên dưới) › chuột phải › Export… › định dạng .p12, đặt mật khẩu.
#    Hoặc bằng lệnh (hỏi mật khẩu .p12 và mật khẩu đăng nhập Mac):
security export -k login.keychain-db -t identities -f pkcs12 -o ~/Desktop/oxpad-devid.p12

# 2. Đặt secrets (gh đã đăng nhập tài khoản có quyền vào repo)
base64 -i ~/Desktop/oxpad-devid.p12 | gh secret set APPLE_CERTIFICATE --repo BoxiBoxi/RustNotepad
gh secret set APPLE_CERTIFICATE_PASSWORD --repo BoxiBoxi/RustNotepad   # dán mật khẩu .p12
gh secret set APPLE_ID --repo BoxiBoxi/RustNotepad
gh secret set APPLE_PASSWORD --repo BoxiBoxi/RustNotepad               # mật khẩu riêng cho app
gh secret set APPLE_TEAM_ID --repo BoxiBoxi/RustNotepad

# 3. Xoá file .p12 sau khi đặt xong
rm ~/Desktop/oxpad-devid.p12
```

Lưu ý: `security export -t identities` xuất **mọi** chứng chỉ có khoá trong keychain; nếu máy có nhiều chứng chỉ,
xuất riêng "Developer ID Application" bằng Keychain Access. Kiểm tra: `gh secret list --repo BoxiBoxi/RustNotepad`.

## Link tải luôn là bản mới nhất

Trang web dùng các link sau (nginx chuyển tới `releases/latest/download/<file tên cố định>`), không cần sửa khi ra bản mới:

| Link | File |
|---|---|
| https://oxpad.app/download/windows | Oxpad_x64-setup.exe |
| https://oxpad.app/download/windows-msi | Oxpad_x64.msi |
| https://oxpad.app/download/mac | Oxpad_universal.dmg |
| https://oxpad.app/download/linux · `/linux-arm` | Oxpad_amd64.AppImage · Oxpad_aarch64.AppImage |
| https://oxpad.app/download/deb · `/deb-arm` | Oxpad_amd64.deb · Oxpad_arm64.deb |
| https://oxpad.app/download/rpm · `/rpm-arm` | Oxpad_x86_64.rpm · Oxpad_aarch64.rpm |
| https://oxpad.app/download | trang release mới nhất |
