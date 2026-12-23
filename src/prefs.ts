// Hộp Cài đặt: Giao diện, Editor, Thanh công cụ.
import { DEFAULT_DATE_FORMAT, formatDate } from "./datefmt";
import { IconName, iconSvg } from "./icons";
import { t } from "./i18n";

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
  autoReload: boolean;
  vim: boolean;
  minimap: boolean;
  sidebar: boolean;
  toolbar: boolean;
  menubar: boolean;
  toolbarHidden: string[];
  autoUpdate: boolean;
  dateFormat: string;
}

export interface PrefsContext {
  values: PrefsValues;
  toolbarEntries: PrefsToolbarEntry[];
  /** Gọi sau mỗi thay đổi: áp dụng ngay và lưu. */
  changed(key: keyof PrefsValues): void;
  reset(): void;
  lang: string;
  /** Dùng cho tên tháng, tên thứ */
  locale?: string;
  languages: [string, string][];
  setLang(lang: string): void;
}

export const DEFAULT_ACCENT = "#e0560a";

const ACCENTS: [string, string][] = [
  ["#e0560a", t("Cam Rust")],
  ["#2563eb", t("Xanh dương")],
  ["#0d9488", t("Xanh ngọc")],
  ["#16a34a", t("Xanh lá")],
  ["#7c3aed", t("Tím")],
  ["#db2777", t("Hồng")],
  ["#dc2626", t("Đỏ")],
  ["#57534e", t("Xám")],
];

const FONTS: [string, string][] = [
  ["", t("Mặc định của hệ thống")],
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

/** Gom các dòng cài đặt liền nhau vào một khối (macOS: một khối bo góc; Windows: mỗi dòng một thẻ). */
function groupRows(nodes: Node[]): Node[] {
  const out: Node[] = [];
  let group: HTMLElement | null = null;
  for (const n of nodes) {
    if (n instanceof HTMLElement && n.classList.contains("pf-row")) {
      if (!group) out.push((group = h("div", { class: "pf-group" })));
      group.append(n);
    } else {
      group = null;
      out.push(n);
    }
  }
  return out;
}

function row(label: string, control: Node, note?: string) {
  return h("div", { class: "pf-row" }, h("div", { class: "pf-label" }, label, ...(note ? [h("small", {}, note)] : [])), control);
}

function toggle(ctx: PrefsContext, key: "wrap" | "whitespace" | "autocomplete" | "closeBrackets" | "autoReload" | "vim" | "minimap" | "sidebar" | "toolbar" | "menubar" | "autoUpdate") {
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
  const custom = h("input", { type: "color", value: current, title: t("Chọn màu khác") }) as HTMLInputElement;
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
  swatches.append(h("label", { class: "sw-custom", title: t("Chọn màu khác") }, custom));

  const font = h("select") as HTMLSelectElement;
  for (const [val, label] of FONTS) font.append(h("option", { value: val, selected: (v.editorFont ?? "") === val }, label));
  if (v.editorFont && !FONTS.some(([f]) => f === v.editorFont)) font.append(h("option", { value: v.editorFont, selected: true }, v.editorFont));
  font.addEventListener("change", () => {
    v.editorFont = font.value || null;
    ctx.changed("editorFont");
  });

  return [
    row(t("Giao diện"), segmented([["auto", t("Theo hệ thống")], ["light", t("Sáng")], ["dark", t("Tối")]], v.theme, (t) => {
      v.theme = t;
      ctx.changed("theme");
    })),
    row(t("Màu nhấn"), swatches, t("Màu của nút, vùng chọn, tab đang mở")),
    row(t("Phông chữ editor"), font, t("Phông phải được cài trên máy")),
    row(t("Cỡ chữ editor"), stepper(v.fontSize, 9, 32, (n) => {
      v.fontSize = n;
      ctx.changed("fontSize");
    })),
    row(t("Cỡ chữ giao diện"), stepper(v.uiFontSize, 11, 16, (n) => {
      v.uiFontSize = n;
      ctx.changed("uiFontSize");
    }), t("Menu, thanh bên, thanh trạng thái")),
    row(t("Thanh bên"), toggle(ctx, "sidebar")),
    ...(document.body.classList.contains("mac") ? [] : [row(t("Thanh menu"), toggle(ctx, "menubar"), t("Khi ẩn, nhấn Alt để hiện tạm"))]),
  ];
}

function dateFormatRow(ctx: PrefsContext) {
  const v = ctx.values;
  const input = h("input", {
    type: "text", id: "pf-date-format", class: "pf-text", value: v.dateFormat, placeholder: DEFAULT_DATE_FORMAT, spellcheck: false, autocomplete: "off",
  }) as HTMLInputElement;
  const sample = h("small", { class: "pf-sample" });
  const show = () => (sample.textContent = formatDate(new Date(), v.dateFormat, ctx.locale));
  input.addEventListener("input", () => {
    // để trống thì dùng mẫu mặc định
    v.dateFormat = input.value.trim() ? input.value : DEFAULT_DATE_FORMAT;
    show();
    ctx.changed("dateFormat");
  });
  show();
  return row(
    t("Định dạng ngày giờ riêng"),
    h("div", { class: "pf-datefmt" }, input, sample),
    t("YYYY MM DD, HH24 hoặc HH12, MI, SS, AM, MON, DAY. Chữ giữ nguyên đặt trong ngoặc kép"),
  );
}

function editorPage(ctx: PrefsContext) {
  return [
    row(t("Tự xuống dòng"), toggle(ctx, "wrap"), t("Dòng dài tự gập theo bề ngang cửa sổ")),
    row(t("Hiện ký tự ẩn"), toggle(ctx, "whitespace"), t("Dấu cách, tab, ký tự zero-width")),
    row(t("Tự gợi ý khi gõ"), toggle(ctx, "autocomplete"), t("Gợi ý từ có trong văn bản (Ctrl+Space để gọi tay)")),
    row(t("Tự đóng ngoặc, dấu nháy"), toggle(ctx, "closeBrackets")),
    row("Minimap", toggle(ctx, "minimap"), t("Bản thu nhỏ của file ở mép phải, bấm để nhảy tới")),
    row(t("Phím Vim"), toggle(ctx, "vim"), t("Chế độ thường / chèn / chọn như Vim")),
    row(t("Tự tải lại khi file đổi trên đĩa"), toggle(ctx, "autoReload"), t("Con trỏ ở cuối file thì luôn bám theo cuối, tiện xem log (tail -f)")),
    dateFormatRow(ctx),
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
    row(t("Hiện thanh công cụ"), toggle(ctx, "toolbar"), t("Chuột phải vào thanh công cụ cũng tắt được")),
    h("div", { class: "pf-sub" }, t("Các nút hiện trên thanh công cụ")),
    list,
  ];
}

function generalPage(ctx: PrefsContext) {
  const sel = h("select") as HTMLSelectElement;
  for (const [code, name] of ctx.languages) sel.append(h("option", { value: code, selected: code === ctx.lang }, name));
  sel.addEventListener("change", () => ctx.setLang(sel.value));
  return [
    row(t("Ngôn ngữ giao diện"), sel, t("Áp dụng sau khi tải lại giao diện")),
    row(t("Tự kiểm tra bản mới"), toggle(ctx, "autoUpdate"), t("Lúc mở app, hỏi trước khi cài. Bản Store do Store tự cập nhật")),
  ];
}

const PAGES: [string, string, (ctx: PrefsContext) => Node[]][] = [
  ["general", t("Chung"), generalPage],
  ["appearance", t("Giao diện"), appearancePage],
  ["editor", "Editor", editorPage],
  ["toolbar", t("Thanh công cụ"), toolbarPage],
];

export function closePrefs() {
  root?.remove();
  root = null;
}

export function isPrefsOpen() {
  return root !== null;
}

export function openPrefs(ctx: PrefsContext, page = "general") {
  closePrefs();
  const body = h("div", { class: "pf-body" });
  const nav = h("nav", { class: "pf-nav" });
  const show = (id: string) => {
    nav.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.p === id));
    const def = PAGES.find(([p]) => p === id) ?? PAGES[0];
    body.replaceChildren(h("h3", {}, def[1]), ...groupRows(def[2](ctx)));
  };
  for (const [id, label] of PAGES) {
    const b = h("button", {}, label);
    b.dataset.p = id;
    b.addEventListener("click", () => show(id));
    nav.append(b);
  }
  const resetBtn = h("button", { class: "pf-reset" }, t("Khôi phục mặc định"));
  resetBtn.addEventListener("click", () => {
    ctx.reset();
    const cur = nav.querySelector<HTMLElement>("button.on")?.dataset.p ?? "general";
    show(cur);
  });
  nav.append(h("span", { class: "grow" }), resetBtn);
  const close = h("button", { class: "pf-close", title: t("Đóng (Esc)") });
  close.innerHTML = iconSvg("x", 16, 2);
  close.addEventListener("click", closePrefs);
  const box = h("div", { class: "pf-box", role: "dialog" },
    h("header", {}, h("b", {}, t("Cài đặt")), close),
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
