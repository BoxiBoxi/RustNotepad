// Tìm / Thay / Tìm trong thư mục / Đánh dấu, cùng bảng kết quả (giống hộp thoại Find của Notepad++).
import { ChangeSet, EditorSelection, EditorState, TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { SearchQuery } from "@codemirror/search";
import { api, SearchOptions } from "./api";
import { addMarks, bookmarkLines, clearMarks, markedRanges, setHighlightQuery, toggleBookmarks } from "./decorations";
import { clipboardWrite, confirmDialog, dirname, pickFolder } from "./platform";
import { fileBadge } from "./badge";
import { icon } from "./icons";
import { t, translateError } from "./i18n";

export type FindMode = "find" | "replace" | "files" | "mark";
type SearchMode = "normal" | "extended" | "regex";

export interface FindTab {
  id: number;
  name: string;
  path: string | null;
  state: EditorState;
}

export interface FindSettings {
  caseSensitive: boolean;
  wholeWord: boolean;
  wrap: boolean;
  mode: SearchMode;
  dotAll: boolean;
  transparent: boolean;
  include: string;
  exclude: string;
  history: string[];
  replaceHistory: string[];
}

export const defaultFindSettings = (): FindSettings => ({
  caseSensitive: false,
  wholeWord: false,
  wrap: true,
  mode: "normal",
  dotAll: false,
  transparent: true,
  include: "",
  exclude: "node_modules, target, dist, build",
  history: [],
  replaceHistory: [],
});

export interface FindContext {
  view: EditorView;
  tabs(): FindTab[];
  active(): FindTab | null;
  activate(tab: FindTab): void;
  updateTab(tab: FindTab, spec: TransactionSpec): void;
  openPath(path: string): Promise<FindTab | null>;
  folder(): string | null;
  toast(msg: string, kind?: "info" | "warn" | "error"): void;
  reloadFromDisk(paths: string[]): Promise<void>;
  settings: FindSettings;
  saveSettings(): void;
}

interface Match {
  from: number;
  to: number;
  match?: RegExpExecArray;
}
interface Range {
  from: number;
  to: number;
}

const MAX_RESULTS = 20_000;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const panel = $("find");
const q = $<HTMLInputElement>("find-q");
const r = $<HTMLInputElement>("find-r");
const dirInput = $<HTMLInputElement>("find-dir");
const include = $<HTMLInputElement>("find-include");
const exclude = $<HTMLInputElement>("find-exclude");
const status = $("find-status");
const chk = {
  case: $<HTMLInputElement>("o-case"),
  word: $<HTMLInputElement>("o-word"),
  wrap: $<HTMLInputElement>("o-wrap"),
  back: $<HTMLInputElement>("o-back"),
  sel: $<HTMLInputElement>("o-sel"),
  dot: $<HTMLInputElement>("o-dot"),
  transp: $<HTMLInputElement>("o-transp"),
  bookmark: $<HTMLInputElement>("o-bookmark"),
  purge: $<HTMLInputElement>("o-purge"),
};

let ctx: FindContext;
let mode: FindMode = "find";
let scope: Range | null = null;
let incAnchor = 0;

// ---------------------------------------------------------------- truy vấn

/** Chế độ "Mở rộng": \n \r \t \0 \\ \xHH \uHHHH */
export function unescapeExtended(s: string): string {
  return s.replace(/\\(n|r|t|0|\\|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4})/g, (_, c: string) => {
    if (c === "n") return "\n";
    if (c === "r") return "\r";
    if (c === "t") return "\t";
    if (c === "0") return "\0";
    if (c === "\\") return "\\";
    return String.fromCharCode(parseInt(c.slice(1), 16));
  });
}

/** ". khớp cả xuống dòng": thay dấu chấm ngoài [...] bằng [\s\S]. */
function dotAllify(src: string): string {
  let out = "";
  let inClass = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") {
      out += c + (src[i + 1] ?? "");
      i++;
    } else if (c === "[") {
      inClass = true;
      out += c;
    } else if (c === "]") {
      inClass = false;
      out += c;
    } else out += c === "." && !inClass ? "[\\s\\S]" : c;
  }
  return out;
}

function searchMode(): SearchMode {
  return (document.querySelector<HTMLInputElement>('input[name="find-mode"]:checked')?.value as SearchMode) ?? "normal";
}

function makeQuery(): SearchQuery | null {
  const raw = q.value;
  if (!raw) return null;
  const m = searchMode();
  let search = m === "extended" ? unescapeExtended(raw) : raw;
  if (m === "regex" && chk.dot.checked) search = dotAllify(search);
  const query = new SearchQuery({
    search,
    caseSensitive: chk.case.checked,
    wholeWord: chk.word.checked,
    regexp: m === "regex",
    literal: true,
    replace: m === "extended" ? unescapeExtended(r.value) : r.value,
  });
  if (!query.valid) {
    setStatus(m === "regex" ? t("Regex không hợp lệ") : "", "error");
    return null;
  }
  return query;
}

function* matches(query: SearchQuery, st: EditorState, from: number, to: number): Generator<Match> {
  const cursor = query.getCursor(st, from, to);
  for (let it = cursor.next(); !it.done; it = cursor.next()) {
    const m = it.value as Match;
    if (m.from !== m.to) yield m;
  }
}

function scopeOf(st: EditorState): Range {
  return chk.sel.checked && scope ? scope : { from: 0, to: st.doc.length };
}

function nextMatch(query: SearchQuery, st: EditorState, pos: number, sc: Range): Match | null {
  for (const m of matches(query, st, Math.max(pos, sc.from), sc.to)) return m;
  return null;
}

function prevMatch(query: SearchQuery, st: EditorState, pos: number, sc: Range): Match | null {
  let last: Match | null = null;
  for (const m of matches(query, st, sc.from, Math.min(pos, sc.to))) {
    if (m.to > pos) break;
    last = m;
  }
  return last;
}

function countMatches(query: SearchQuery, st: EditorState, sc: Range, before?: number): number {
  let n = 0;
  for (const m of matches(query, st, sc.from, sc.to)) {
    if (before !== undefined && m.from >= before) break;
    if (++n >= 100_000) break;
  }
  return n;
}

/** Chuỗi thay thế; với regex hỗ trợ $&, $1…$99, $$ */
function replacementFor(query: SearchQuery, m: Match): string {
  if (!query.regexp || !m.match) return query.replace;
  const groups = m.match;
  return query.replace.replace(/\$([$&]|\d{1,2})/g, (all, g: string) => {
    if (g === "$") return "$";
    if (g === "&") return groups[0];
    return groups[+g] ?? all;
  });
}

// ---------------------------------------------------------------- giao diện

function setStatus(text: string, kind: "info" | "ok" | "warn" | "error" = "info") {
  status.textContent = text;
  status.className = kind;
}

function pushHistory(list: string[], value: string, datalistId: string) {
  if (!value) return;
  const i = list.indexOf(value);
  if (i >= 0) list.splice(i, 1);
  list.unshift(value);
  list.length = Math.min(list.length, 20);
  const dl = $(datalistId);
  dl.replaceChildren(...list.map((v) => Object.assign(document.createElement("option"), { value: v })));
  ctx.saveSettings();
}

function remember() {
  pushHistory(ctx.settings.history, q.value, "find-history");
}

function readOptions() {
  const s = ctx.settings;
  s.caseSensitive = chk.case.checked;
  s.wholeWord = chk.word.checked;
  s.wrap = chk.wrap.checked;
  s.dotAll = chk.dot.checked;
  s.transparent = chk.transp.checked;
  s.mode = searchMode();
  s.include = include.value;
  s.exclude = exclude.value;
  panel.classList.toggle("transp", s.transparent);
  panel.classList.toggle("regex", s.mode === "regex");
  ctx.saveSettings();
}

function setMode(m: FindMode) {
  mode = m;
  if (m === "files" && !dirInput.value) {
    const a = ctx.active();
    dirInput.value = ctx.folder() ?? (a?.path ? dirname(a.path) : "");
  }
  if (m === "files") setStatus("");
  panel.dataset.mode = m;
  panel.querySelectorAll<HTMLButtonElement>(".find-tabs [data-mode]").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  panel.querySelectorAll<HTMLElement>("[data-modes]").forEach((el) => {
    el.hidden = !el.dataset.modes!.split(" ").includes(m);
  });
  refresh();
}

function setScope(on: boolean) {
  const sel = ctx.view.state.selection.main;
  if (on && sel.empty) {
    chk.sel.checked = false;
    scope = null;
    setStatus(t("Hãy chọn một vùng văn bản trước"), "warn");
    return;
  }
  chk.sel.checked = on;
  scope = on ? { from: sel.from, to: sel.to } : null;
  refresh();
}

/** Cập nhật tô sáng và số kết quả. */
function refresh() {
  if (panel.hidden) return;
  const view = ctx.view;
  const query = mode === "files" ? null : makeQuery();
  setHighlightQuery(view, query);
  if (!q.value) return setStatus("");
  if (!query || mode === "files") return;
  const st = view.state;
  const n = countMatches(query, st, scopeOf(st));
  const sel = st.selection.main;
  const isOnMatch = n > 0 && [...matches(query, st, sel.from, sel.to)].some((m) => m.from === sel.from && m.to === sel.to);
  if (!n) setStatus(chk.sel.checked ? t("Không thấy trong vùng chọn") : t("Không tìm thấy"), "warn");
  else if (isOnMatch) setStatus(`${countMatches(query, st, scopeOf(st), sel.from) + 1} / ${n >= 100_000 ? "100000+" : n}`);
  else setStatus(t("{0} kết quả", n >= 100_000 ? "100000+" : n));
}

function select(m: Range) {
  ctx.view.dispatch({
    selection: EditorSelection.single(m.from, m.to),
    effects: EditorView.scrollIntoView(m.from, { y: "center" }),
    userEvent: "select.search",
  });
}

// ---------------------------------------------------------------- lệnh

export function findNext(forward = !chk.back.checked): boolean {
  const query = makeQuery();
  if (!query) {
    if (panel.hidden) openFind("find");
    return false;
  }
  remember();
  const st = ctx.view.state;
  const sc = scopeOf(st);
  const sel = st.selection.main;
  let m = forward ? nextMatch(query, st, sel.to, sc) : prevMatch(query, st, sel.from, sc);
  let wrapped = false;
  if (!m && chk.wrap.checked) {
    m = forward ? nextMatch(query, st, sc.from, sc) : prevMatch(query, st, sc.to, sc);
    wrapped = !!m;
  }
  if (!m) {
    setStatus(forward ? t("Đã đến cuối, không còn kết quả") : t("Đã đến đầu, không còn kết quả"), "warn");
    return false;
  }
  select(m);
  incAnchor = m.from;
  refresh();
  if (wrapped) setStatus(t("{0} · quay lại {1}", status.textContent, forward ? t("đầu") : t("cuối")), "info");
  return true;
}

function replaceOne() {
  const query = makeQuery();
  if (!query) return;
  remember();
  pushHistory(ctx.settings.replaceHistory, r.value, "replace-history");
  const view = ctx.view;
  const st = view.state;
  const sel = st.selection.main;
  const cur = [...matches(query, st, sel.from, sel.to)].find((m) => m.from === sel.from && m.to === sel.to);
  if (cur) {
    const insert = replacementFor(query, cur);
    view.dispatch({
      changes: { from: cur.from, to: cur.to, insert },
      selection: EditorSelection.cursor(cur.from + insert.length),
      userEvent: "input.replace",
    });
    if (scope) scope = { from: scope.from, to: scope.to + insert.length - (cur.to - cur.from) };
  }
  findNext(true);
}

function changesFor(query: SearchQuery, st: EditorState, sc: Range) {
  const changes: { from: number; to: number; insert: string }[] = [];
  for (const m of matches(query, st, sc.from, sc.to)) changes.push({ from: m.from, to: m.to, insert: replacementFor(query, m) });
  return changes;
}

function replaceAll() {
  const query = makeQuery();
  if (!query) return;
  remember();
  pushHistory(ctx.settings.replaceHistory, r.value, "replace-history");
  const st = ctx.view.state;
  const sc = scopeOf(st);
  const changes = changesFor(query, st, sc);
  if (!changes.length) return setStatus(t("Không có gì để thay"), "warn");
  const delta = changes.reduce((d, c) => d + c.insert.length - (c.to - c.from), 0);
  ctx.view.dispatch({ changes, userEvent: "input.replace" });
  if (scope) scope = { from: scope.from, to: scope.to + delta };
  refresh();
  setStatus(t("Đã thay {0} chỗ{1}", changes.length, chk.sel.checked ? t(" trong vùng chọn") : ""), "ok");
}

function replaceAllTabs() {
  const query = makeQuery();
  if (!query) return;
  remember();
  let total = 0;
  let docs = 0;
  for (const tab of ctx.tabs()) {
    const st = tab === ctx.active() ? ctx.view.state : tab.state;
    const changes = changesFor(query, st, { from: 0, to: st.doc.length });
    if (!changes.length) continue;
    ctx.updateTab(tab, { changes, userEvent: "input.replace" });
    total += changes.length;
    docs++;
  }
  refresh();
  setStatus(total ? t("Đã thay {0} chỗ trong {1} tab", total, docs) : t("Không có gì để thay"), total ? "ok" : "warn");
}

function count() {
  const query = makeQuery();
  if (!query) return;
  remember();
  const st = ctx.view.state;
  const n = countMatches(query, st, scopeOf(st));
  setStatus(t("Đếm được {0} kết quả{1}", n, chk.sel.checked ? t(" trong vùng chọn") : ""), n ? "ok" : "warn");
}

function selectAllMatches() {
  const query = makeQuery();
  if (!query) return;
  remember();
  const st = ctx.view.state;
  const ranges = [...matches(query, st, scopeOf(st).from, scopeOf(st).to)].slice(0, 10_000).map((m) => EditorSelection.range(m.from, m.to));
  if (!ranges.length) return setStatus(t("Không tìm thấy"), "warn");
  ctx.view.dispatch({ selection: EditorSelection.create(ranges, 0), scrollIntoView: true });
  ctx.view.focus();
  setStatus(t("Đã chọn {0} chỗ (multi-cursor)", ranges.length), "ok");
}

function hitsIn(query: SearchQuery, st: EditorState, sc: Range, budget: number): ResultHit[] {
  const hits: ResultHit[] = [];
  let n = 0;
  for (const m of matches(query, st, sc.from, sc.to)) {
    if (++n > budget) break;
    const line = st.doc.lineAt(m.from);
    const text = line.text.slice(0, 300);
    const from = Math.min(m.from - line.from, text.length);
    const to = Math.min(Math.min(m.to, line.to) - line.from, text.length);
    const last = hits[hits.length - 1];
    if (last?.line === line.number) last.ranges.push([from, to]);
    else hits.push({ line: line.number, text, ranges: [[from, to]] });
  }
  return hits;
}

function findAll(where: "doc" | "tabs") {
  const query = makeQuery();
  if (!query) return;
  remember();
  const groups: ResultGroup[] = [];
  let total = 0;
  const tabs = where === "doc" ? [ctx.active()!].filter(Boolean) : ctx.tabs();
  for (const tab of tabs) {
    const st = tab === ctx.active() ? ctx.view.state : tab.state;
    const sc = where === "doc" ? scopeOf(st) : { from: 0, to: st.doc.length };
    const hits = hitsIn(query, st, sc, MAX_RESULTS - total);
    if (!hits.length) continue;
    total += hits.reduce((n, h) => n + h.ranges.length, 0);
    groups.push({ label: tab.path ?? tab.name, name: tab.name, path: tab.path, tabId: tab.id, hits });
  }
  const scopeText = where === "doc" ? t("trong file hiện tại") : t("trong {0} tab đang mở", tabs.length);
  showResults(`"${q.value}"`, groups, t("{0} kết quả {1}", total, scopeText));
  setStatus(total ? t("{0} kết quả", total) : t("Không tìm thấy"), total ? "ok" : "warn");
}

function searchOptions(): SearchOptions | null {
  if (!q.value) return null;
  const m = searchMode();
  return {
    query: m === "extended" ? unescapeExtended(q.value) : q.value,
    regex: m === "regex",
    caseSensitive: chk.case.checked,
    wholeWord: chk.word.checked,
    dotAll: m === "regex" && chk.dot.checked,
    include: include.value,
    exclude: exclude.value,
  };
}

function searchDir(): string | null {
  const d = dirInput.value.trim() || ctx.folder();
  if (!d) {
    setStatus(t("Chọn thư mục cần tìm"), "warn");
    dirInput.focus();
    return null;
  }
  return d;
}

async function findInFiles() {
  const opts = searchOptions();
  const dir = searchDir();
  if (!opts || !dir) return;
  remember();
  setStatus(t("Đang tìm…"));
  const started = performance.now();
  try {
    const res = await api.findInFiles(dir, opts);
    const ms = Math.round(performance.now() - started);
    const root = dir.replace(/[\\/]+$/, "");
    const groups: ResultGroup[] = res.files.map((f) => ({
      label: f.path.startsWith(root) ? f.path.slice(root.length + 1) : f.path,
      name: f.path.split(/[\\/]/).pop()!,
      path: f.path,
      tabId: null,
      hits: f.hits,
    }));
    const summary = t("{0} kết quả trong {1} file · đã tìm {2} file · {3} ms{4}", res.totalMatches, res.files.length, res.filesSearched, ms, res.truncated ? t(" · đã dừng ở giới hạn") : "");
    showResults(t("\"{0}\" trong {1}", q.value, root), groups, summary);
    setStatus(res.totalMatches ? t("{0} kết quả trong {1} file", res.totalMatches, res.files.length) : t("Không tìm thấy"), res.totalMatches ? "ok" : "warn");
  } catch (e) {
    setStatus(translateError(String(e)), "error");
  }
}

async function replaceInFiles() {
  const opts = searchOptions();
  const dir = searchDir();
  if (!opts || !dir) return;
  const ok = await confirmDialog(
    t("Thay mọi chỗ khớp \"{0}\" bằng \"{1}\" trong các file của:\n{2}\n\nThao tác ghi thẳng vào file và không hoàn tác được.", q.value, r.value, dir),
    t("Thay trong các file"),
  );
  if (!ok) return;
  remember();
  pushHistory(ctx.settings.replaceHistory, r.value, "replace-history");
  setStatus(t("Đang thay…"));
  try {
    const res = await api.replaceInFiles(dir, opts, searchMode() === "extended" ? unescapeExtended(r.value) : r.value);
    await ctx.reloadFromDisk(res.changedPaths);
    setStatus(t("Đã thay {0} chỗ trong {1} file", res.replacements, res.filesChanged), res.replacements ? "ok" : "warn");
    if (res.skipped.length) ctx.toast(t("Bỏ qua {0} file:\n{1}", res.skipped.length, res.skipped.slice(0, 5).join("\n")), "warn");
  } catch (e) {
    setStatus(translateError(String(e)), "error");
  }
}

function markAll() {
  const query = makeQuery();
  if (!query) return;
  remember();
  const view = ctx.view;
  const st = view.state;
  const sc = scopeOf(st);
  const ranges = [...matches(query, st, sc.from, sc.to)].slice(0, 50_000).map((m) => ({ from: m.from, to: m.to }));
  const effects = [];
  if (chk.purge.checked) effects.push(clearMarks.of(null));
  effects.push(addMarks.of(ranges));
  if (chk.bookmark.checked && ranges.length) {
    const have = new Set(bookmarkLines(st));
    const lines = [...new Set(ranges.map((m) => st.doc.lineAt(m.from).from))].filter((p) => !have.has(p));
    if (lines.length) effects.push(toggleBookmarks.of(lines));
  }
  view.dispatch({ effects });
  setStatus(ranges.length ? t("Đã đánh dấu {0} chỗ", ranges.length) : t("Không tìm thấy"), ranges.length ? "ok" : "warn");
}

export function clearAllMarks() {
  ctx.view.dispatch({ effects: clearMarks.of(null) });
  setStatus(t("Đã xoá mọi đánh dấu"), "ok");
}

export async function copyMarked() {
  const st = ctx.view.state;
  const parts = markedRanges(st).map((m) => st.sliceDoc(m.from, m.to));
  if (!parts.length) return ctx.toast(t("Chưa có chỗ nào được đánh dấu"), "warn");
  await clipboardWrite(parts.join("\n"));
  ctx.toast(t("Đã copy {0} đoạn đã đánh dấu", parts.length));
}

// ---------------------------------------------------------------- vị trí, kéo thả

/** Vị trí người dùng đã kéo tới (tính từ góc trên trái vùng editor); null = nằm giữa. */
let dragged: { left: number; top: number } | null = null;
const MARGIN = 8;

/** Đặt bảng tìm vào vị trí: giữa vùng editor, hoặc chỗ đã kéo tới; luôn nằm gọn trong vùng editor. */
function placePanel() {
  if (panel.hidden) return;
  const wrap = panel.offsetParent as HTMLElement | null;
  if (!wrap) return;
  const W = wrap.clientWidth;
  const H = wrap.clientHeight;
  const w = panel.offsetWidth;
  const h = panel.offsetHeight;
  const want = dragged ?? { left: (W - w) / 2, top: MARGIN };
  const left = Math.max(MARGIN, Math.min(want.left, W - w - MARGIN));
  const top = Math.max(MARGIN, Math.min(want.top, H - Math.min(h, 40) - MARGIN));
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
}

function initPanelPosition() {
  const head = panel.querySelector<HTMLElement>(".find-head")!;
  head.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, input, select, a")) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const from = { left: panel.offsetLeft, top: panel.offsetTop };
    head.setPointerCapture(e.pointerId);
    panel.classList.add("dragging");
    const move = (ev: PointerEvent) => {
      dragged = { left: from.left + ev.clientX - startX, top: from.top + ev.clientY - startY };
      placePanel();
    };
    const up = () => {
      head.removeEventListener("pointermove", move);
      panel.classList.remove("dragging");
      // lưu đúng vị trí đang hiển thị (đã bị giới hạn trong vùng editor)
      dragged = { left: panel.offsetLeft, top: panel.offsetTop };
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", up, { once: true });
    head.addEventListener("pointercancel", up, { once: true });
  });
  // nhấp đúp thanh tiêu đề: về giữa
  head.addEventListener("dblclick", (e) => {
    if ((e.target as HTMLElement).closest("button, input, select, a")) return;
    dragged = null;
    placePanel();
  });
  // đổi cỡ cửa sổ, đóng/mở sidebar, xem trước, đổi chế độ tìm: giữ bảng trong vùng editor
  const ro = new ResizeObserver(() => placePanel());
  ro.observe(panel);
  if (panel.parentElement) ro.observe(panel.parentElement);
  // focus hay cuộn tới kết quả có thể làm trình duyệt cuộn khung overflow:hidden chứa bảng,
  // đẩy cả bảng lệch đi: luôn đưa các khung đó về 0
  for (const box of [panel.parentElement, document.getElementById("main")]) {
    box?.addEventListener("scroll", () => {
      if (box.scrollLeft || box.scrollTop) box.scrollTo(0, 0);
    });
  }
}

// ---------------------------------------------------------------- mở / đóng

export function openFind(m: FindMode = "find") {
  const view = ctx.view;
  const st = view.state;
  const sel = st.selection.main;
  panel.hidden = false;
  if (!sel.empty) {
    const text = st.sliceDoc(sel.from, sel.to);
    if (!text.includes("\n") && text.length <= 300) {
      q.value = searchMode() === "regex" ? text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : text;
      if (chk.sel.checked) setScope(false);
    } else if (m !== "files") setScope(true);
  }
  incAnchor = sel.from;
  setMode(m);
  placePanel();
  q.focus({ preventScroll: true });
  q.select();
}

export function closeFind() {
  if (panel.hidden) return;
  panel.hidden = true;
  setHighlightQuery(ctx.view, null);
  ctx.view.focus();
}

export function isFindOpen() {
  return !panel.hidden;
}

/** ⌘F3 / Ctrl+F3: tìm tiếp từ đang chọn hoặc từ dưới con trỏ. */
export function findSelected(forward = true) {
  const st = ctx.view.state;
  const sel = st.selection.main;
  const range = sel.empty ? st.wordAt(sel.head) : sel;
  if (!range) return;
  const text = st.sliceDoc(range.from, range.to);
  if (!text || text.includes("\n")) return;
  q.value = searchMode() === "regex" ? text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : text;
  if (sel.empty) ctx.view.dispatch({ selection: EditorSelection.single(range.from, range.to) });
  if (panel.hidden) {
    panel.hidden = false;
    setMode(mode === "files" ? "find" : mode);
    placePanel();
  }
  findNext(forward);
}

/** Gọi khi văn bản thay đổi, để vùng "Trong vùng chọn" đi theo nội dung. */
export function onDocChanged(changes: ChangeSet) {
  if (scope) scope = { from: changes.mapPos(scope.from, 1), to: changes.mapPos(scope.to, -1) };
}

export function onTabSwitched() {
  scope = null;
  chk.sel.checked = false;
  if (!panel.hidden) refresh();
}

// ---------------------------------------------------------------- bảng kết quả

interface ResultHit {
  line: number;
  text: string;
  ranges: [number, number][];
}
interface ResultGroup {
  label: string;
  name: string;
  path: string | null;
  tabId: number | null;
  hits: ResultHit[];
}

const results = $("results");
const resultsTitle = $("results-title");
const resultsSummary = $("results-summary");
const resultsList = $("results-list");
let flat: { group: ResultGroup; hit: ResultHit; el: HTMLElement }[] = [];
let resultIndex = -1;

function showResults(title: string, groups: ResultGroup[], summary: string) {
  resultsTitle.textContent = title;
  resultsSummary.textContent = summary;
  flat = [];
  resultIndex = -1;
  const frag = document.createDocumentFragment();
  for (const g of groups) {
    const head = document.createElement("div");
    head.className = "rgroup";
    const chev = icon("chevron", 12, 2.5);
    chev.classList.add("chev", "open");
    const label = document.createElement("span");
    label.className = "rlabel";
    label.textContent = g.label;
    label.title = g.path ?? g.name;
    const n = document.createElement("em");
    n.textContent = String(g.hits.reduce((s, h) => s + h.ranges.length, 0));
    head.append(chev, fileBadge(g.name), label, n);
    const body = document.createElement("div");
    body.className = "rbody";
    head.onclick = () => {
      body.hidden = !body.hidden;
      chev.classList.toggle("open", !body.hidden);
    };
    for (const hit of g.hits) {
      const row = document.createElement("div");
      row.className = "rhit";
      const ln = document.createElement("span");
      ln.className = "ln";
      ln.textContent = String(hit.line);
      const text = document.createElement("span");
      text.className = "txt";
      // bỏ khoảng trắng đầu dòng cho dễ đọc, dời vị trí khớp theo
      const indent = hit.text.length - hit.text.trimStart().length;
      let pos = indent;
      for (const [a, b] of hit.ranges) {
        if (a < pos) continue;
        text.append(hit.text.slice(pos, a));
        const mk = document.createElement("mark");
        mk.textContent = hit.text.slice(a, b);
        text.append(mk);
        pos = b;
      }
      text.append(hit.text.slice(pos));
      row.append(ln, text);
      const index = flat.length;
      row.onclick = () => void gotoResult(index);
      flat.push({ group: g, hit, el: row });
      body.append(row);
    }
    frag.append(head, body);
  }
  if (!groups.length) {
    const empty = document.createElement("div");
    empty.className = "rempty";
    empty.textContent = t("Không có kết quả");
    frag.append(empty);
  }
  resultsList.replaceChildren(frag);
  resultsList.scrollTop = 0;
  results.hidden = false;
}

async function gotoResult(i: number) {
  const item = flat[i];
  if (!item) return;
  resultIndex = i;
  flat.forEach((f, j) => f.el.classList.toggle("on", j === i));
  item.el.scrollIntoView({ block: "nearest" });
  const { group, hit } = item;
  let tab: FindTab | null = null;
  if (group.tabId !== null) tab = ctx.tabs().find((t) => t.id === group.tabId) ?? null;
  if (!tab && group.path) tab = await ctx.openPath(group.path);
  if (!tab) return ctx.toast(t("Tab hoặc file này không còn nữa"), "warn");
  if (tab !== ctx.active()) ctx.activate(tab);
  const doc = ctx.view.state.doc;
  const line = doc.line(Math.min(hit.line, doc.lines));
  const [a, b] = hit.ranges[0] ?? [0, 0];
  select({ from: line.from + Math.min(a, line.length), to: line.from + Math.min(b, line.length) });
  ctx.view.focus();
}

/** F4 / Shift+F4: kết quả tiếp theo / trước đó. */
export function nextResult(dir: 1 | -1) {
  if (!flat.length) return;
  results.hidden = false;
  void gotoResult((resultIndex + dir + flat.length) % flat.length);
}

export function closeResults() {
  results.hidden = true;
}

// ---------------------------------------------------------------- khởi tạo

export function initFind(c: FindContext) {
  ctx = c;
  initPanelPosition();
  const s = c.settings;
  chk.case.checked = s.caseSensitive;
  chk.word.checked = s.wholeWord;
  chk.wrap.checked = s.wrap;
  chk.dot.checked = s.dotAll;
  chk.transp.checked = s.transparent;
  include.value = s.include;
  exclude.value = s.exclude;
  const radio = document.querySelector<HTMLInputElement>(`input[name="find-mode"][value="${s.mode}"]`);
  if (radio) radio.checked = true;
  panel.classList.toggle("transp", s.transparent);
  panel.classList.toggle("regex", s.mode === "regex");
  pushHistory(s.history, "", "find-history");
  $("find-history").replaceChildren(...s.history.map((v) => Object.assign(document.createElement("option"), { value: v })));
  $("replace-history").replaceChildren(...s.replaceHistory.map((v) => Object.assign(document.createElement("option"), { value: v })));

  panel.querySelectorAll<HTMLButtonElement>(".find-tabs [data-mode]").forEach((b) => {
    b.onclick = () => {
      setMode(b.dataset.mode as FindMode);
      q.focus();
    };
  });
  const actions: Record<string, () => unknown> = {
    next: () => findNext(true),
    prev: () => findNext(false),
    count,
    "all-doc": () => findAll("doc"),
    "all-tabs": () => findAll("tabs"),
    "select-all": selectAllMatches,
    replace: replaceOne,
    "replace-all": replaceAll,
    "replace-tabs": replaceAllTabs,
    "files-find": findInFiles,
    "files-replace": replaceInFiles,
    mark: markAll,
    "mark-clear": clearAllMarks,
    "mark-copy": copyMarked,
    close: closeFind,
    "pick-dir": async () => {
      const d = await pickFolder(dirInput.value || undefined);
      if (d) dirInput.value = d;
    },
  };
  panel.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((b) => {
    b.onclick = () => void actions[b.dataset.act!]();
  });
  $("results-close").onclick = closeResults;

  q.addEventListener("input", () => {
    refresh();
    if (mode !== "find" && mode !== "replace") return;
    const query = makeQuery();
    if (!query) return;
    const st = ctx.view.state;
    const sc = scopeOf(st);
    const m = nextMatch(query, st, incAnchor, sc) ?? nextMatch(query, st, sc.from, sc);
    if (m) {
      select(m);
      refresh();
    }
  });
  const onEnter = (e: KeyboardEvent, fn: (shift: boolean) => void) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      fn(e.shiftKey);
    }
  };
  q.addEventListener("keydown", (e) =>
    onEnter(e, (shift) => {
      if (mode === "files") void findInFiles();
      else if (mode === "mark") markAll();
      else findNext(shift ? chk.back.checked : !chk.back.checked);
    }),
  );
  r.addEventListener("keydown", (e) => onEnter(e, () => (mode === "files" ? void replaceInFiles() : replaceOne())));
  for (const el of [dirInput, include, exclude]) el.addEventListener("keydown", (e) => onEnter(e, () => void findInFiles()));
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeFind();
    }
  });
  for (const c of [chk.case, chk.word, chk.wrap, chk.dot, chk.transp]) c.addEventListener("change", () => {
    readOptions();
    refresh();
  });
  include.addEventListener("change", readOptions);
  exclude.addEventListener("change", readOptions);
  document.querySelectorAll<HTMLInputElement>('input[name="find-mode"]').forEach((el) =>
    el.addEventListener("change", () => {
      readOptions();
      refresh();
    }),
  );
  chk.sel.addEventListener("change", () => setScope(chk.sel.checked));
}
