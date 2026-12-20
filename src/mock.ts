// Dữ liệu giả khi chạy giao diện trong trình duyệt (không có Tauri).
// Chỉ phục vụ xem thử giao diện; app thật dùng lệnh Rust.
import type { DirEntry, OpenedDoc } from "./api";

const files = new Map<string, string>([
  ["/demo/src/main.rs", `use std::fs;
use encoding_rs::WINDOWS_1258;

/// Mở file và tự nhận diện bảng mã
pub fn open_file(path: &str) -> Result<Document, Error> {
    let bytes = fs::read(path)?;
    let encoding = detect_encoding(&bytes);
    let (text, _, had_errors) = encoding.decode(&bytes);

    if had_errors {
        log::warn!("Có ký tự không đọc được: {}", path);
    }

    Ok(Document {
        path: path.into(),
        text: text.into_owned(),
        encoding,
        dirty: false,
    })
}
`],
  ["/demo/ghi-chu.md", `# Ghi chú họp dự án, 20/12

## Việc cần làm
- [x] Chốt tên app: **RustNotepad**
- [x] Làm logo
- [x] Làm mockup giao diện
- [ ] Dựng khung Tauri + CodeMirror

## Ghi chú
Gõ tiếng Việt Telex/VNI thử ở đây: Cộng hoà xã hội chủ nghĩa Việt Nam.
`],
  ["/demo/config.json", `{
  "theme": "auto",
  "fontSize": 13,
  "wordWrap": false,
  "restoreSession": true
}
`],
]);

const dirs = new Set(["/demo", "/demo/src"]);

export const mockApi = {
  async openFile(path: string): Promise<OpenedDoc> {
    const text = files.get(path);
    if (text === undefined) throw `Không mở được ${path}: không tồn tại`;
    return { path, name: path.split("/").pop()!, text, encoding: "UTF-8", bom: false, lineEnding: "LF", hadErrors: false };
  },
  async reopenWithEncoding(path: string, _encoding: string) {
    return mockApi.openFile(path);
  },
  async saveFile(path: string, text: string) {
    files.set(path, text);
  },
  async readDir(path: string): Promise<DirEntry[]> {
    const prefix = path.replace(/\/$/, "") + "/";
    const names = new Map<string, boolean>();
    for (const d of dirs) if (d.startsWith(prefix) && !d.slice(prefix.length).includes("/")) names.set(d, true);
    for (const f of files.keys()) if (f.startsWith(prefix) && !f.slice(prefix.length).includes("/")) names.set(f, false);
    return [...names].map(([p, isDir]) => ({ path: p, name: p.split("/").pop()!, isDir }))
      .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
  },
  async pathKind(path: string) {
    return dirs.has(path) ? "dir" : files.has(path) ? "file" : "missing";
  },
  async loadSession() {
    return localStorage.getItem("rnp-session");
  },
  async saveSession(data: string) {
    localStorage.setItem("rnp-session", data);
  },
  async takePendingFiles() {
    return [] as string[];
  },
  async transformText(tool: string, text: string) {
    if (tool === "upper") return text.toUpperCase();
    if (tool === "lower") return text.toLowerCase();
    throw "Công cụ này chỉ chạy trong app (cần lõi Rust)";
  },
};
