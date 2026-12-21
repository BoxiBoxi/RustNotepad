//! Thanh menu ứng dụng (chỉ gắn vào app trên macOS).
//! Mục tuỳ biến phát sự kiện "menu" kèm id cho giao diện xử lý.

use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Runtime};

/// Bản dịch tiếng Anh của nhãn menu; tiếng Việt là khoá.
fn en(label: &str) -> &str {
    match label {
        "Cài đặt…" => "Settings…",
        "Kiểm tra cập nhật…" => "Check for Updates…",
        "Tệp" => "File",
        "Tab mới" => "New Tab",
        "Mở file…" => "Open File…",
        "Mở thư mục…" => "Open Folder…",
        "Đi tới file…" => "Go to File…",
        "Lưu" => "Save",
        "Lưu thành…" => "Save As…",
        "Đóng tab" => "Close Tab",
        "Sửa" => "Edit",
        "Tìm" => "Find",
        "Tìm…" => "Find…",
        "Thay thế…" => "Replace…",
        "Tìm trong thư mục…" => "Find in Folder…",
        "Đánh dấu…" => "Mark…",
        "Tìm tiếp" => "Find Next",
        "Tìm ngược lại" => "Find Previous",
        "Tìm từ đang chọn" => "Use Selection for Find",
        "Đi tới dòng…" => "Go to Line…",
        "Xem" => "View",
        "Bảng lệnh…" => "Command Palette…",
        "Ẩn/hiện thanh bên" => "Toggle Sidebar",
        "Ẩn/hiện thanh công cụ" => "Toggle Toolbar",
        "Tự xuống dòng" => "Word Wrap",
        "Hiện ký tự ẩn" => "Show Invisibles",
        "Tab sau" => "Next Tab",
        "Tab trước" => "Previous Tab",
        "Cửa sổ" => "Window",
        "Xem trước Markdown / HTML" => "Markdown / HTML Preview",
        other => other,
    }
}

pub fn build<R: Runtime>(app: &AppHandle<R>, lang: &str) -> tauri::Result<Menu<R>> {
    let tr = |label: &'static str| -> &'static str { if lang == "vi" { label } else { en(label) } };
    let item = |id: &str, label: &'static str, accel: Option<&str>| {
        let b = MenuItemBuilder::with_id(id, tr(label));
        match accel {
            Some(a) => b.accelerator(a).build(app),
            None => b.build(app),
        }
    };

    let app_menu = SubmenuBuilder::new(app, "Oxpad")
        .about(None)
        .item(&item("check-updates", "Kiểm tra cập nhật…", None)?)
        .separator()
        .item(&item("settings", "Cài đặt…", Some("CmdOrCtrl+,"))?)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;

    let file = SubmenuBuilder::new(app, tr("Tệp"))
        .item(&item("new", "Tab mới", Some("CmdOrCtrl+N"))?)
        .item(&item("open", "Mở file…", Some("CmdOrCtrl+O"))?)
        .item(&item("open-folder", "Mở thư mục…", Some("CmdOrCtrl+Shift+O"))?)
        .item(&item("quick-open", "Đi tới file…", Some("CmdOrCtrl+P"))?)
        .separator()
        .item(&item("save", "Lưu", Some("CmdOrCtrl+S"))?)
        .item(&item("save-as", "Lưu thành…", Some("CmdOrCtrl+Shift+S"))?)
        .separator()
        .item(&item("close-tab", "Đóng tab", Some("CmdOrCtrl+W"))?)
        .build()?;

    let edit = SubmenuBuilder::new(app, tr("Sửa"))
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    let find = SubmenuBuilder::new(app, tr("Tìm"))
        .item(&item("find", "Tìm…", Some("CmdOrCtrl+F"))?)
        .item(&item("replace", "Thay thế…", Some("CmdOrCtrl+Alt+F"))?)
        .item(&item("find-in-files", "Tìm trong thư mục…", Some("CmdOrCtrl+Shift+F"))?)
        .item(&item("mark", "Đánh dấu…", None)?)
        .separator()
        .item(&item("find-next", "Tìm tiếp", Some("CmdOrCtrl+G"))?)
        .item(&item("find-prev", "Tìm ngược lại", Some("CmdOrCtrl+Shift+G"))?)
        .item(&item("find-selected", "Tìm từ đang chọn", Some("CmdOrCtrl+E"))?)
        .separator()
        .item(&item("goto-line", "Đi tới dòng…", Some("CmdOrCtrl+L"))?)
        .build()?;

    let view = SubmenuBuilder::new(app, tr("Xem"))
        .item(&item("palette", "Bảng lệnh…", Some("CmdOrCtrl+Shift+P"))?)
        .item(&item("toggle-sidebar", "Ẩn/hiện thanh bên", Some("CmdOrCtrl+B"))?)
        // Trên Mac thanh công cụ mặc định ẩn: để mục này ở menu Xem cho người dùng tìm thấy
        .item(&item("toggle-toolbar", "Ẩn/hiện thanh công cụ", None)?)
        .item(&item("toggle-wrap", "Tự xuống dòng", Some("Alt+Z"))?)
        .item(&item("toggle-whitespace", "Hiện ký tự ẩn", None)?)
        .item(&item("preview", "Xem trước Markdown / HTML", Some("CmdOrCtrl+Shift+V"))?)
        .separator()
        .item(&item("next-tab", "Tab sau", Some("Ctrl+Tab"))?)
        .item(&item("prev-tab", "Tab trước", Some("Ctrl+Shift+Tab"))?)
        .separator()
        .fullscreen()
        .build()?;

    let window = SubmenuBuilder::new(app, tr("Cửa sổ"))
        .minimize()
        .maximize()
        .build()?;

    MenuBuilder::new(app)
        .items(&[&app_menu, &file, &edit, &find, &view, &window])
        .build()
}
