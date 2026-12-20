// Menu chuột phải có menu con (giống menu Edit của Notepad++)

export interface MenuItem {
  label?: string;
  hint?: string;
  run?: () => unknown;
  submenu?: MenuItem[];
  checked?: boolean;
  disabled?: boolean;
  sep?: boolean;
}

let openMenus: HTMLElement[] = [];

export function closeContextMenu() {
  openMenus.forEach((m) => m.remove());
  openMenus = [];
}

function closeFrom(level: number) {
  openMenus.slice(level).forEach((m) => m.remove());
  openMenus = openMenus.slice(0, level);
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

function build(items: MenuItem[], level: number): HTMLElement {
  const menu = document.createElement("div");
  menu.className = "ctxmenu";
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
    check.textContent = it.checked ? "✓" : "";
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = it.label ?? "";
    const hint = document.createElement("span");
    hint.className = "hint";
    hint.textContent = it.submenu ? "›" : it.hint ?? "";
    row.append(check, label, hint);
    row.addEventListener("mouseenter", () => {
      menu.querySelectorAll(".item.open").forEach((e) => e.classList.remove("open"));
      closeFrom(level + 1);
      if (it.submenu && !it.disabled) {
        row.classList.add("open");
        const sub = build(it.submenu, level + 1);
        const rr = row.getBoundingClientRect();
        openMenus.push(sub);
        place(sub, rr.right - 4, rr.top - 5, rr);
      }
    });
    row.addEventListener("mousedown", (e) => e.preventDefault()); // giữ focus ở editor
    row.addEventListener("click", () => {
      if (it.disabled || it.submenu || !it.run) return;
      closeContextMenu();
      void it.run();
    });
    menu.append(row);
  }
  return menu;
}

export function showContextMenu(x: number, y: number, items: MenuItem[]) {
  closeContextMenu();
  const menu = build(items, 0);
  openMenus.push(menu);
  place(menu, x, y);
}

document.addEventListener(
  "mousedown",
  (e) => {
    if (openMenus.length && !openMenus.some((m) => m.contains(e.target as Node))) closeContextMenu();
  },
  true,
);
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "Escape" && openMenus.length) {
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu();
    }
  },
  true,
);
window.addEventListener("blur", closeContextMenu);
window.addEventListener("resize", closeContextMenu);
document.addEventListener("wheel", (e) => {
  if (openMenus.length && !openMenus.some((m) => m.contains(e.target as Node))) closeContextMenu();
}, { passive: true });
