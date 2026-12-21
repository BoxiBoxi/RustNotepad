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
- GitHub Actions (Linux): Settings › Secrets and variables › Actions › New secret
  `TAURI_SIGNING_PRIVATE_KEY` = toàn bộ nội dung file khoá. Thiếu secret thì AppImage không tự cập nhật được.
- `src-tauri/tauri.updater.conf.json` bật `createUpdaterArtifacts` (tạo file `.sig`); chỉ dùng khi phát hành,
  build thường (`npm run tauri build`) không cần khoá.

## Các bước

1. Tăng `version` trong `src-tauri/tauri.conf.json` (vd 0.1.1), `package.json`, `src-tauri/Cargo.toml`; commit, push.
2. Tạo release trên GitHub: `gh release create v0.1.1 --title "Oxpad 0.1.1" --notes "…"`.
   Ghi chú release (notes) được hiện trong hộp thoại cập nhật.
   Đăng release sẽ chạy GitHub Actions build bản Linux và tải lên.
3. Windows: `.\scripts\release-windows.ps1` (build + tải lên setup.exe, .msi và .sig).
4. macOS (trên máy Mac): `scripts/build-mac-release.sh`, rồi tải lên `.dmg`, `.app.tar.gz` và `.sig` theo lệnh script in ra.
5. Khi đủ bản cài: `node scripts/publish-release.mjs v0.1.1`
   - tạo và tải lên `latest.json` (từ các file `.sig`)
   - tải lên bản sao tên cố định (`Oxpad_x64-setup.exe`, `Oxpad_universal.dmg`, `Oxpad_amd64.AppImage`…)
6. Microsoft Store: build MSIX (`docs/MICROSOFT_STORE.md`) và nộp bản mới trong Partner Center.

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
