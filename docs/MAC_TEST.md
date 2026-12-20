# Kiểm tra RustNotepad trên macOS

Tài liệu cho người / agent test trên máy Mac. App mới được build và chạy thử trên Windows;
phần dành riêng cho Mac đã viết nhưng **chưa từng chạy trên Mac**.

## Chuẩn bị

```sh
xcode-select --install            # nếu chưa có
curl https://sh.rustup.rs -sSf | sh
git clone https://github.com/BoxiBoxi/RustNotepad.git && cd RustNotepad
npm install
npm run tauri dev                 # chạy thử
cd src-tauri && cargo test        # 33 test Rust phải qua
```

## Danh sách cần kiểm tra

Ghi lại lỗi kèm ảnh chụp. Sửa được thì sửa, commit từng lỗi một.

**Cửa sổ và giao diện Mac**
- [ ] Thanh tiêu đề trong suốt (`titleBarStyle: Overlay`): ba nút đỏ/vàng/xanh không đè lên hàng tab hoặc thanh bên
- [ ] Kéo cửa sổ bằng vùng tiêu đề được
- [ ] Không có thanh menu HTML và thanh công cụ (chỉ hiện trên Windows/Linux)
- [ ] Kiểu Mac: thanh bên xám nhạt, Cài đặt dạng khối bo góc gom nhóm, bản tối đẹp
- [ ] Thanh cuộn hệ thống (không dùng thanh cuộn tự vẽ của Windows)

**Menu hệ thống (src-tauri/src/menu.rs)**
- [ ] Menu RustNotepad / Tệp / Sửa / Tìm / Xem đủ mục, phím tắt ⌘ đúng
- [ ] Đổi ngôn ngữ trong Cài đặt › Chung sang English: menu hệ thống đổi theo sang tiếng Anh
- [ ] ⌘Q thoát, ⌘W đóng tab, ⌘, mở Cài đặt, ⌘⇧P bảng lệnh, ⌘⇧V xem trước

**Phím tắt riêng của Mac**
- [ ] ⌃⇧⌘→ / ← mở rộng / thu hẹp vùng chọn
- [ ] ⌃U, ⌃⇧U đổi kiểu chữ (⌥U trên Mac là phím chết nên không dùng)
- [ ] ⌘D nhân đôi dòng, ⌘⌥↑/↓ thêm con trỏ, ⌘⇧Y tính nhanh
- [ ] Gõ tiếng Việt bằng Telex/VNI (bộ gõ macOS và EVKey/OpenKey) không bị lặp chữ, mất dấu

**File**
- [ ] Mở file bằng kéo thả vào cửa sổ và vào icon trên Dock
- [ ] "Open With › RustNotepad" trong Finder (sau khi build bản .app)
- [ ] Lưu file có dấu tiếng Việt trong tên, đường dẫn có dấu cách
- [ ] Sửa file từ ngoài (vd `echo dòng >> a.log`): tab tự tải lại, con trỏ ở cuối thì bám theo cuối
- [ ] Xem trước Markdown có ảnh `![](img/a.png)` đường dẫn tương đối
- [ ] Mở `samples/tcvn3-mau.txt`, chạy Công cụ › Tiếng Việt › TCVN3 / VNI → Unicode (tự nhận)

**Build bản phát hành**

```sh
npm run tauri build               # ra .app và .dmg trong src-tauri/target/release/bundle/
```

- [ ] Icon trong Dock / Finder / Launchpad đúng (icons/icon.icns)
- [ ] Mở .dmg, kéo vào Applications, chạy được (máy chưa ký mã: chuột phải › Open)

Ký mã và notarize để phân phối cần tài khoản Apple Developer: chưa làm.
