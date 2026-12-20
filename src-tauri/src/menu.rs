//! Thanh menu ứng dụng (chỉ gắn vào app trên macOS).
//! Mục tuỳ biến phát sự kiện "menu" kèm id cho giao diện xử lý.

use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Runtime};

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let item = |id: &str, label: &str, accel: Option<&str>| {
        let b = MenuItemBuilder::with_id(id, label);
        match accel {
            Some(a) => b.accelerator(a).build(app),
            None => b.build(app),
        }
    };

    let app_menu = SubmenuBuilder::new(app, "RustNotepad")
        .about(None)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;

    let file = SubmenuBuilder::new(app, "Tệp")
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

    let edit = SubmenuBuilder::new(app, "Sửa")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    let view = SubmenuBuilder::new(app, "Xem")
        .item(&item("palette", "Bảng lệnh…", Some("CmdOrCtrl+Shift+P"))?)
        .item(&item("toggle-sidebar", "Ẩn/hiện thanh bên", Some("CmdOrCtrl+B"))?)
        .item(&item("toggle-wrap", "Tự xuống dòng", Some("Alt+Z"))?)
        .item(&item("toggle-whitespace", "Hiện ký tự ẩn", None)?)
        .separator()
        .item(&item("next-tab", "Tab sau", Some("Ctrl+Tab"))?)
        .item(&item("prev-tab", "Tab trước", Some("Ctrl+Shift+Tab"))?)
        .separator()
        .fullscreen()
        .build()?;

    let window = SubmenuBuilder::new(app, "Cửa sổ")
        .minimize()
        .maximize()
        .build()?;

    MenuBuilder::new(app)
        .items(&[&app_menu, &file, &edit, &view, &window])
        .build()
}
