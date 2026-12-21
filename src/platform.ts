// Hộp thoại, cửa sổ, sự kiện của Tauri, có phương án dự phòng khi chạy trong trình duyệt
// thường (npm run dev) để xem giao diện mà không cần build Rust.
import { isTauri } from "./api";
import { t } from "./i18n";

export const isMac = navigator.userAgent.includes("Mac");
export const isWindows = navigator.userAgent.includes("Windows");
/** Ký hiệu phím tắt hiển thị: ⌘ trên Mac, Ctrl+ trên Windows/Linux */
export const MOD = isMac ? "⌘" : "Ctrl+";
export const SHIFT = isMac ? "⇧" : "Shift+";
export const ALT = isMac ? "⌥" : "Alt+";

export async function pickFiles(defaultPath?: string): Promise<string[]> {
  if (!isTauri) {
    const p = prompt(t("Đường dẫn file (chế độ trình duyệt):"), "/demo/ghi-chu.md");
    return p ? [p] : [];
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const r = await open({ multiple: true, directory: false, defaultPath });
  if (!r) return [];
  return Array.isArray(r) ? r : [r];
}

export async function pickFolder(defaultPath?: string): Promise<string | null> {
  if (!isTauri) return prompt(t("Đường dẫn thư mục (chế độ trình duyệt):"), "/demo");
  const { open } = await import("@tauri-apps/plugin-dialog");
  const r = await open({ directory: true, multiple: false, defaultPath });
  return typeof r === "string" ? r : null;
}

export async function pickSavePath(defaultPath: string): Promise<string | null> {
  if (!isTauri) return prompt(t("Lưu thành (chế độ trình duyệt):"), "/demo/" + defaultPath);
  const { save } = await import("@tauri-apps/plugin-dialog");
  return save({ defaultPath });
}

export async function confirmDialog(message: string, okLabel: string): Promise<boolean> {
  if (!isTauri) return confirm(message);
  const { ask } = await import("@tauri-apps/plugin-dialog");
  return ask(message, { title: "Oxpad", kind: "warning", okLabel, cancelLabel: t("Huỷ") });
}

/** Hiện cửa sổ chính (khởi tạo ẩn để không lộ khung trống lúc mở app). */
export async function showWindow() {
  if (!isTauri) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().show().catch(() => {});
}

export async function setWindowTitle(title: string) {
  document.title = title;
  if (!isTauri) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().setTitle(title).catch(() => {});
}

/** Đóng cửa sổ; vẫn đi qua onCloseRequested nên phiên làm việc được lưu. */
export async function closeWindow() {
  if (!isTauri) return window.close();
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().close();
}

export async function toggleFullscreen() {
  if (!isTauri) {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen().catch(() => {});
    return;
  }
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const w = getCurrentWindow();
  await w.setFullscreen(!(await w.isFullscreen()));
}

export async function onCloseRequested(fn: () => Promise<void>) {
  if (!isTauri) {
    window.addEventListener("beforeunload", () => void fn());
    return;
  }
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().onCloseRequested(async () => {
    await fn();
  });
}

export async function onDropPaths(fn: (paths: string[]) => void) {
  if (!isTauri) return;
  const { getCurrentWebview } = await import("@tauri-apps/api/webview");
  await getCurrentWebview().onDragDropEvent((e) => {
    if (e.payload.type === "drop") fn(e.payload.paths);
  });
}

export async function listenEvent<T>(name: string, fn: (payload: T) => void) {
  if (!isTauri) return;
  const { listen } = await import("@tauri-apps/api/event");
  await listen<T>(name, (e) => fn(e.payload));
}

export function basename(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function dirname(path: string) {
  const parts = path.split(/[\\/]/);
  parts.pop();
  return parts.join(path.includes("\\") ? "\\" : "/");
}

export async function clipboardWrite(text: string) {
  if (isTauri) {
    const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
    return writeText(text);
  }
  return navigator.clipboard.writeText(text);
}

export async function clipboardRead(): Promise<string> {
  if (isTauri) {
    const { readText } = await import("@tauri-apps/plugin-clipboard-manager");
    return (await readText()) ?? "";
  }
  return navigator.clipboard.readText();
}

export async function openUrl(url: string) {
  if (isTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    return openUrl(url);
  }
  window.open(url, "_blank");
}

export async function revealInFolder(path: string) {
  if (!isTauri) return;
  const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
  return revealItemInDir(path);
}

export const isAbsolutePath = (p: string) => /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(p);

/** macOS: dựng lại thanh menu hệ thống theo ngôn ngữ giao diện. */
export async function invokeMenuLanguage(lang: string) {
  if (!isTauri) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_menu_language", { lang }).catch(() => {});
}
