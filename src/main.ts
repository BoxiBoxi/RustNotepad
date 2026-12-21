import "./styles.css";
import { api } from "./api";
import {
  applySettings, closeFind, ensureTab, initChrome, isFindOpen, isMac, menubarMenus, MENU_COMMANDS, openDropped, openPath,
  restoreSession, runCommand, saveSessionNow, settings, showPalette, toggleSidebar, updaterHost, view,
} from "./app";
import { checkForUpdates } from "./updater";
import { initMenubar } from "./menubar";
import { lang, translateDom } from "./i18n";
import { invokeMenuLanguage } from "./platform";
import { isOpen as paletteOpen } from "./palette";
import { iconSvg } from "./icons";
import { isWindows, listenEvent, onCloseRequested, onDropPaths, showWindow } from "./platform";

document.body.classList.add(isMac ? "mac" : isWindows ? "win" : "linux");
document.documentElement.lang = lang;

// thanh cuộn tự ẩn (Windows / Linux): đánh dấu khung đang cuộn để con trượt hiện ra, rồi mờ dần
if (!isMac) {
  const timers = new WeakMap<Element, number>();
  document.addEventListener(
    "scroll",
    (e) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!el) return;
      el.classList.add("scrolling");
      clearTimeout(timers.get(el));
      timers.set(el, window.setTimeout(() => el.classList.remove("scrolling"), 900));
    },
    { capture: true, passive: true },
  );
}
translateDom();

// App desktop: không để lộ menu chuột phải và phím tắt của trình duyệt (Tải lại, Quay lại, In, Chia sẻ…).
// Ô nhập liệu vẫn giữ menu Cắt / Copy / Dán của hệ thống; editor và tab có menu riêng.
// Bản dev giữ nguyên để còn dùng được "Inspect".
if (!import.meta.env.DEV) {
  document.addEventListener("contextmenu", (e) => {
    const el = e.target instanceof Element ? e.target : null;
    if (el?.closest("input, textarea") && !el.closest(".cm-editor")) return;
    e.preventDefault();
  });
  window.addEventListener("keydown", (e) => {
    const k = e.key;
    const mod = e.ctrlKey || e.metaKey;
    const browserKey =
      k === "F5" || k === "BrowserBack" || k === "BrowserForward" || k === "BrowserRefresh" ||
      (mod && !e.altKey && ["r", "R", "j", "J", "u", "U"].includes(k)) ||
      (e.altKey && !mod && (k === "ArrowLeft" || k === "ArrowRight") && !(e.target instanceof Element && e.target.closest(".cm-editor")));
    if (browserKey) e.preventDefault();
  });
  // nút Back / Forward trên chuột
  window.addEventListener("mouseup", (e) => {
    if (e.button === 3 || e.button === 4) e.preventDefault();
  });
}
if (isMac && lang !== "vi") void invokeMenuLanguage(lang);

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
    else if (e.key === "F11" && !isMac) id = "fullscreen";
    else if (e.key === "F3" && !e.altKey) id = mod ? (e.shiftKey ? "find-selected-prev" : "find-selected") : e.shiftKey ? "find-prev" : "find-next";
    else if (e.key === "F4" && !mod && !e.altKey) id = e.shiftKey ? "result-prev" : "result-next";
    else if (e.key === "Escape" && isFindOpen() && !document.querySelector(".cm-tooltip-autocomplete, .ctxmenu, #palette:not([hidden])")) {
      e.preventDefault();
      closeFind();
      return;
    } else if (mod && e.altKey && !e.shiftKey && e.code === "KeyF") id = "replace";
    else if (mod && !e.altKey) {
      if (key === "n") id = "new";
      else if (key === "t" && e.shiftKey) id = "reopen-closed";
      else if (key === "o") id = e.shiftKey ? "open-folder" : "open";
      else if (key === "s") id = e.shiftKey ? "save-as" : "save";
      else if (key === "w") id = "close-tab";
      else if (key === "p") id = e.shiftKey ? "palette" : "quick-open";
      else if (key === "f") id = e.shiftKey ? "find-in-files" : "find";
      else if (key === "v" && e.shiftKey) id = "preview";
      else if (key === "h" && !isMac && !e.shiftKey) id = "replace";
      else if (key === "m" && !isMac && !e.shiftKey) id = "mark";
      else if (key === "g" && isMac) id = e.shiftKey ? "find-prev" : "find-next";
      else if (key === "g" && !isMac && !e.shiftKey) id = "goto-line";
      else if (key === "l" && isMac && !e.shiftKey) id = "goto-line";
      else if (key === "e" && isMac && !e.shiftKey) id = "find-selected";
      else if (key === "b" && !e.shiftKey) id = "toggle-sidebar";
      else if (key === "," && !e.shiftKey) id = "settings";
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

for (const id of ["btn-open-folder", "btn-open-file"]) document.getElementById(id)!.innerHTML = iconSvg("plus", 14, 2);
for (const id of ["results-close"]) document.getElementById(id)!.innerHTML = iconSvg("x", 14, 2);
document.querySelector("#find .x")!.innerHTML = iconSvg("x", 14, 2);
if (!isMac) initMenubar(document.getElementById("menubar")!, menubarMenus);
// icon hàng tiêu đề (macOS) lấy cùng bộ Lucide với phần còn lại
document.getElementById("btn-sidebar")!.innerHTML = iconSvg("sidebar", 16);
document.getElementById("btn-palette")!.innerHTML = iconSvg("command", 16);
document.getElementById("btn-palette")!.onclick = showPalette;
document.getElementById("btn-sidebar")!.onclick = toggleSidebar;
document.getElementById("btn-open-folder")!.onclick = () => runCommand("open-folder");
document.getElementById("btn-open-file")!.onclick = () => runCommand("open");

async function boot() {
  applySettings();
  initChrome();
  const restored = await restoreSession();
  initChrome(); // dựng lại theo cài đặt đã khôi phục
  if (!restored) ensureTab();
  // hiện cửa sổ sau khi trình duyệt vẽ xong khung hình đầu (hai lần rAF = đã qua một lần vẽ);
  // WebView trong cửa sổ ẩn có thể hoãn rAF, nên có hẹn giờ dự phòng
  let shown = false;
  const show = () => {
    if (shown) return;
    shown = true;
    void showWindow();
  };
  requestAnimationFrame(() => requestAnimationFrame(show));
  setTimeout(show, 150);

  // file truyền vào từ dòng lệnh (`rnp file.txt`) hoặc Finder "Mở bằng"
  for (const p of await api.takePendingFiles().catch(() => [])) await openPath(p);

  await listenEvent<string[]>("open-files", (paths) => paths.forEach((p) => void openPath(p)));
  await listenEvent<string>("menu", (id) => runCommand(id));
  await onDropPaths((paths) => void openDropped(paths));
  await onCloseRequested(saveSessionNow);
  view.focus();

  // kiểm tra bản mới sau khi app đã mở xong, không làm chậm lúc khởi động
  if (settings.autoUpdate) setTimeout(() => void checkForUpdates(updaterHost, false), 5000);
}

void boot();
