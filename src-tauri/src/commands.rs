//! Các lệnh giao diện gọi qua `invoke`.

use crate::{document, search, session, text_tools, PendingFiles};
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn open_file(path: String) -> Result<document::OpenedDoc, String> {
    document::open(&path, None)
}

#[tauri::command]
pub fn reopen_with_encoding(path: String, encoding: String) -> Result<document::OpenedDoc, String> {
    document::open(&path, Some(&encoding))
}

#[tauri::command]
pub fn save_file(
    path: String,
    text: String,
    encoding: String,
    bom: bool,
    line_ending: String,
) -> Result<(), String> {
    document::save(&path, &text, &encoding, bom, &line_ending)
}

/// Dấu thời gian + kích thước của từng file ("mtime_ms:size"), None nếu không còn.
/// Giao diện so sánh để biết file bị sửa bên ngoài.
#[tauri::command]
pub async fn file_stamps(paths: Vec<String>) -> Vec<Option<String>> {
    paths
        .iter()
        .map(|p| {
            let m = std::fs::metadata(p).ok()?;
            if !m.is_file() {
                return None;
            }
            let ms = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis();
            Some(format!("{ms}:{}", m.len()))
        })
        .collect()
}

#[tauri::command]
pub async fn read_dir(path: String) -> Result<Vec<document::DirEntry>, String> {
    document::list_dir(&path)
}

#[tauri::command]
pub async fn path_kind(path: String) -> &'static str {
    let p = std::path::Path::new(&path);
    if p.is_dir() {
        "dir"
    } else if p.is_file() {
        "file"
    } else {
        "missing"
    }
}

#[tauri::command]
pub async fn load_session(app: AppHandle) -> Result<Option<String>, String> {
    session::load(&app)
}

#[tauri::command]
pub fn save_session(app: AppHandle, data: String) -> Result<(), String> {
    session::save(&app, &data)
}

#[tauri::command]
pub fn take_pending_files(state: State<PendingFiles>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

#[tauri::command]
pub fn transform_text(tool: String, text: String) -> Result<String, String> {
    text_tools::transform(&tool, &text)
}

#[tauri::command]
pub async fn find_in_files(dir: String, options: search::SearchOptions) -> Result<search::SearchResult, String> {
    tauri::async_runtime::spawn_blocking(move || search::find(&dir, &options))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn replace_in_files(
    dir: String,
    options: search::SearchOptions,
    replacement: String,
) -> Result<search::ReplaceResult, String> {
    tauri::async_runtime::spawn_blocking(move || search::replace(&dir, &options, &replacement))
        .await
        .map_err(|e| e.to_string())?
}

/// Dựng lại thanh menu hệ thống (macOS) theo ngôn ngữ giao diện.
#[tauri::command]
pub fn set_menu_language(app: tauri::AppHandle, lang: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let menu = crate::menu::build(&app, &lang).map_err(|e| e.to_string())?;
        app.set_menu(menu).map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, lang);
    Ok(())
}

/// Đọc một file (ảnh, CSS, script…) thành data URL, cho khung xem trước Markdown / HTML.
/// Giới hạn 20 MB để file lớn không làm treo giao diện.
#[tauri::command]
pub async fn read_data_url(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use base64::Engine;
        let meta = std::fs::metadata(&path).map_err(|e| format!("Không mở được {path}: {e}"))?;
        if meta.len() > 20 * 1024 * 1024 {
            return Err(format!("File quá lớn để xem trước: {path}"));
        }
        let bytes = std::fs::read(&path).map_err(|e| format!("Không mở được {path}: {e}"))?;
        let ext = std::path::Path::new(&path)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let mime = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            "bmp" => "image/bmp",
            "ico" => "image/x-icon",
            "avif" => "image/avif",
            "css" => "text/css",
            "js" | "mjs" => "text/javascript",
            "woff" => "font/woff",
            "woff2" => "font/woff2",
            "ttf" => "font/ttf",
            "otf" => "font/otf",
            _ => "application/octet-stream",
        };
        Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Đổi tên file trong cùng thư mục (menu chuột phải của tab). Trả về đường dẫn mới.
/// Không ghi đè: báo lỗi nếu đã có file trùng tên.
#[tauri::command]
pub async fn rename_file(path: String, new_name: String) -> Result<String, String> {
    let name = new_name.trim();
    if name.is_empty() || name.contains(['/', '\\']) || name == "." || name == ".." {
        return Err(format!("Tên không hợp lệ: {new_name}"));
    }
    let from = std::path::PathBuf::from(&path);
    let to = from.with_file_name(name);
    if to == from {
        return Ok(path);
    }
    // Windows / macOS không phân biệt hoa thường: "a.txt" → "A.txt" là cùng file, vẫn cho đổi
    let same_file = to.to_string_lossy().to_lowercase() == from.to_string_lossy().to_lowercase();
    if to.exists() && !same_file {
        return Err(format!("Đã có file tên \"{name}\" trong thư mục này"));
    }
    std::fs::rename(&from, &to).map_err(|e| format!("Không đổi tên được {path}: {e}"))?;
    Ok(to.to_string_lossy().into_owned())
}

/// Mở cửa sổ terminal tại thư mục cho trước.
#[tauri::command]
pub fn open_terminal(dir: String) -> Result<(), String> {
    use std::process::Command;
    if !std::path::Path::new(&dir).is_dir() {
        return Err(format!("Không tìm thấy thư mục {dir}"));
    }
    #[cfg(target_os = "windows")]
    let result = {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        // Windows Terminal nếu có, không thì PowerShell trong cửa sổ console mới
        Command::new("wt.exe")
            .args(["-d", &dir])
            .spawn()
            .or_else(|_| {
                Command::new("powershell.exe")
                    .args(["-NoExit"])
                    .current_dir(&dir)
                    .creation_flags(CREATE_NEW_CONSOLE)
                    .spawn()
            })
    };
    #[cfg(target_os = "macos")]
    let result = Command::new("open").args(["-a", "Terminal", &dir]).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = ["x-terminal-emulator", "gnome-terminal", "konsole", "xfce4-terminal", "xterm"]
        .iter()
        .find_map(|t| Command::new(t).current_dir(&dir).spawn().ok())
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::NotFound, "không tìm thấy terminal"));
    result.map(|_| ()).map_err(|e| format!("Không mở được terminal: {e}"))
}

/// Kênh cập nhật của bản đang chạy:
/// - "store": cài từ Microsoft Store (MSIX) hay Mac App Store, Store tự cập nhật
/// - "package": Linux cài bằng .deb / .rpm, cập nhật qua trình quản lý gói
/// - "github": bản tải từ GitHub (setup.exe / .msi, .dmg, AppImage), app tự cập nhật
#[tauri::command]
pub fn update_channel() -> &'static str {
    let exe = std::env::current_exe().unwrap_or_default();
    let path = exe.to_string_lossy().to_string();
    if cfg!(target_os = "windows") && path.to_ascii_lowercase().contains("\\windowsapps\\") {
        return "store";
    }
    if cfg!(target_os = "macos") {
        // app tải từ Mac App Store có file biên nhận trong Contents/_MASReceipt
        if let Some(contents) = exe.parent().and_then(|p| p.parent()) {
            if contents.join("_MASReceipt").exists() {
                return "store";
            }
        }
    }
    if cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_none() {
        return "package";
    }
    "github"
}
