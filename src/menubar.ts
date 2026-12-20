// Thanh menu trên cùng cho Windows / Linux (macOS dùng thanh menu hệ thống).
// Bấm để mở; khi đang mở, rê chuột sang mục khác để chuyển; Alt hoặc F10 để mở bằng bàn phím.
import { closeContextMenu, isContextMenuOpen, MenuItem, showContextMenu } from "./contextmenu";

export interface TopMenu {
  label: string;
  items: () => MenuItem[];
}

let bar: HTMLElement;
let menus: () => TopMenu[];
let openIndex = -1;

function buttons() {
  return [...bar.querySelectorAll<HTMLButtonElement>("button")];
}

function setOpen(i: number) {
  openIndex = i;
  // khi thanh menu đang ẩn (Cài đặt), hiện tạm trong lúc có menu mở
  document.body.classList.toggle("menubar-peek", i >= 0);
  buttons().forEach((b, j) => b.classList.toggle("on", j === i));
}

function open(i: number, focusFirst = false) {
  const list = menus();
  const n = list.length;
  i = ((i % n) + n) % n;
  // đóng menu cũ trước khi đánh dấu mục mới, vì onClose của menu cũ sẽ xoá trạng thái mở
  closeContextMenu();
  setOpen(i);
  const r = buttons()[i].getBoundingClientRect();
  showContextMenu(r.left, r.bottom + 2, list[i].items(), {
    focusFirst,
    onClose: () => {
      if (openIndex === i) setOpen(-1);
    },
    onSideKey: (dir) => open(i + dir, true),
  });
}

export function initMenubar(el: HTMLElement, getMenus: () => TopMenu[]) {
  bar = el;
  menus = getMenus;
  bar.replaceChildren(
    ...getMenus().map((m, i) => {
      const b = document.createElement("button");
      b.textContent = m.label;
      b.addEventListener("mousedown", (e) => {
        e.preventDefault(); // không lấy focus khỏi editor
        if (openIndex === i) closeContextMenu();
        else open(i);
      });
      b.addEventListener("mouseenter", () => {
        if (openIndex >= 0 && openIndex !== i) open(i);
      });
      return b;
    }),
  );

  // Alt nhấn rồi thả (không kèm phím khác) hoặc F10: mở menu đầu tiên, giống Windows
  let altAlone = false;
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Alt") altAlone = !e.repeat;
      else altAlone = false;
      if (e.key === "F10" && !e.shiftKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (isContextMenuOpen()) closeContextMenu();
        else open(0, true);
      }
    },
    true,
  );
  window.addEventListener(
    "keyup",
    (e) => {
      if (e.key !== "Alt" || !altAlone) return;
      altAlone = false;
      e.preventDefault();
      if (openIndex >= 0) closeContextMenu();
      else if (!isContextMenuOpen()) open(0, true);
    },
    true,
  );
  window.addEventListener("mousedown", () => (altAlone = false), true);
}
