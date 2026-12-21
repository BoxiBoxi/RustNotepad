//! RustNotepad — lõi Rust: đọc/ghi file, bảng mã, phiên làm việc, công cụ xử lý text.

mod commands;
mod document;
mod menu;
mod search;
mod dev_tools;
mod legacy_vn;
mod session;
mod text_tools;

use std::sync::Mutex;
use tauri::{Emitter, Manager};

/// File được yêu cầu mở trước khi giao diện sẵn sàng (tham số dòng lệnh, Finder "Open With").
pub struct PendingFiles(pub Mutex<Vec<String>>);

fn files_from_args() -> Vec<String> {
    std::env::args()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .filter_map(|a| std::path::absolute(&a).ok())
        .filter(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(PendingFiles(Mutex::new(files_from_args())))
        .setup(|app| {
            // Cửa sổ khởi tạo ẩn ("visible": false) để không lộ khung trống trong lúc WebView2 nạp;
            // giao diện tự hiện cửa sổ sau khi vẽ xong (main.ts). Lưới an toàn: nếu giao diện lỗi
            // và chưa hiện sau 3 giây thì Rust hiện giùm, app không bao giờ chạy mà vô hình.
            if let Some(win) = app.get_webview_window("main") {
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    if !win.is_visible().unwrap_or(true) {
                        let _ = win.show();
                    }
                });
            }
            let menu = menu::build(app.handle(), "vi")?;
            // macOS luôn có thanh menu hệ thống: cần menu riêng để ⌘W đóng tab
            // (thay vì đóng cửa sổ) và để Edit > Copy/Paste hoạt động trong WebView.
            #[cfg(target_os = "macos")]
            app.set_menu(menu)?;
            #[cfg(not(target_os = "macos"))]
            drop(menu);
            Ok(())
        })
        .on_menu_event(|app, event| {
            let _ = app.emit("menu", event.id().0.as_str());
        })
        .invoke_handler(tauri::generate_handler![
            commands::open_file,
            commands::update_channel,
            commands::reopen_with_encoding,
            commands::save_file,
            commands::read_dir,
            commands::file_stamps,
            commands::path_kind,
            commands::load_session,
            commands::save_session,
            commands::take_pending_files,
            commands::transform_text,
            commands::find_in_files,
            commands::replace_in_files,
            commands::set_menu_language,
            commands::read_data_url,
            commands::rename_file,
            commands::open_terminal,
        ])
        .build(tauri::generate_context!())
        .expect("không khởi động được RustNotepad");

    app.run(|_app, _event| {
        // macOS gửi file qua Apple Event khi người dùng mở file từ Finder / `open -a`
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            use tauri::Manager;
            let paths: Vec<String> = urls
                .iter()
                .filter_map(|u| u.to_file_path().ok())
                .map(|p| p.to_string_lossy().into_owned())
                .collect();
            if let Some(state) = _app.try_state::<PendingFiles>() {
                state.0.lock().unwrap().extend(paths.iter().cloned());
            }
            let _ = _app.emit("open-files", paths);
        }
    });
}
