// So sánh hai văn bản cạnh nhau (dựa trên @codemirror/merge), phủ lên vùng soạn thảo.
// Bên trái là A (thường là bản cũ / file khác), bên phải là B (file đang mở).
import { MergeView, goToNextChunk, goToPreviousChunk } from "@codemirror/merge";
import type { Extension } from "@codemirror/state";
import { compareExtensions } from "./editor";
import { t } from "./i18n";
import { icon } from "./icons";

export interface CompareSide {
  name: string;
  text: string;
  language: Extension;
}

let host: HTMLElement | null = null;
let merge: MergeView | null = null;
let onClosed: (() => void) | null = null;
let state: { a: CompareSide; b: CompareSide; collapse: boolean; wrap: boolean } | null = null;

export function isCompareOpen() {
  return !!host;
}

export function closeCompare() {
  if (!host) return;
  merge?.destroy();
  host.remove();
  host = merge = state = null;
  document.removeEventListener("keydown", onKey, true);
  const cb = onClosed;
  onClosed = null;
  cb?.();
}

function onKey(e: KeyboardEvent) {
  if (!host) return;
  if (e.key === "Escape" && !document.querySelector(".ctxmenu, #palette:not([hidden])")) {
    e.preventDefault();
    closeCompare();
  } else if (e.key === "F7" || (e.altKey && e.key === "ArrowDown")) {
    e.preventDefault();
    jump(1);
  } else if ((e.shiftKey && e.key === "F7") || (e.altKey && e.key === "ArrowUp")) {
    e.preventDefault();
    jump(-1);
  }
}

function jump(dir: 1 | -1) {
  if (!merge) return;
  const v = merge.b;
  (dir > 0 ? goToNextChunk : goToPreviousChunk)({ state: v.state, dispatch: (tr) => v.dispatch(tr) });
  v.focus();
}

function lines(doc: { lineAt(pos: number): { number: number } }, from: number, to: number) {
  if (to <= from) return 0;
  return doc.lineAt(Math.max(from, to - 1)).number - doc.lineAt(from).number + 1;
}

function build() {
  if (!host || !state) return;
  merge?.destroy();
  const body = host.querySelector<HTMLElement>(".cmp-body")!;
  body.replaceChildren();
  const { a, b, collapse, wrap } = state;
  merge = new MergeView({
    a: { doc: a.text, extensions: compareExtensions(a.language, wrap) },
    b: { doc: b.text, extensions: compareExtensions(b.language, wrap) },
    parent: body,
    highlightChanges: true,
    gutter: true,
    ...(collapse ? { collapseUnchanged: { margin: 3, minSize: 6 } } : {}),
  });

  // thống kê: số đoạn khác nhau, số dòng thêm / bớt
  let added = 0;
  let removed = 0;
  for (const c of merge.chunks) {
    removed += lines(merge.a.state.doc, c.fromA, c.toA);
    added += lines(merge.b.state.doc, c.fromB, c.toB);
  }
  const stats = host.querySelector<HTMLElement>(".cmp-stats")!;
  if (!merge.chunks.length) {
    stats.textContent = t("Hai bản giống hệt nhau");
    stats.className = "cmp-stats same";
  } else {
    stats.className = "cmp-stats";
    stats.replaceChildren(
      document.createTextNode(t("{0} chỗ khác", merge.chunks.length) + " · "),
      Object.assign(document.createElement("span"), { className: "add", textContent: `+${added}` }),
      document.createTextNode(" "),
      Object.assign(document.createElement("span"), { className: "del", textContent: `−${removed}` }),
    );
  }
  host.querySelector(".cmp-collapse")!.classList.toggle("on", collapse);
  host.querySelector(".cmp-wrap")!.classList.toggle("on", wrap);
  host.querySelector(".cmp-name-a")!.textContent = a.name;
  host.querySelector(".cmp-name-b")!.textContent = b.name;
}

function btn(cls: string, label: string | Node, title: string, run: () => void) {
  const b = document.createElement("button");
  b.className = "cmp-btn " + cls;
  b.title = title;
  b.append(label);
  b.addEventListener("click", run);
  return b;
}

/** Mở khung so sánh trong `parent` (vùng soạn thảo). */
export function openCompare(parent: HTMLElement, a: CompareSide, b: CompareSide, closed?: () => void) {
  closeCompare();
  onClosed = closed ?? null;
  state = { a, b, collapse: false, wrap: false };
  host = document.createElement("div");
  host.id = "compare";
  const head = document.createElement("div");
  head.className = "cmp-head";
  const names = document.createElement("div");
  names.className = "cmp-names";
  names.append(
    Object.assign(document.createElement("span"), { className: "cmp-name cmp-name-a" }),
    Object.assign(document.createElement("span"), { className: "cmp-arrow", textContent: "⟷" }),
    Object.assign(document.createElement("span"), { className: "cmp-name cmp-name-b" }),
  );
  head.append(
    names,
    Object.assign(document.createElement("span"), { className: "cmp-stats" }),
    btn("", "↑", t("Chỗ khác trước (Shift+F7)"), () => jump(-1)),
    btn("", "↓", t("Chỗ khác tiếp theo (F7)"), () => jump(1)),
    btn("cmp-collapse", t("Ẩn đoạn giống nhau"), t("Chỉ hiện các đoạn khác nhau"), () => {
      if (state) state.collapse = !state.collapse;
      build();
    }),
    btn("cmp-wrap", t("Tự xuống dòng"), t("Tự xuống dòng"), () => {
      if (state) state.wrap = !state.wrap;
      build();
    }),
    btn("", t("Đổi bên"), t("Đổi hai bên cho nhau"), () => {
      if (state) state = { ...state, a: state.b, b: state.a };
      build();
    }),
    btn("cmp-close", icon("x", 14), t("Đóng so sánh (Esc)"), closeCompare),
  );
  const body = document.createElement("div");
  body.className = "cmp-body";
  host.append(head, body);
  parent.append(host);
  document.addEventListener("keydown", onKey, true);
  build();
  requestAnimationFrame(() => jump(1));
}
