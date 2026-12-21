// Cầu nối tới các lệnh Rust (src-tauri/src/commands.rs)
import { invoke } from "@tauri-apps/api/core";
import { mockApi } from "./mock";

export type LineEnding = "LF" | "CRLF" | "CR";

export interface OpenedDoc {
  path: string;
  name: string;
  text: string;
  encoding: string;
  bom: boolean;
  lineEnding: LineEnding;
  hadErrors: boolean;
}

export interface DirEntry {
  name: string;
  path: string;
  isDir: boolean;
}

/** Đang chạy trong app Tauri (không phải trình duyệt thường). */
export const isTauri = "__TAURI_INTERNALS__" in window;

const tauriApi = {
  openFile: (path: string) => invoke<OpenedDoc>("open_file", { path }),
  reopenWithEncoding: (path: string, encoding: string) =>
    invoke<OpenedDoc>("reopen_with_encoding", { path, encoding }),
  saveFile: (path: string, text: string, encoding: string, bom: boolean, lineEnding: LineEnding) =>
    invoke<void>("save_file", { path, text, encoding, bom, lineEnding }),
  readDir: (path: string) => invoke<DirEntry[]>("read_dir", { path }),
  pathKind: (path: string) => invoke<"file" | "dir" | "missing">("path_kind", { path }),
  loadSession: () => invoke<string | null>("load_session"),
  saveSession: (data: string) => invoke<void>("save_session", { data }),
  takePendingFiles: () => invoke<string[]>("take_pending_files"),
  transformText: (tool: string, text: string) => invoke<string>("transform_text", { tool, text }),
  findInFiles: (dir: string, options: SearchOptions) => invoke<SearchResult>("find_in_files", { dir, options }),
  replaceInFiles: (dir: string, options: SearchOptions, replacement: string) =>
    invoke<ReplaceResult>("replace_in_files", { dir, options, replacement }),
  readDataUrl: (path: string) => invoke<string>("read_data_url", { path }),
  fileStamps: (paths: string[]) => invoke<(string | null)[]>("file_stamps", { paths }),
  renameFile: (path: string, newName: string) => invoke<string>("rename_file", { path, newName }),
  openTerminal: (dir: string) => invoke<void>("open_terminal", { dir }),
};

export const api: typeof tauriApi = isTauri ? tauriApi : (mockApi as unknown as typeof tauriApi);

export interface SearchOptions {
  query: string;
  regex: boolean;
  caseSensitive: boolean;
  wholeWord: boolean;
  dotAll: boolean;
  include: string;
  exclude: string;
}

export interface LineHit {
  line: number;
  text: string;
  /** vị trí khớp trong text (chỉ số chuỗi JS) */
  ranges: [number, number][];
}

export interface FileHit {
  path: string;
  hits: LineHit[];
}

export interface SearchResult {
  files: FileHit[];
  totalMatches: number;
  filesSearched: number;
  truncated: boolean;
}

export interface ReplaceResult {
  filesChanged: number;
  replacements: number;
  changedPaths: string[];
  skipped: string[];
}

export const ENCODINGS: [label: string, title: string][] = [
  ["UTF-8", "UTF-8"],
  ["UTF-16LE", "UTF-16 LE"],
  ["UTF-16BE", "UTF-16 BE"],
  ["windows-1258", "Windows-1258 · Tiếng Việt"],
  ["windows-1252", "Windows-1252 · Tây Âu"],
  ["windows-1250", "Windows-1250 · Trung Âu"],
  ["windows-1251", "Windows-1251 · Cyrillic"],
  ["windows-1253", "Windows-1253 · Hy Lạp"],
  ["windows-1254", "Windows-1254 · Thổ Nhĩ Kỳ"],
  ["windows-874", "Windows-874 · Thái"],
  ["KOI8-R", "KOI8-R · Nga"],
  ["Shift_JIS", "Shift_JIS · Nhật"],
  ["EUC-JP", "EUC-JP · Nhật"],
  ["EUC-KR", "EUC-KR · Hàn"],
  ["GBK", "GBK · Trung giản thể"],
  ["gb18030", "GB18030 · Trung"],
  ["Big5", "Big5 · Trung phồn thể"],
];
