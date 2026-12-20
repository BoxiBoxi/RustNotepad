import "./styles.css";
import { api } from "./api";
import {
  applySettings, ensureTab, isMac, MENU_COMMANDS, openDropped, openPath, restoreSession,
  runCommand, saveSessionNow, showPalette, toggleSidebar, view,
} from "./app";
import { isOpen as paletteOpen } from "./palette";
import { isWindows, listenEvent, onCloseRequested, onDropPaths } from "./platform";

document.body.classList.add(isMac ? "mac" : isWindows ? "win" : "linux");

// ---- phím tắt
// Trên macOS các phím có trong thanh menu do menu xử lý (xem src-tauri/src/menu.rs),
// nên ở đây bỏ qua để không chạy hai lần.
window.addEventListener(
  "keydown",
  (e) => {
    if (e.isComposing) return;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const key = e.key.toLowerCase();
    let id: string | null = null;
    if (e.ctrlKey && key === "tab") id = e.shiftKey ? "prev-tab" : "next-tab";
    else if (e.key === "F1") id = "palette";
    else if (mod && !e.altKey) {
      if (key === "n") id = "new";
      else if (key === "o") id = e.shiftKey ? "open-folder" : "open";
      else if (key === "s") id = e.shiftKey ? "save-as" : "save";
      else if (key === "w") id = "close-tab";
      else if (key === "p") id = e.shiftKey ? "palette" : "quick-open";
      else if (key === "b" && !e.shiftKey) id = "toggle-sidebar";
      else if (key === "=" || key === "+") id = "font-bigger";
      else if (key === "-") id = "font-smaller";
      else if (key === "0") id = "font-reset";
      else if (/^[1-9]$/.test(key)) id = `tab-${key}`;
    } else if (e.altKey && !mod && !e.shiftKey && e.code === "KeyZ") id = "toggle-wrap";
    if (!id) return;
    if (isMac && MENU_COMMANDS.has(id)) return;
    if (paletteOpen() && id !== "palette") return;
    e.preventDefault();
    e.stopPropagation();
    runCommand(id);
  },
  true,
);

document.getElementById("btn-palette")!.onclick = showPalette;
document.getElementById("btn-sidebar")!.onclick = toggleSidebar;
document.getElementById("btn-open-folder")!.onclick = () => runCommand("open-folder");

async function boot() {
  applySettings();
  const restored = await restoreSession();
  if (!restored) ensureTab();

  // file truyền vào từ dòng lệnh (`rnp file.txt`) hoặc Finder "Mở bằng"
  for (const p of await api.takePendingFiles().catch(() => [])) await openPath(p);

  await listenEvent<string[]>("open-files", (paths) => paths.forEach((p) => void openPath(p)));
  await listenEvent<string>("menu", (id) => runCommand(id));
  await onDropPaths((paths) => void openDropped(paths));
  await onCloseRequested(saveSessionNow);
  view.focus();
}

void boot();
