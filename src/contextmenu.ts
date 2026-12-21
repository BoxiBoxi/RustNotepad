// Menu nổi có menu con: dùng cho menu chuột phải và thanh menu (Windows/Linux).
// Điều khiển được bằng chuột lẫn bàn phím (↑ ↓ ← → Enter Esc).

import { iconSvg, type IconName } from "./icons";

export interface MenuItem {
  label?: string;
  hint?: string;
  /** Icon bên trái nhãn (cột dấu ✓ dùng chung chỗ) */
  icon?: IconName;
  run?: () => unknown;
  submenu?: MenuItem[];
  checked?: boolean;
  disabled?: boolean;
  sep?: boolean;
}

export interface MenuOptions {
  /** Gọi khi menu đóng (vì bất cứ lý do gì). */
  onClose?: () => void;
  /** ← ở menu gốc / → ở mục không có menu con: thanh menu dùng để chuyển sang menu bên cạnh. */
  onSideKey?: (dir: -1 | 1) => void;
  /** Chọn sẵn mục đầu tiên (mở bằng bàn phím). */
  focusFirst?: boolean;
}

interface Level {
  el: HTMLElement;
  rows: { row: HTMLElement; item: MenuItem }[];
  index: number;
}

let levels: Level[] = [];
let options: MenuOptions = {};

export function isContextMenuOpen() {
  return levels.length > 0;
}

export function closeContextMenu() {
  if (!levels.length) return;
  levels.forEach((l) => l.el.remove());
  levels = [];
  const done = options.onClose;
  options = {};
  done?.();
}

function closeFrom(level: number) {
  levels.slice(level).forEach((l) => l.el.remove());
  levels = levels.slice(0, level);
}

function place(menu: HTMLElement, x: number, y: number, flipFrom?: DOMRect) {
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = x;
  let top = y;
  if (left + r.width > vw - 4) left = flipFrom ? flipFrom.left - r.width + 4 : vw - r.width - 4;
  if (top + r.height > vh - 4) top = Math.max(4, vh - r.height - 4);
  menu.style.left = `${Math.max(4, left)}px`;
  menu.style.top = `${top}px`;
}

function highlight(level: number, index: number) {
  const l = levels[level];
  if (!l) return;
  l.index = index;
  l.rows.forEach((r, i) => r.row.classList.toggle("on", i === index));
}

function openSub(level: number, index: number, focusFirst: boolean) {
  const l = levels[level];
  const entry = l?.rows[index];
  closeFrom(level + 1);
  l?.rows.forEach((r) => r.row.classList.remove("open"));
  if (!entry?.item.submenu || entry.item.disabled) return;
  entry.row.classList.add("open");
  const rr = entry.row.getBoundingClientRect();
  const sub = build(entry.item.submenu, level + 1);
  levels.push(sub);
  place(sub.el, rr.right - 4, rr.top - 5, rr);
  if (focusFirst) highlight(level + 1, nextEnabled(sub, -1, 1));
}

function activate(item: MenuItem, level: number, index: number) {
  if (item.disabled) return;
  if (item.submenu) return openSub(level, index, true);
  if (!item.run) return;
  closeContextMenu();
  void item.run();
}

function build(items: MenuItem[], level: number): Level {
  const menu = document.createElement("div");
  menu.className = "ctxmenu";
  const lv: Level = { el: menu, rows: [], index: -1 };
  for (const it of items) {
    if (it.sep) {
      const hr = document.createElement("div");
      hr.className = "sep";
      menu.append(hr);
      continue;
    }
    const row = document.createElement("div");
    row.className = "item" + (it.disabled ? " disabled" : "") + (it.submenu ? " has-sub" : "");
    const check = document.createElement("span");
    check.className = "check";
    if (it.checked) check.textContent = "✓";
    else if (it.icon) check.innerHTML = iconSvg(it.icon, 15, 1.8);
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = it.label ?? "";
    const hint = document.createElement("span");
    hint.className = "hint";
    hint.textContent = it.submenu ? "›" : it.hint ?? "";
    row.append(check, label, hint);
    const index = lv.rows.length;
    row.addEventListener("mouseenter", () => {
      highlight(level, index);
      openSub(level, index, false);
    });
    row.addEventListener("mousedown", (e) => e.preventDefault()); // giữ focus ở editor
    row.addEventListener("click", () => activate(it, level, index));
    lv.rows.push({ row, item: it });
    menu.append(row);
  }
  return lv;
}

function nextEnabled(l: Level, from: number, dir: 1 | -1): number {
  const n = l.rows.length;
  for (let k = 1; k <= n; k++) {
    const i = (((from + dir * k) % n) + n) % n;
    if (!l.rows[i].item.disabled) return i;
  }
  return -1;
}

export function showContextMenu(x: number, y: number, items: MenuItem[], opts: MenuOptions = {}) {
  closeContextMenu();
  options = opts;
  const root = build(items, 0);
  levels.push(root);
  place(root.el, x, y);
  if (opts.focusFirst) highlight(0, nextEnabled(root, -1, 1));
}

document.addEventListener(
  "mousedown",
  (e) => {
    const t = e.target as Element;
    if (levels.length && !levels.some((l) => l.el.contains(t)) && !t.closest?.("#menubar")) closeContextMenu();
  },
  true,
);

document.addEventListener(
  "keydown",
  (e) => {
    if (!levels.length) return;
    const level = levels.length - 1;
    const l = levels[level];
    const cur = l.rows[l.index];
    let handled = true;
    switch (e.key) {
      case "Escape":
        if (level > 0) {
          closeFrom(level);
          levels[level - 1].rows.forEach((r) => r.row.classList.remove("open"));
        } else closeContextMenu();
        break;
      case "ArrowDown":
        highlight(level, nextEnabled(l, l.index, 1));
        break;
      case "ArrowUp":
        highlight(level, nextEnabled(l, l.index < 0 ? 0 : l.index, -1));
        break;
      case "ArrowRight":
        if (cur?.item.submenu && !cur.item.disabled) openSub(level, l.index, true);
        else options.onSideKey?.(1);
        break;
      case "ArrowLeft":
        if (level > 0) {
          closeFrom(level);
          levels[level - 1].rows.forEach((r) => r.row.classList.remove("open"));
        } else options.onSideKey?.(-1);
        break;
      case "Enter":
      case " ":
        if (cur) activate(cur.item, level, l.index);
        break;
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  },
  true,
);

window.addEventListener("blur", closeContextMenu);
window.addEventListener("resize", closeContextMenu);
document.addEventListener(
  "wheel",
  (e) => {
    if (levels.length && !levels.some((l) => l.el.contains(e.target as Node))) closeContextMenu();
  },
  { passive: true },
);
