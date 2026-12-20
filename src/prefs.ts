// Hộp Cài đặt: Giao diện, Editor, Thanh công cụ.
import { IconName, iconSvg } from "./icons";

export interface PrefsToolbarEntry {
  id: string;
  title: string;
  icon: IconName;
}

export interface PrefsValues {
  theme: "auto" | "light" | "dark";
  accent: string | null;
  fontSize: number;
  editorFont: string | null;
  uiFontSize: number;
  wrap: boolean;
  whitespace: boolean;
  autocomplete: boolean;
  closeBrackets: boolean;
  sidebar: boolean;
  toolbar: boolean;
  toolbarHidden: string[];
}

export interface PrefsContext {
  values: PrefsValues;
  toolbarEntries: PrefsToolbarEntry[];
  /** Gọi sau mỗi thay đổi: áp dụng ngay và lưu. */
  changed(key: keyof PrefsValues): void;
  reset(): void;
}

export const DEFAULT_ACCENT = "#e0560a";

const ACCENTS: [string, string][] = [
  ["#e0560a", "Cam Rust"],
  ["#2563eb", "Xanh dương"],
  ["#0d9488", "Xanh ngọc"],
  ["#16a34a", "Xanh lá"],
  ["#7c3aed", "Tím"],
  ["#db2777", "Hồng"],
  ["#dc2626", "Đỏ"],
  ["#57534e", "Xám"],
];

const FONTS: [string, string][] = [
  ["", "Mặc định của hệ thống"],
  ['"JetBrains Mono", monospace', "JetBrains Mono"],
  ['"Cascadia Code", "Cascadia Mono", monospace', "Cascadia Code"],
  ['"Fira Code", monospace', "Fira Code"],
  ["Consolas, monospace", "Consolas"],
  ['"SF Mono", Menlo, monospace', "SF Mono"],
  ["Menlo, monospace", "Menlo"],
  ['"Source Code Pro", monospace', "Source Code Pro"],
  ['"Courier New", monospace', "Courier New"],
];

let root: HTMLElement | null = null;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = String(v);
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v as EventListener);
    else (e as unknown as Record<string, unknown>)[k] = v;
  }
  e.append(...kids);
  return e;
}

function row(label: string, control: Node, note?: string) {
  return h("div", { class: "pf-row" }, h("div", { class: "pf-label" }, label, ...(note ? [h("small", {}, note)] : [])), control);
}

function toggle(ctx: PrefsContext, key: "wrap" | "whitespace" | "autocomplete" | "closeBrackets" | "sidebar" | "toolbar") {
  const input = h("input", { type: "checkbox", checked: ctx.values[key] }) as HTMLInputElement;
  input.addEventListener("change", () => {
    ctx.values[key] = input.checked;
    ctx.changed(key);
  });
  return h("label", { class: "pf-switch" }, input, h("span"));
}

function segmented<T extends string>(options: [T, string][], value: T, onPick: (v: T) => void) {
  const wrap = h("div", { class: "pf-seg" });
  for (const [v, label] of options) {
    const b = h("button", { class: v === value ? "on" : "" }, label);
    b.addEventListener("click", () => {
      wrap.querySelectorAll("button").forEach((x) => x.classList.remove("on"));
      b.classList.add("on");
      onPick(v);
    });
    wrap.append(b);
  }
  return wrap;
}

function stepper(value: number, min: number, max: number, onChange: (v: number) => void) {
  const out = h("span", { class: "pf-num" }, String(value));
  const set = (v: number) => {
    v = Math.max(min, Math.min(max, v));
    out.textContent = String(v);
    onChange(v);
  };
  let cur = value;
  return h(
    "div",
    { class: "pf-stepper" },
    h("button", { onclick: () => set((cur = Math.max(min, cur - 1))) }, "−"),
    out,
    h("button", { onclick: () => set((cur = Math.min(max, cur + 1))) }, "+"),
  );
}

function appearancePage(ctx: PrefsContext) {
  const v = ctx.values;
  const swatches = h("div", { class: "pf-swatches" });
  const current = (v.accent ?? DEFAULT_ACCENT).toLowerCase();
  const custom = h("input", { type: "color", value: current, title: "Chọn màu khác" }) as HTMLInputElement;
  const pick = (color: string) => {
    v.accent = color.toLowerCase() === DEFAULT_ACCENT ? null : color;
    swatches.querySelectorAll<HTMLElement>(".sw").forEach((s) => s.classList.toggle("on", s.dataset.c === color.toLowerCase()));
    custom.value = color;
    ctx.changed("accent");
  };
  for (const [c, name] of ACCENTS) {
    const s = h("button", { class: "sw" + (c === current ? " on" : ""), title: name });
    s.dataset.c = c;
    s.style.background = c;
    s.addEventListener("click", () => pick(c));
    swatches.append(s);
  }
  custom.addEventListener("input", () => pick(custom.value));
  swatches.append(h("label", { class: "sw-custom", title: "Chọn màu khác" }, custom));

  const font = h("select") as HTMLSelectElement;
  for (const [val, label] of FONTS) font.append(h("option", { value: val, selected: (v.editorFont ?? "") === val }, label));
  if (v.editorFont && !FONTS.some(([f]) => f === v.editorFont)) font.append(h("option", { value: v.editorFont, selected: true }, v.editorFont));
  font.addEventListener("change", () => {
    v.editorFont = font.value || null;
    ctx.changed("editorFont");
  });

  return [
    row("Giao diện", segmented([["auto", "Theo hệ thống"], ["light", "Sáng"], ["dark", "Tối"]], v.theme, (t) => {
      v.theme = t;
      ctx.changed("theme");
    })),
    row("Màu nhấn", swatches, "Màu của nút, vùng chọn, tab đang mở"),
    row("Phông chữ editor", font, "Phông phải được cài trên máy"),
    row("Cỡ chữ editor", stepper(v.fontSize, 9, 32, (n) => {
      v.fontSize = n;
      ctx.changed("fontSize");
    })),
    row("Cỡ chữ giao diện", stepper(v.uiFontSize, 11, 16, (n) => {
      v.uiFontSize = n;
      ctx.changed("uiFontSize");
    }), "Menu, thanh bên, thanh trạng thái"),
    row("Thanh bên", toggle(ctx, "sidebar")),
  ];
}

function editorPage(ctx: PrefsContext) {
  return [
    row("Tự xuống dòng", toggle(ctx, "wrap"), "Dòng dài tự gập theo bề ngang cửa sổ"),
    row("Hiện ký tự ẩn", toggle(ctx, "whitespace"), "Dấu cách, tab, ký tự zero-width"),
    row("Tự gợi ý khi gõ", toggle(ctx, "autocomplete"), "Gợi ý từ có trong văn bản (Ctrl+Space để gọi tay)"),
    row("Tự đóng ngoặc, dấu nháy", toggle(ctx, "closeBrackets")),
  ];
}

function toolbarPage(ctx: PrefsContext) {
  const v = ctx.values;
  const list = h("div", { class: "pf-tblist" });
  for (const e of ctx.toolbarEntries) {
    const input = h("input", { type: "checkbox", checked: !v.toolbarHidden.includes(e.id) }) as HTMLInputElement;
    input.addEventListener("change", () => {
      v.toolbarHidden = input.checked ? v.toolbarHidden.filter((x) => x !== e.id) : [...v.toolbarHidden, e.id];
      ctx.changed("toolbarHidden");
    });
    const ic = h("span", { class: "pf-ic" });
    ic.innerHTML = iconSvg(e.icon, 16, 1.8);
    list.append(h("label", { class: "pf-tbitem" }, input, ic, e.title));
  }
  return [
    row("Hiện thanh công cụ", toggle(ctx, "toolbar"), "Chuột phải vào thanh công cụ cũng tắt được"),
    h("div", { class: "pf-sub" }, "Các nút hiện trên thanh công cụ"),
    list,
  ];
}

const PAGES: [string, string, (ctx: PrefsContext) => Node[]][] = [
  ["appearance", "Giao diện", appearancePage],
  ["editor", "Editor", editorPage],
  ["toolbar", "Thanh công cụ", toolbarPage],
];

export function closePrefs() {
  root?.remove();
  root = null;
}

export function isPrefsOpen() {
  return root !== null;
}

export function openPrefs(ctx: PrefsContext, page = "appearance") {
  closePrefs();
  const body = h("div", { class: "pf-body" });
  const nav = h("nav", { class: "pf-nav" });
  const show = (id: string) => {
    nav.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.p === id));
    const def = PAGES.find(([p]) => p === id) ?? PAGES[0];
    body.replaceChildren(h("h3", {}, def[1]), ...def[2](ctx));
  };
  for (const [id, label] of PAGES) {
    const b = h("button", {}, label);
    b.dataset.p = id;
    b.addEventListener("click", () => show(id));
    nav.append(b);
  }
  const resetBtn = h("button", { class: "pf-reset" }, "Khôi phục mặc định");
  resetBtn.addEventListener("click", () => {
    ctx.reset();
    const cur = nav.querySelector<HTMLElement>("button.on")?.dataset.p ?? "appearance";
    show(cur);
  });
  nav.append(h("span", { class: "grow" }), resetBtn);
  const close = h("button", { class: "pf-close", title: "Đóng (Esc)" });
  close.innerHTML = iconSvg("x", 16, 2);
  close.addEventListener("click", closePrefs);
  const box = h("div", { class: "pf-box", role: "dialog" },
    h("header", {}, h("b", {}, "Cài đặt"), close),
    h("div", { class: "pf-main" }, nav, body),
  );
  root = h("div", { id: "prefs" }, box);
  root.addEventListener("mousedown", (e) => {
    if (e.target === root) closePrefs();
  });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closePrefs();
    }
  });
  document.body.append(root);
  show(page);
  close.focus();
}
