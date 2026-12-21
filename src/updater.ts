// Tự cập nhật cho bản tải từ GitHub Releases (setup.exe / .msi, .dmg, AppImage).
// App đọc latest.json của release mới nhất; bản cập nhật được kiểm chữ ký bằng khoá công khai
// trong tauri.conf.json (plugins.updater.pubkey) trước khi cài.
// Bản Microsoft Store / Mac App Store do Store tự cập nhật; Linux .deb / .rpm dùng trình quản lý gói.
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./api";
import { t } from "./i18n";
import { confirmDialog } from "./platform";

type Channel = "github" | "store" | "package";

/** Phiên bản đã bấm "Để sau": không hỏi lại khi tự kiểm tra lúc mở app. */
const SKIP_KEY = "oxpad.skipUpdate";

export interface UpdaterHost {
  toast(message: string, kind?: "info" | "warn" | "error"): void;
  /** Số tab có thay đổi chưa lưu (vào file có đường dẫn). */
  unsavedCount(): number;
  saveSession(): Promise<void>;
}

let busy = false;

async function channel(): Promise<Channel | null> {
  if (!isTauri || import.meta.env.DEV) return null;
  return invoke<Channel>("update_channel").catch(() => null);
}

export async function appVersion(): Promise<string> {
  if (!isTauri) return "dev";
  const { getVersion } = await import("@tauri-apps/api/app");
  return getVersion();
}

/**
 * Kiểm tra bản mới. manual = true khi người dùng chọn Trợ giúp › Kiểm tra cập nhật:
 * khi đó luôn báo kết quả (đã mới nhất, lỗi mạng, bản Store…). Khi tự kiểm tra lúc mở app
 * thì chỉ lên tiếng nếu có bản mới.
 */
export async function checkForUpdates(host: UpdaterHost, manual: boolean) {
  if (busy) return;
  const ch = await channel();
  if (ch !== "github") {
    if (manual) {
      if (ch === "store") host.toast(t("Bản cài từ Store được Store tự cập nhật."));
      else if (ch === "package") host.toast(t("Bản cài bằng .deb / .rpm: cập nhật qua trình quản lý gói, hoặc tải bản mới ở oxpad.app."));
      else host.toast(t("Chỉ kiểm tra cập nhật được trong app đã cài."));
    }
    return;
  }
  busy = true;
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      if (manual) host.toast(t("Bạn đang dùng bản mới nhất ({0}).", await appVersion()));
      return;
    }
    if (!manual && localStorage.getItem(SKIP_KEY) === update.version) return;

    const ok = await confirmDialog(
      t("Đã có Oxpad {0} (bạn đang dùng {1}). Tải và cài bản mới ngay?", update.version, update.currentVersion),
      t("Cập nhật"),
    );
    if (!ok) {
      localStorage.setItem(SKIP_KEY, update.version);
      return;
    }
    if (host.unsavedCount() > 0) {
      host.toast(t("Hãy lưu các file đang sửa trước khi cập nhật."), "warn");
      return;
    }
    await host.saveSession();
    host.toast(t("Đang tải bản cập nhật…"));
    await update.downloadAndInstall();
    // Windows: bộ cài tự đóng app và mở lại sau khi cài. macOS / Linux: khởi động lại tại đây.
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  } catch (e) {
    if (manual) host.toast(t("Không kiểm tra được bản cập nhật: {0}", String(e)), "error");
    else console.warn("update check failed", e);
  } finally {
    busy = false;
  }
}
