// Xem trước Markdown / HTML ở nửa phải vùng soạn thảo.
// - Markdown: dựng bằng marked, lọc qua DOMPurify (file lạ không chạy được script trong app), cuộn theo editor.
// - HTML: hiện trong iframe sandbox; mặc định không chạy JavaScript, bật tay bằng nút trên đầu khung.
import { marked } from "marked";
import DOMPurify from "dompurify";
import type { EditorView } from "@codemirror/view";
import { t } from "./i18n";
import { icon } from "./icons";
import { dirname, openUrl } from "./platform";
import { api } from "./api";

// ---- ảnh / CSS cục bộ: đọc qua lõi Rust thành data URL (WebView không tự đọc được file trên đĩa)
const dataCache = new Map<string, Promise<string | null>>();
const isRemote = (src: string) => /^(https?:|data:|blob:|mailto:|#)/i.test(src);

/** Đường dẫn tuyệt đối của `src` so với thư mục chứa file đang mở. */
function resolveLocal(baseFile: string | null, src: string): string | null {
  let p = src.trim();
  if (!p || isRemote(p)) return null;
  if (/^file:\/\//i.test(p)) p = p.replace(/^file:\/\/\/?/i, /^file:\/\/\/[a-z]:/i.test(p) ? "" : "/");
  p = p.split(/[?#]/)[0];
  try {
    p = decodeURI(p);
  } catch {
    /* giữ nguyên */
  }
  if (/^([a-z]:[\\/]|\/|\\\\)/i.test(p)) return p; // đã là đường dẫn tuyệt đối
  if (!baseFile) return null;
  const sep = baseFile.includes("\\") ? "\\" : "/";
  const parts = dirname(baseFile).split(/[\\/]/);
  for (const seg of p.split(/[\\/]/)) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.length > 1 && parts.pop();
    else parts.push(seg);
  }
  return parts.join(sep);
}

function loadData(path: string) {
  let pr = dataCache.get(path);
  if (!pr) {
    pr = api.readDataUrl(path).catch(() => null);
    dataCache.set(path, pr);
    // giữ bộ nhớ đệm nhỏ: ảnh có thể được sửa trên đĩa
    if (dataCache.size > 200) dataCache.delete(dataCache.keys().next().value!);
  }
  return pr;
}

// Ảnh cục bộ trong Markdown: bỏ src tạm (tránh WebView gọi đường dẫn sai), nạp sau bằng data URL
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "IMG") {
    const src = node.getAttribute("src") ?? "";
    if (src && !isRemote(src)) {
      node.setAttribute("data-local", src);
      node.removeAttribute("src");
    }
  }
});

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
    const base = cur!.path;
    mdBox.querySelectorAll<HTMLImageElement>("img[data-local]").forEach((img) => {
      const path = resolveLocal(base, img.dataset.local!);
      if (!path) {
        img.classList.add("pv-missing");
        img.title = t("Lưu file trước để hiện ảnh theo đường dẫn tương đối");
        return;
      }
      void loadData(path).then((url) => {
        if (url) img.src = url;
        else {
          img.classList.add("pv-missing");
          img.title = t("Không tìm thấy ảnh: {0}", path);
        }
      });
    });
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
    const token = ++htmlToken;
    void inlineLocal(text, cur!.path, allowScripts).then((html) => {
      if (token !== htmlToken) return;
      frame.setAttribute("sandbox", allowScripts ? "allow-scripts allow-forms allow-modals" : "");
      frame.srcdoc = html;
    });
  }
}

let htmlToken = 0;

/** Thay ảnh, CSS (và script nếu được bật) cục bộ trong trang HTML bằng data URL. */
async function inlineLocal(text: string, base: string | null, scripts: boolean): Promise<string> {
  const doc = new DOMParser().parseFromString(text, "text/html");
  const jobs: Promise<void>[] = [];
  const swap = (el: Element, attr: string) => {
    const path = resolveLocal(base, el.getAttribute(attr) ?? "");
    if (!path) return;
    jobs.push(loadData(path).then((url) => void (url && el.setAttribute(attr, url))));
  };
  doc.querySelectorAll("img[src], source[src], video[poster], input[type=image][src]").forEach((el) => swap(el, el.hasAttribute("poster") ? "poster" : "src"));
  doc.querySelectorAll("link[href]").forEach((el) => {
    const rel = (el.getAttribute("rel") ?? "").toLowerCase();
    if (rel.includes("stylesheet") || rel.includes("icon")) swap(el, "href");
  });
  if (scripts) doc.querySelectorAll("script[src]").forEach((el) => swap(el, "src"));
  if (!jobs.length) return text;
  await Promise.all(jobs);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(text)?.[0] ?? "";
  return doctype + doc.documentElement.outerHTML;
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
