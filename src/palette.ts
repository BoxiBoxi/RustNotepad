import { t } from "./i18n";
// Bảng lệnh / chọn nhanh dùng chung (⌘⇧P, ⌘P, chọn bảng mã, chọn ngôn ngữ…)

export interface PaletteItem {
  label: string;
  /** Nhóm hiển thị trước nhãn, ví dụ "Tiếng Việt:" */
  category?: string;
  hint?: string;
  run: () => void | Promise<void>;
}

/** Bỏ dấu + chữ thường để gõ "tieng viet" vẫn khớp "Tiếng Việt". */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
}

function score(query: string, text: string): number {
  if (!query) return 1;
  const idx = text.indexOf(query);
  if (idx >= 0) return 1000 - idx - text.length / 100;
  // khớp từng từ của truy vấn ở bất kỳ đâu
  const words = query.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((w) => text.includes(w))) return 500 - text.length / 100;
  // khớp theo thứ tự ký tự
  let i = 0;
  for (const c of text) if (c === query[i]) i++;
  return i === query.length ? 100 - text.length / 100 : -1;
}

const root = document.getElementById("palette")!;
const input = document.getElementById("palette-input") as HTMLInputElement;
const list = document.getElementById("palette-list")!;

let items: PaletteItem[] = [];
let shown: PaletteItem[] = [];
let selected = 0;
let onClose: () => void = () => {};

function render() {
  const q = fold(input.value.trim());
  shown = items
    .map((it) => ({ it, s: score(q, fold(`${it.category ?? ""} ${it.label}`)) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => (q ? b.s - a.s : 0))
    .slice(0, 200)
    .map((x) => x.it);
  selected = Math.min(selected, Math.max(0, shown.length - 1));
  list.replaceChildren(
    ...shown.map((it, i) => {
      const row = document.createElement("div");
      row.className = "item" + (i === selected ? " on" : "");
      if (it.category) {
        const c = document.createElement("span");
        c.className = "cat";
        c.textContent = it.category;
        row.append(c);
      }
      const l = document.createElement("span");
      l.className = "label";
      l.textContent = it.label;
      row.append(l);
      if (it.hint) {
        const k = document.createElement("kbd");
        k.textContent = it.hint;
        row.append(k);
      }
      row.onmousemove = () => {
        if (selected !== i) {
          selected = i;
          highlight();
        }
      };
      row.onclick = () => choose(i);
      return row;
    }),
  );
  if (!shown.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = t("Không có kết quả");
    list.append(empty);
  }
}

function highlight() {
  list.querySelectorAll(".item").forEach((el, i) => el.classList.toggle("on", i === selected));
  list.querySelector(".item.on")?.scrollIntoView({ block: "nearest" });
}

function choose(i: number) {
  const it = shown[i];
  close();
  if (it) void it.run();
}

export function close() {
  if (root.hidden) return;
  root.hidden = true;
  onClose();
}

export function isOpen() {
  return !root.hidden;
}

export function openPalette(entries: PaletteItem[], placeholder: string, afterClose: () => void, initial = "") {
  items = entries;
  onClose = afterClose;
  selected = 0;
  input.placeholder = placeholder;
  input.value = initial;
  root.hidden = false;
  render();
  input.focus();
  input.select();
}

input.addEventListener("input", () => {
  selected = 0;
  render();
});
input.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") {
    selected = (selected + 1) % Math.max(1, shown.length);
    highlight();
  } else if (e.key === "ArrowUp") {
    selected = (selected - 1 + shown.length) % Math.max(1, shown.length);
    highlight();
  } else if (e.key === "Enter") {
    if (!e.isComposing) choose(selected);
  } else if (e.key === "Escape") {
    close();
  } else return;
  e.preventDefault();
});
root.addEventListener("mousedown", (e) => {
  if (e.target === root) close();
});
