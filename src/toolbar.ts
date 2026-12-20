// Thanh công cụ: nút một chạm cho lệnh hay dùng, nút ▾ mở các nhóm trong menu chuột phải.
import { closeContextMenu, MenuItem, showContextMenu } from "./contextmenu";
import { icon, IconName } from "./icons";

export type ToolbarItem =
  | "sep"
  | {
      icon: IconName;
      title: string;
      hint?: string;
      run?: () => unknown;
      /** nút thả xuống */
      menu?: () => MenuItem[];
      /** nút bật/tắt: trả về trạng thái hiện tại */
      active?: () => boolean;
    };

let el: HTMLElement;
let items: ToolbarItem[] = [];
const toggles: { btn: HTMLElement; active: () => boolean }[] = [];
let openBtn: HTMLElement | null = null;

export function initToolbar(container: HTMLElement, list: ToolbarItem[], contextMenu: () => MenuItem[]) {
  el = container;
  items = list;
  toggles.length = 0;
  el.replaceChildren(
    ...items.map((it) => {
      if (it === "sep") {
        const s = document.createElement("span");
        s.className = "tb-sep";
        return s;
      }
      const b = document.createElement("button");
      b.className = "tb-btn" + (it.menu ? " has-menu" : "");
      b.title = it.hint ? `${it.title} (${it.hint})` : it.title;
      b.setAttribute("aria-label", it.title);
      b.append(icon(it.icon, 16, 1.8));
      if (it.menu) b.append(icon("chevronDown", 10, 2.5));
      b.addEventListener("mousedown", (e) => {
        e.preventDefault(); // giữ focus và vùng chọn trong editor
        if (!it.menu) return;
        if (openBtn === b) return closeContextMenu();
        const r = b.getBoundingClientRect();
        closeContextMenu();
        openBtn = b;
        b.classList.add("on");
        showContextMenu(r.left, r.bottom + 2, it.menu(), {
          onClose: () => {
            b.classList.remove("on");
            if (openBtn === b) openBtn = null;
          },
        });
      });
      if (!it.menu) b.addEventListener("click", () => void it.run?.());
      if (it.active) toggles.push({ btn: b, active: it.active });
      return b;
    }),
  );
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    showContextMenu(e.clientX, e.clientY, contextMenu());
  });
  refreshToolbar();
}

/** Cập nhật trạng thái các nút bật/tắt (tự xuống dòng, ký tự ẩn…). */
export function refreshToolbar() {
  for (const t of toggles) t.btn.classList.toggle("active", t.active());
}
