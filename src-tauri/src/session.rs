//! Lưu / khôi phục phiên làm việc (danh sách tab, nội dung chưa lưu, cài đặt).
//! Dữ liệu là JSON do giao diện tạo; Rust chỉ lo ghi an toàn vào thư mục dữ liệu của app.

use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn session_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Không tìm được thư mục dữ liệu: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được {}: {e}", dir.display()))?;
    Ok(dir.join("session.json"))
}

pub fn load(app: &AppHandle) -> Result<Option<String>, String> {
    let path = session_path(app)?;
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| format!("Không đọc được phiên làm việc: {e}"))
}

pub fn save(app: &AppHandle, data: &str) -> Result<(), String> {
    let path = session_path(app)?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, data).map_err(|e| format!("Không lưu được phiên làm việc: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Không lưu được phiên làm việc: {e}"))
}
