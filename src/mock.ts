// Dữ liệu giả khi chạy giao diện trong trình duyệt (không có Tauri).
// Chỉ phục vụ xem thử giao diện; app thật dùng lệnh Rust.
import type { DirEntry, OpenedDoc, SearchOptions, SearchResult } from "./api";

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
  async renameFile(path: string, newName: string) {
    const to = path.replace(/[^/]+$/, newName);
    if (to !== path && files.has(to)) throw `Đã có file tên "${newName}" trong thư mục này`;
    const text = files.get(path);
    if (text === undefined) throw `Không đổi tên được ${path}`;
    files.delete(path);
    files.set(to, text);
    return to;
  },
  async openTerminal(_dir: string) {},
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
  async readDataUrl(path: string): Promise<string> {
    // chế độ trình duyệt: một ảnh mẫu để thử khung xem trước
    if (/\.(png|jpe?g|gif|svg|webp)$/i.test(path)) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="90"><rect width="240" height="90" rx="12" fill="#e0560a"/><text x="120" y="54" font-family="sans-serif" font-size="18" fill="#fff" text-anchor="middle">${path.split("/").pop()}</text></svg>`;
      return "data:image/svg+xml;base64," + btoa(svg);
    }
    throw new Error(`Không mở được ${path}: không có trong chế độ trình duyệt`);
  },
  async findInFiles(dir: string, o: SearchOptions): Promise<SearchResult> {
    let src = o.regex ? o.query : o.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (o.wholeWord) src = `\\b(?:${src})\\b`;
    const re = new RegExp(src, "g" + (o.caseSensitive ? "" : "i") + (o.dotAll ? "s" : "") + "mu");
    const files = [];
    let total = 0;
    for (const [path, text] of files_(dir)) {
      const hits = [];
      for (const [i, line] of text.split("\n").entries()) {
        const ranges: [number, number][] = [...line.matchAll(re)].filter((m) => m[0]).map((m) => [m.index!, m.index! + m[0].length]);
        if (ranges.length) hits.push({ line: i + 1, text: line, ranges });
        total += ranges.length;
      }
      if (hits.length) files.push({ path, hits });
    }
    return { files, totalMatches: total, filesSearched: files_(dir).length, truncated: false };
  },
  async replaceInFiles() {
    throw "Thay trong thư mục chỉ chạy trong app (cần lõi Rust)";
  },
  async fileStamps(paths: string[]) {
    return paths.map(() => "0:0");
  },
  async transformText(tool: string, text: string) {
    if (tool === "upper") return text.toUpperCase();
    if (tool === "lower") return text.toLowerCase();
    throw "Công cụ này chỉ chạy trong app (cần lõi Rust)";
  },
};

function files_(dir: string): [string, string][] {
  const prefix = dir.replace(/\/$/, "") + "/";
  return [...files].filter(([p]) => p.startsWith(prefix));
}
