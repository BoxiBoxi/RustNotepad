// Xem trước Markdown / HTML ở nửa phải vùng soạn thảo.
// - Markdown: dựng bằng marked, lọc qua DOMPurify (file lạ không chạy được script trong app), cuộn theo editor.
// - HTML: hiện trong iframe sandbox; mặc định không chạy JavaScript, bật tay bằng nút trên đầu khung.
import { marked } from "marked";
import DOMPurify from "dompurify";
import type { EditorView } from "@codemirror/view";
import { t } from "./i18n";
import { icon } from "./icons";
import { openUrl } from "./platform";

export type PreviewKind = "markdown" | "html";

interface PreviewContext {
  view: EditorView;
  /** Đường dẫn và ngôn ngữ của tab đang mở */
  current(): { path: string | null; language: string | null; name: string } | null;
  onToggle(): void;
}

let ctx: PreviewContext;
let pane: HTMLElement;
let head: HTMLElement;
let title: HTMLElement;
let scriptsBtn: HTMLButtonElement;
let mdBox: HTMLElement;
let frame: HTMLIFrameElement;
let enabled = false;
let allowScripts = false;
let timer = 0;
let lastHtml = "";

export function previewKind(path: string | null, language: string | null): PreviewKind | null {
  const ext = (path ?? "").toLowerCase().split(".").pop() ?? "";
  if (language === "Markdown" || ["md", "markdown", "mdown", "mkd"].includes(ext)) return "markdown";
  if (language === "HTML" || ["html", "htm", "xhtml"].includes(ext)) return "html";
  return null;
}

export function isPreviewOn() {
  return enabled;
}

export function initPreview(c: PreviewContext) {
  ctx = c;
  pane = document.getElementById("preview")!;
  head = document.createElement("div");
  head.className = "pv-head";
  title = document.createElement("span");
  title.className = "pv-title";
  scriptsBtn = document.createElement("button");
  scriptsBtn.className = "pv-btn";
  scriptsBtn.addEventListener("click", () => {
    allowScripts = !allowScripts;
    lastHtml = "";
    render();
  });
  const close = document.createElement("button");
  close.className = "pv-btn pv-close";
  close.title = t("Đóng xem trước");
  close.append(icon("x", 14));
  close.addEventListener("click", () => togglePreview(false));
  head.append(title, scriptsBtn, close);

  mdBox = document.createElement("div");
  mdBox.className = "pv-md";
  mdBox.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      mdBox.querySelector(`[id="${CSS.escape(decodeURIComponent(href.slice(1)))}"]`)?.scrollIntoView();
    } else if (/^(https?:|mailto:)/i.test(href)) {
      void openUrl(href);
    }
  });

  frame = document.createElement("iframe");
  frame.className = "pv-frame";
  frame.title = t("Xem trước");

  pane.append(head, mdBox, frame);

  // cuộn khung Markdown theo tỉ lệ cuộn của editor
  ctx.view.scrollDOM.addEventListener("scroll", syncScroll, { passive: true });
}

function syncScroll() {
  if (!enabled || mdBox.hidden) return;
  const s = ctx.view.scrollDOM;
  const max = s.scrollHeight - s.clientHeight;
  const ratio = max > 0 ? s.scrollTop / max : 0;
  mdBox.scrollTop = ratio * (mdBox.scrollHeight - mdBox.clientHeight);
}

/** Bật/tắt xem trước. Trả về false nếu file đang mở không xem trước được. */
export function togglePreview(force?: boolean): boolean {
  const next = force ?? !enabled;
  if (next) {
    const cur = ctx.current();
    if (!cur || !previewKind(cur.path, cur.language)) return false;
  }
  enabled = next;
  lastHtml = "";
  render();
  ctx.onToggle();
  return true;
}

/** Gọi khi văn bản đổi (có trễ một chút để gõ không bị giật). */
export function schedulePreview() {
  if (!enabled) return;
  clearTimeout(timer);
  timer = window.setTimeout(render, 150);
}

/** Gọi khi chuyển tab hoặc đổi ngôn ngữ: tab không xem trước được thì ẩn khung, quay lại thì hiện. */
export function refreshPreview() {
  if (!enabled) return;
  lastHtml = "";
  render();
}

function render() {
  const cur = ctx.current();
  const kind = enabled && cur ? previewKind(cur.path, cur.language) : null;
  document.body.classList.toggle("previewing", !!kind);
  pane.hidden = !kind;
  if (!kind) return;
  const text = ctx.view.state.doc.toString();

  if (kind === "markdown") {
    title.textContent = t("Xem trước · {0}", "Markdown");
    scriptsBtn.hidden = true;
    frame.hidden = true;
    mdBox.hidden = false;
    const html = DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: false, async: false }) as string);
    if (html === lastHtml) return;
    lastHtml = html;
    const top = mdBox.scrollTop;
    mdBox.innerHTML = html;
    addHeadingIds(mdBox);
    mdBox.scrollTop = top;
  } else {
    title.textContent = t("Xem trước · {0}", "HTML");
    scriptsBtn.hidden = false;
    scriptsBtn.classList.toggle("on", allowScripts);
    scriptsBtn.textContent = allowScripts ? t("JavaScript: bật") : t("JavaScript: tắt");
    scriptsBtn.title = t("Cho trang chạy JavaScript (vẫn tách biệt khỏi app)");
    mdBox.hidden = true;
    frame.hidden = false;
    const key = (allowScripts ? "1" : "0") + text;
    if (key === lastHtml) return;
    lastHtml = key;
    // sandbox không có allow-same-origin: trang không đọc được gì của app
    frame.setAttribute("sandbox", allowScripts ? "allow-scripts allow-forms allow-modals" : "");
    frame.srcdoc = text;
  }
}

function addHeadingIds(root: HTMLElement) {
  const used = new Set<string>();
  root.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((h) => {
    let id = (h.textContent ?? "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/\s+/g, "-");
    let n = 1;
    const base = id;
    while (used.has(id)) id = `${base}-${n++}`;
    used.add(id);
    h.id = id;
  });
}
