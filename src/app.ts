// Lõi giao diện RustNotepad: tab, lệnh, thanh trạng thái, phiên làm việc.
import { EditorSelection, EditorState, Text, TransactionSpec } from "@codemirror/state";
import { EditorView, ViewUpdate } from "@codemirror/view";
import { gotoLine, selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import {
  copyLineDown, copyLineUp, deleteLine, indentLess, indentMore, moveLineDown, moveLineUp, redo, selectAll,
  toggleBlockComment, toggleComment, undo,
} from "@codemirror/commands";
import { startCompletion } from "@codemirror/autocomplete";
import { LanguageDescription } from "@codemirror/language";
import { api, ENCODINGS, LineEnding, OpenedDoc } from "./api";
import {
  autocompleteConf, autocompleteExtension, bracketsConf, bracketsExtension, createState, languageByName,
  languageConf, languageForFile, languageList, loadLanguage, onEditorUpdate, whitespaceConf, whitespaceExtension,
  wrapConf, wrapExtension,
} from "./editor";
import {
  clearAllMarks, closeFind, copyMarked, defaultFindSettings, findNext, findSelected, initFind, isFindOpen,
  nextResult, onDocChanged, onTabSwitched, openFind,
} from "./find";
import { bookmarkLines, clearBookmarks, countSelectionMatches } from "./decorations";
import { addCursorVertical, cursorsAtLineEnds, duplicate, gotoBookmark, insertLineAbove, joinLines, toggleBookmark } from "./editing";
import { MenuItem, showContextMenu } from "./contextmenu";
import { hooks } from "./hooks";
import { initToolbar, refreshToolbar, ToolbarItem } from "./toolbar";
import { DEFAULT_ACCENT, openPrefs, PrefsValues } from "./prefs";
import { openPalette, PaletteItem } from "./palette";
import { FileTree } from "./sidebar";
import { fileBadge } from "./badge";
import {
  ALT, basename, clipboardRead, clipboardWrite, closeWindow, confirmDialog, dirname, isAbsolutePath, isMac, isWindows,
  MOD, openUrl, pickFiles, pickFolder, pickSavePath, revealInFolder, setWindowTitle, SHIFT, toggleFullscreen,
} from "./platform";

// ---------------------------------------------------------------- state

export interface Tab {
  id: number;
  path: string | null;
  name: string;
  state: EditorState;
  /** Nội dung lần lưu / mở gần nhất, để biết tab có thay đổi chưa lưu */
  saved: Text;
  encoding: string;
  bom: boolean;
  lineEnding: LineEnding;
  language: string | null;
  /** Đã đổi bảng mã / BOM / kiểu xuống dòng mà chưa lưu */
  metaDirty: boolean;
  scrollTop: number;
}

type Theme = "auto" | "light" | "dark";

export const settings = {
  wrap: false,
  whitespace: false,
  sidebar: true,
  theme: "auto" as Theme,
  fontSize: 13,
  folder: null as string | null,
  recent: [] as string[],
  autocomplete: true,
  closeBrackets: true,
  find: defaultFindSettings(),
  /** Thanh công cụ: mặc định bật trên Windows/Linux, tắt trên macOS */
  toolbar: !isMac,
  toolbarHidden: [] as string[],
  accent: null as string | null,
  editorFont: null as string | null,
  uiFontSize: 13,
};

const DEFAULTS = JSON.parse(JSON.stringify({ ...settings, find: undefined, recent: undefined, folder: undefined }));

const DEFAULT_EOL: LineEnding = isWindows ? "CRLF" : "LF";
const MAX_RECENT = 20;

let tabs: Tab[] = [];
let active: Tab | null = null;
let nextId = 1;

const el = {
  tabs: document.getElementById("tabs")!,
  openList: document.getElementById("open-list")!,
  status: document.getElementById("status")!,
  title: document.getElementById("win-title")!,
  toast: document.getElementById("toast")!,
};

export const view = new EditorView({
  parent: document.getElementById("editor")!,
  state: createState("", settings),
});

const tree = new FileTree(
  document.getElementById("tree")!,
  (p) => void openPath(p),
  () => void openFolderDialog(),
  (p) => void setFolder(p),
);

/** Chưa mở thư mục nào thì cây hiện thư mục chứa file đang mở (giống Sublime, BBEdit). */
function syncTree() {
  if (settings.folder || !active?.path) return;
  const dir = dirname(active.path);
  if (tree.rootPath !== dir || !tree.isImplicit) void tree.setRoot(dir, true);
}

/** Thư mục để liệt kê file cho "Đi tới file": thư mục đã mở, hoặc thư mục chứa file đang mở. */
const browseRoot = () => settings.folder ?? tree.rootPath;

// ---------------------------------------------------------------- helpers

const textOf = (s: string) => Text.of(s.split("\n"));
const isDirty = (t: Tab) => t.metaDirty || !t.state.doc.eq(t.saved);

let toastTimer = 0;
export function toast(message: string, kind: "info" | "warn" | "error" = "info") {
  el.toast.textContent = message;
  el.toast.className = kind;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.toast.hidden = true), kind === "error" ? 6000 : 3200);
}

function untitledName() {
  for (let n = 1; ; n++) {
    const name = `Chưa đặt tên ${n}`;
    if (!tabs.some((t) => t.name === name && !t.path)) return name;
  }
}

function addRecent(path: string) {
  settings.recent = [path, ...settings.recent.filter((p) => p !== path)].slice(0, MAX_RECENT);
}

// ---------------------------------------------------------------- tabs

interface NewTab {
  doc: string;
  path?: string | null;
  name?: string;
  saved?: Text;
  encoding?: string;
  bom?: boolean;
  lineEnding?: LineEnding;
}

function addTab(init: NewTab, activate = true): Tab {
  const tab: Tab = {
    id: nextId++,
    path: init.path ?? null,
    name: init.name ?? untitledName(),
    state: createState(init.doc, settings),
    saved: init.saved ?? textOf(init.doc),
    encoding: init.encoding ?? "UTF-8",
    bom: init.bom ?? false,
    lineEnding: init.lineEnding ?? DEFAULT_EOL,
    language: null,
    metaDirty: false,
    scrollTop: 0,
  };
  // tab trống mới có "bản đã lưu" rỗng, nên gõ vào là thành có thay đổi
  if (!tab.path && init.saved === undefined) tab.saved = Text.empty;
  const at = active ? tabs.indexOf(active) + 1 : tabs.length;
  tabs.splice(at, 0, tab);
  if (activate) activateTab(tab);
  else renderTabs();
  return tab;
}

function activateTab(tab: Tab) {
  if (active && active !== tab) active.scrollTop = view.scrollDOM.scrollTop;
  active = tab;
  view.setState(tab.state);
  view.dispatch({
    effects: [
      wrapConf.reconfigure(wrapExtension(settings.wrap)),
      whitespaceConf.reconfigure(whitespaceExtension(settings.whitespace)),
      autocompleteConf.reconfigure(autocompleteExtension(settings.autocomplete)),
      bracketsConf.reconfigure(bracketsExtension(settings.closeBrackets)),
    ],
  });
  onTabSwitched();
  const top = tab.scrollTop;
  requestAnimationFrame(() => (view.scrollDOM.scrollTop = top));
  tree.setActive(tab.path);
  syncTree();
  view.focus();
  renderAll();
  scheduleWordCount();
}

/** Cập nhật state của tab: qua view nếu đang hiển thị, ngược lại cập nhật trực tiếp. */
function updateTab(tab: Tab, spec: TransactionSpec) {
  if (tab === active) view.dispatch(spec);
  else tab.state = tab.state.update(spec).state;
}

async function applyLanguage(tab: Tab, desc: LanguageDescription | null) {
  tab.language = desc?.name ?? null;
  renderStatus();
  const ext = await loadLanguage(desc).catch(() => []);
  if (!tabs.includes(tab) || tab.language !== (desc?.name ?? null)) return;
  updateTab(tab, { effects: languageConf.reconfigure(ext) });
}

function tabFromDoc(doc: OpenedDoc, activate = true): Tab {
  const tab = addTab(
    { doc: doc.text, path: doc.path, name: doc.name, saved: textOf(doc.text), encoding: doc.encoding, bom: doc.bom, lineEnding: doc.lineEnding },
    activate,
  );
  void applyLanguage(tab, languageForFile(doc.name));
  return tab;
}

export async function openPath(path: string, activate = true): Promise<Tab | null> {
  const existing = tabs.find((t) => t.path === path);
  if (existing) {
    if (activate) activateTab(existing);
    return existing;
  }
  try {
    const doc = await api.openFile(path);
    // tab "Chưa đặt tên" trống thì thay luôn, giống Notepad++
    const blank = active && !active.path && active.state.doc.length === 0 && !isDirty(active) ? active : null;
    const tab = tabFromDoc(doc, activate);
    if (blank && tabs.length > 1) removeTab(blank);
    if (doc.hadErrors) {
      toast(`Một số byte không đọc được theo bảng mã ${doc.encoding}. Thử "Mở lại với bảng mã…" ở thanh trạng thái.`, "warn");
    }
    addRecent(path);
    scheduleSession();
    return tab;
  } catch (e) {
    toast(String(e), "error");
    return null;
  }
}

function removeTab(tab: Tab) {
  const i = tabs.indexOf(tab);
  if (i < 0) return;
  tabs.splice(i, 1);
  if (active === tab) {
    active = null;
    if (!tabs.length) addTab({ doc: "" });
    else activateTab(tabs[Math.min(i, tabs.length - 1)]);
  } else renderAll();
  scheduleSession();
}

async function closeTab(tab: Tab | null = active) {
  if (!tab) return;
  if (isDirty(tab) && (tab.path || tab.state.doc.length > 0)) {
    const ok = await confirmDialog(`"${tab.name}" có thay đổi chưa lưu. Đóng và bỏ các thay đổi này?`, "Đóng, bỏ thay đổi");
    if (!ok) return;
  }
  removeTab(tab);
}

async function closeOthers() {
  for (const t of tabs.filter((t) => t !== active)) await closeTab(t);
}

function cycleTab(step: number) {
  if (!active || tabs.length < 2) return;
  const i = tabs.indexOf(active);
  activateTab(tabs[(i + step + tabs.length) % tabs.length]);
}

// ---------------------------------------------------------------- files

async function save(tab: Tab | null = active): Promise<boolean> {
  if (!tab) return false;
  if (!tab.path) return saveAs(tab);
  try {
    await api.saveFile(tab.path, tab.state.doc.toString(), tab.encoding, tab.bom, tab.lineEnding);
    tab.saved = tab.state.doc;
    tab.metaDirty = false;
    addRecent(tab.path);
    renderAll();
    scheduleSession();
    return true;
  } catch (e) {
    toast(String(e), "error");
    return false;
  }
}

async function saveAs(tab: Tab | null = active): Promise<boolean> {
  if (!tab) return false;
  const base = tab.path ?? (settings.folder ? `${settings.folder}/${tab.name}.txt` : `${tab.name}.txt`);
  const path = await pickSavePath(base);
  if (!path) return false;
  const oldName = tab.name;
  tab.path = path;
  tab.name = basename(path);
  if (oldName !== tab.name) void applyLanguage(tab, languageForFile(tab.name) ?? languageByName(tab.language ?? ""));
  const ok = await save(tab);
  tree.setActive(active?.path ?? null);
  syncTree();
  return ok;
}

async function saveAll() {
  for (const t of tabs) if (isDirty(t) && t.path) await save(t);
}

async function openFilesDialog() {
  const dir = active?.path ? dirname(active.path) : settings.folder ?? undefined;
  for (const p of await pickFiles(dir)) await openPath(p);
}

export async function setFolder(path: string | null) {
  settings.folder = path;
  await tree.setRoot(path);
  tree.setActive(active?.path ?? null);
  syncTree();
  document.body.classList.toggle("no-sidebar", !settings.sidebar);
  scheduleSession();
}

async function openFolderDialog() {
  const p = await pickFolder(settings.folder ?? undefined);
  if (p) {
    settings.sidebar = true;
    await setFolder(p);
  }
}

export async function openDropped(paths: string[]) {
  for (const p of paths) {
    const kind = await api.pathKind(p);
    if (kind === "dir") await setFolder(p);
    else if (kind === "file") await openPath(p);
  }
}

async function reopenWithEncoding(encoding: string) {
  const tab = active;
  if (!tab?.path) return;
  if (isDirty(tab) && !(await confirmDialog("Mở lại sẽ bỏ các thay đổi chưa lưu. Tiếp tục?", "Mở lại"))) return;
  try {
    const doc = await api.reopenWithEncoding(tab.path, encoding);
    updateTab(tab, { changes: { from: 0, to: tab.state.doc.length, insert: doc.text } });
    Object.assign(tab, { saved: tab.state.doc, encoding: doc.encoding, bom: doc.bom, lineEnding: doc.lineEnding, metaDirty: false });
    renderAll();
    if (doc.hadErrors) toast(`Vẫn có byte không đọc được theo ${doc.encoding}`, "warn");
  } catch (e) {
    toast(String(e), "error");
  }
}

// ---------------------------------------------------------------- text tools (Rust)

const TOOLS: [id: string, title: string, category: string][] = [
  ["sort_asc", "Sắp xếp dòng A → Z", "Dòng"],
  ["sort_desc", "Sắp xếp dòng Z → A", "Dòng"],
  ["sort_asc_cs", "Sắp xếp A → Z (phân biệt hoa/thường)", "Dòng"],
  ["sort_desc_cs", "Sắp xếp Z → A (phân biệt hoa/thường)", "Dòng"],
  ["sort_num_asc", "Sắp xếp theo số tăng dần", "Dòng"],
  ["sort_num_desc", "Sắp xếp theo số giảm dần", "Dòng"],
  ["sort_len_asc", "Sắp xếp theo độ dài tăng dần", "Dòng"],
  ["sort_len_desc", "Sắp xếp theo độ dài giảm dần", "Dòng"],
  ["reverse", "Đảo thứ tự dòng", "Dòng"],
  ["shuffle", "Xáo trộn dòng", "Dòng"],
  ["unique", "Xoá dòng trùng", "Dòng"],
  ["unique_consecutive", "Xoá dòng trùng liền nhau", "Dòng"],
  ["remove_empty", "Xoá dòng trống", "Dòng"],
  ["trim_trailing", "Xoá khoảng trắng cuối dòng", "Khoảng trắng"],
  ["trim_leading", "Xoá khoảng trắng đầu dòng", "Khoảng trắng"],
  ["trim_both", "Xoá khoảng trắng đầu và cuối dòng", "Khoảng trắng"],
  ["eol_to_space", "Nối các dòng (xuống dòng → dấu cách)", "Khoảng trắng"],
  ["tabs_to_spaces", "Tab → dấu cách", "Khoảng trắng"],
  ["spaces_to_tabs_leading", "Dấu cách đầu dòng → Tab", "Khoảng trắng"],
  ["spaces_to_tabs_all", "Mọi dấu cách → Tab", "Khoảng trắng"],
  ["upper", "CHỮ HOA", "Kiểu chữ"],
  ["lower", "chữ thường", "Kiểu chữ"],
  ["title", "Viết Hoa Đầu Từ", "Kiểu chữ"],
  ["title_blend", "Viết Hoa Đầu Từ (giữ chữ hoa sẵn có)", "Kiểu chữ"],
  ["sentence", "Viết hoa đầu câu", "Kiểu chữ"],
  ["sentence_blend", "Viết hoa đầu câu (giữ chữ hoa sẵn có)", "Kiểu chữ"],
  ["invert", "đẢO hOA tHƯỜNG", "Kiểu chữ"],
  ["random", "hOa ThƯờNg NgẪu NhIêN", "Kiểu chữ"],
  ["camel", "camelCase", "Kiểu chữ"],
  ["pascal", "PascalCase", "Kiểu chữ"],
  ["snake", "snake_case", "Kiểu chữ"],
  ["kebab", "kebab-case", "Kiểu chữ"],
  ["constant", "CONSTANT_CASE", "Kiểu chữ"],
  ["base64_encode", "Mã hoá Base64", "Mã hoá"],
  ["base64_decode", "Giải mã Base64", "Mã hoá"],
  ["url_encode", "Mã hoá URL", "Mã hoá"],
  ["url_decode", "Giải mã URL", "Mã hoá"],
  ["html_encode", "Mã hoá HTML (< > & thành &lt; &gt; &amp;)", "Mã hoá"],
  ["html_decode", "Giải mã HTML", "Mã hoá"],
  ["md5", "Băm MD5", "Mã hoá"],
  ["sha1", "Băm SHA-1", "Mã hoá"],
  ["sha256", "Băm SHA-256", "Mã hoá"],
  ["nfc", "Chuẩn hoá Unicode dựng sẵn (NFC)", "Tiếng Việt"],
  ["nfd", "Chuẩn hoá Unicode tổ hợp (NFD)", "Tiếng Việt"],
  ["remove_diacritics", "Bỏ dấu tiếng Việt", "Tiếng Việt"],
  ["slug", "Tạo slug URL", "Tiếng Việt"],
  ["json_format", "Format JSON", "JSON"],
  ["json_minify", "Minify JSON", "JSON"],
];
const toolTitle = new Map(TOOLS.map(([id, title]) => [id, title]));

/** Công cụ làm việc theo dòng: vùng chọn dở dang được mở rộng ra trọn dòng. */
const LINE_TOOLS = new Set([
  "sort_asc", "sort_desc", "sort_asc_cs", "sort_desc_cs", "sort_num_asc", "sort_num_desc", "sort_len_asc",
  "sort_len_desc", "reverse", "shuffle", "unique", "unique_consecutive", "remove_empty", "trim_trailing",
  "trim_leading", "trim_both", "eol_to_space", "tabs_to_spaces", "spaces_to_tabs_leading", "spaces_to_tabs_all",
]);

const CASE_TOOLS = new Set([
  "upper", "lower", "title", "title_blend", "sentence", "sentence_blend", "invert", "random",
  "camel", "pascal", "snake", "kebab", "constant",
]);

/** Áp công cụ lên các vùng đang chọn, hoặc cả văn bản nếu không chọn gì. */
async function runTool(tool: string, title = toolTitle.get(tool) ?? tool) {
  const st = view.state;
  const doc = st.doc;
  let picked = st.selection.ranges.filter((r) => !r.empty).map((r) => ({ from: r.from, to: r.to }));
  if (LINE_TOOLS.has(tool)) {
    picked = picked.map((r) => {
      const first = doc.lineAt(r.from);
      let last = doc.lineAt(r.to);
      if (r.to === last.from && last.number > first.number) last = doc.line(last.number - 1);
      return { from: first.from, to: last.to };
    });
    // chọn trong một dòng thì làm trên cả văn bản (sắp xếp một dòng là vô nghĩa)
    if (picked.length === 1 && doc.lineAt(picked[0].from).number === doc.lineAt(picked[0].to).number) picked = [];
  } else if (!picked.length && CASE_TOOLS.has(tool)) {
    // đổi kiểu chữ khi không chọn gì: chỉ áp lên từ dưới con trỏ, tránh bấm nhầm làm hỏng cả file
    picked = st.selection.ranges.map((r) => st.wordAt(r.head)).filter((w) => w !== null).map((w) => ({ from: w!.from, to: w!.to }));
    if (!picked.length) return toast("Hãy chọn đoạn cần đổi kiểu chữ", "warn");
  }
  const targets = picked.length ? picked : [{ from: 0, to: doc.length }];
  try {
    const results = await Promise.all(targets.map((r) => api.transformText(tool, st.sliceDoc(r.from, r.to))));
    if (view.state !== st) {
      toast("Văn bản đã thay đổi trong lúc xử lý, hãy chạy lại", "warn");
      return;
    }
    const specs = targets
      .map((r, i) => ({ ...r, insert: results[i] }))
      .filter((c) => st.sliceDoc(c.from, c.to) !== c.insert);
    if (!specs.length) return toast("Không có gì thay đổi");
    const changes = st.changes(specs);
    const selection = picked.length
      ? EditorSelection.create(targets.map((r) => EditorSelection.range(changes.mapPos(r.from, -1), changes.mapPos(r.to, 1))))
      : undefined;
    view.dispatch({ changes, selection, userEvent: "input.tool", scrollIntoView: true });
    toast(`Đã áp dụng: ${title}${picked.length ? "" : " (cả văn bản)"}`);
  } catch (e) {
    toast(String(e), "error");
  }
}
hooks.runTool = (id) => void runTool(id);

function insertText(text: string) {
  view.dispatch(view.state.replaceSelection(text));
  view.focus();
}

/** Chèn dãy số tăng dần, mỗi con trỏ một số (kiểu Column Editor của Notepad++). */
function insertSequence() {
  const st = view.state;
  let n = 0;
  view.dispatch(
    st.changeByRange((r) => {
      const text = String(++n);
      return { changes: { from: r.from, to: r.to, insert: text }, range: EditorSelection.cursor(r.from + text.length) };
    }),
    { userEvent: "input" },
  );
  if (n === 1) toast(`Mẹo: tạo nhiều con trỏ (${MOD}${ALT}↓ hoặc ${ALT}+kéo chuột) rồi chèn để có 1, 2, 3…`);
}

/** Đổi Unix timestamp ↔ ngày giờ ISO cho vùng chọn. */
function convertTimestamp() {
  const st = view.state;
  let failed = 0;
  view.dispatch(
    st.changeByRange((r) => {
      const text = st.sliceDoc(r.from, r.to).trim();
      let out: string | null = null;
      if (/^-?\d{9,13}$/.test(text)) {
        const n = Number(text);
        out = new Date(text.replace("-", "").length > 11 ? n : n * 1000).toISOString();
      } else if (text) {
        const t = Date.parse(text);
        if (!Number.isNaN(t)) out = String(Math.floor(t / 1000));
      }
      if (out === null) {
        failed++;
        return { range: r };
      }
      return { changes: { from: r.from, to: r.to, insert: out }, range: EditorSelection.range(r.from, r.from + out.length) };
    }),
    { userEvent: "input.tool" },
  );
  if (failed) toast("Hãy chọn một Unix timestamp (vd 1766217600) hoặc một ngày giờ (vd 2026-12-20T08:00:00Z)", "warn");
}

function selectedText(): string {
  const st = view.state;
  const sel = st.selection.main;
  if (!sel.empty) return st.sliceDoc(sel.from, sel.to);
  const w = st.wordAt(sel.head);
  return w ? st.sliceDoc(w.from, w.to) : "";
}

/** Đoạn dạng đường dẫn / URL ở vùng chọn hoặc dưới con trỏ. */
function tokenAtCursor(): string {
  const st = view.state;
  const sel = st.selection.main;
  if (!sel.empty) return st.sliceDoc(sel.from, sel.to).trim();
  const line = st.doc.lineAt(sel.head);
  const at = sel.head - line.from;
  const re = /[^\s"'`<>()[\]{}|,;]+/g;
  for (let m = re.exec(line.text); m; m = re.exec(line.text)) {
    if (m.index <= at && at <= m.index + m[0].length) return m[0];
  }
  return "";
}

async function openSelectionAsFile() {
  let p = tokenAtCursor().replace(/^file:\/\//, "");
  if (!p) return toast("Hãy chọn một đường dẫn file", "warn");
  if (!isAbsolutePath(p)) {
    const base = active?.path ? dirname(active.path) : settings.folder;
    if (!base) return toast("Đường dẫn tương đối: hãy lưu file hoặc mở thư mục trước", "warn");
    p = `${base}/${p}`;
  }
  const kind = await api.pathKind(p).catch(() => "missing");
  if (kind === "file") await openPath(p);
  else if (kind === "dir") await setFolder(p);
  else toast(`Không tìm thấy: ${p}`, "warn");
}

async function openSelectionAsUrl() {
  let url = tokenAtCursor();
  if (!url) return toast("Hãy chọn một URL", "warn");
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = "https://" + url;
  try {
    await openUrl(url);
  } catch (e) {
    toast(String(e), "error");
  }
}

async function searchWeb() {
  const text = selectedText().trim();
  if (!text) return toast("Hãy chọn đoạn cần tìm", "warn");
  await openUrl(`https://www.google.com/search?q=${encodeURIComponent(text)}`).catch((e) => toast(String(e), "error"));
}

async function copyInfo(kind: "path" | "name" | "dir") {
  const t = active;
  if (!t) return;
  const value = kind === "name" ? t.name : t.path ? (kind === "path" ? t.path : dirname(t.path)) : null;
  if (!value) return toast("File chưa được lưu", "warn");
  await clipboardWrite(value);
  toast(`Đã copy: ${value}`);
}

/** Không chọn gì thì cắt / copy cả dòng (giống Notepad++ và VS Code). */
function clipboardText(): string {
  const st = view.state;
  return st.selection.ranges.map((r) => (r.empty ? st.doc.lineAt(r.head).text + "\n" : st.sliceDoc(r.from, r.to))).join("\n");
}

async function cut() {
  const st = view.state;
  await clipboardWrite(clipboardText());
  view.dispatch(
    st.changeByRange((r) => {
      if (!r.empty) return { changes: { from: r.from, to: r.to }, range: EditorSelection.cursor(r.from) };
      const line = st.doc.lineAt(r.head);
      return { changes: { from: line.from, to: Math.min(line.to + 1, st.doc.length) }, range: EditorSelection.cursor(line.from) };
    }),
    { userEvent: "delete.cut" },
  );
}

async function copy() {
  await clipboardWrite(clipboardText());
}

async function paste() {
  try {
    const text = await clipboardRead();
    if (text) view.dispatch(view.state.replaceSelection(text.replace(/\r\n?/g, "\n")), { userEvent: "input.paste", scrollIntoView: true });
  } catch {
    toast(`Hãy dùng ${MOD}V để dán`, "warn");
  }
}

async function copyBookmarkedLines() {
  const st = view.state;
  const lines = bookmarkLines(st).map((p) => st.doc.lineAt(p));
  if (!lines.length) return toast("Chưa có dòng nào được bookmark", "warn");
  await clipboardWrite(lines.map((l) => l.text).join("\n"));
  toast(`Đã copy ${lines.length} dòng có bookmark`);
}

function deleteBookmarkedLines(keep: boolean) {
  const st = view.state;
  const marked = new Set(bookmarkLines(st).map((p) => st.doc.lineAt(p).number));
  if (!marked.size) return toast("Chưa có dòng nào được bookmark", "warn");
  const out: string[] = [];
  for (let n = 1; n <= st.doc.lines; n++) if (marked.has(n) === keep) out.push(st.doc.line(n).text);
  view.dispatch({ changes: { from: 0, to: st.doc.length, insert: out.join("\n") }, effects: clearBookmarks.of(null), userEvent: "delete" });
  toast(keep ? "Đã giữ lại các dòng có bookmark" : `Đã xoá ${marked.size} dòng có bookmark`);
}

function setLineEnding(le: LineEnding) {
  const tab = active;
  if (!tab || tab.lineEnding === le) return;
  tab.lineEnding = le;
  tab.metaDirty = true;
  renderAll();
  scheduleSession();
  toast(`Khi lưu sẽ dùng xuống dòng ${le}`);
}

function countWords(text: string) {
  return (text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) ?? []).length;
}

// ---------------------------------------------------------------- pickers

function afterPalette() {
  view.focus();
}

function encodingMenu() {
  const tab = active;
  if (!tab) return;
  const items: PaletteItem[] = ENCODINGS.map(([label, title]) => ({
    category: "Lưu với:",
    label: title + (label.toLowerCase() === tab.encoding.toLowerCase() ? "  ✓" : ""),
    run: () => {
      if (label === tab.encoding) return;
      tab.encoding = label;
      tab.bom = label.startsWith("UTF-16");
      tab.metaDirty = true;
      renderAll();
      scheduleSession();
    },
  }));
  if (tab.encoding === "UTF-8") {
    items.unshift({
      category: "Lưu với:",
      label: tab.bom ? "UTF-8 không BOM" : "UTF-8 có BOM",
      run: () => {
        tab.bom = !tab.bom;
        tab.metaDirty = true;
        renderAll();
      },
    });
  }
  if (tab.path) {
    items.push(...ENCODINGS.map(([label, title]) => ({ category: "Mở lại với:", label: title, run: () => reopenWithEncoding(label) })));
  }
  openPalette(items, "Chọn bảng mã khi lưu, hoặc mở lại file với bảng mã khác…", afterPalette);
}

function lineEndingMenu() {
  const tab = active;
  if (!tab) return;
  const opts: [LineEnding, string][] = [["LF", "LF · macOS / Linux"], ["CRLF", "CRLF · Windows"], ["CR", "CR · Mac OS cũ"]];
  openPalette(
    opts.map(([le, label]) => ({
      label: label + (le === tab.lineEnding ? "  ✓" : ""),
      run: () => {
        if (le === tab.lineEnding) return;
        tab.lineEnding = le;
        tab.metaDirty = true;
        renderAll();
        scheduleSession();
      },
    })),
    "Kiểu xuống dòng khi lưu…",
    afterPalette,
  );
}

function languageMenu() {
  const tab = active;
  if (!tab) return;
  const items: PaletteItem[] = [
    { label: "Văn bản thường" + (tab.language ? "" : "  ✓"), run: () => applyLanguage(tab, null) },
    ...[...languageList]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((d) => ({ label: d.name + (d.name === tab.language ? "  ✓" : ""), run: () => applyLanguage(tab, d) })),
  ];
  openPalette(items, "Chọn ngôn ngữ để tô màu cú pháp…", afterPalette);
}

let folderFilesCache: { root: string; files: string[] } | null = null;

async function listFolderFiles(root: string, limit = 3000): Promise<string[]> {
  const skip = new Set(["node_modules", "target", "dist", "build", ".git", ".next", ".venv", "__pycache__"]);
  const out: string[] = [];
  let queue = [root];
  while (queue.length && out.length < limit) {
    const batch = await Promise.all(queue.splice(0, 16).map((d) => api.readDir(d).catch(() => [])));
    for (const entries of batch) {
      for (const e of entries) {
        if (e.isDir) {
          if (!skip.has(e.name)) queue.push(e.path);
        } else out.push(e.path);
      }
    }
    if (queue.length > 5000) queue = queue.slice(0, 5000);
  }
  return out.slice(0, limit);
}

async function quickOpen() {
  const items: PaletteItem[] = tabs.map((t) => ({
    category: "Đang mở",
    label: t.name + (isDirty(t) ? " ●" : ""),
    hint: t.path ? dirname(t.path) : "",
    run: () => activateTab(t),
  }));
  const seen = new Set(tabs.map((t) => t.path));
  for (const p of settings.recent) {
    if (seen.has(p)) continue;
    seen.add(p);
    items.push({ category: "Gần đây", label: basename(p), hint: dirname(p), run: () => void openPath(p) });
  }
  const root = browseRoot();
  if (root) {
    if (folderFilesCache?.root !== root) folderFilesCache = { root, files: await listFolderFiles(root) };
    for (const p of folderFilesCache.files) {
      if (seen.has(p)) continue;
      items.push({ label: basename(p), hint: dirname(p).slice(root.length).replace(/^[\\/]/, "") || "·", run: () => void openPath(p) });
    }
  }
  openPalette(items, "Gõ tên file để mở…", afterPalette);
}

// ---------------------------------------------------------------- commands

interface Command {
  id: string;
  title: string;
  category?: string;
  hint?: string;
  hidden?: boolean;
  run: () => unknown;
}

function setTheme(theme: Theme) {
  settings.theme = theme;
  applySettings();
  scheduleSession();
}

function setFontSize(size: number) {
  settings.fontSize = Math.max(9, Math.min(32, size));
  applySettings();
  view.requestMeasure();
  scheduleSession();
}

export function toggleSidebar() {
  settings.sidebar = !settings.sidebar;
  applySettings();
  scheduleSession();
}

const commands: Command[] = [
  { id: "new", title: "Tab mới", category: "Tệp", hint: `${MOD}N`, run: () => addTab({ doc: "" }) },
  { id: "open", title: "Mở file…", category: "Tệp", hint: `${MOD}O`, run: openFilesDialog },
  { id: "open-folder", title: "Mở thư mục…", category: "Tệp", hint: `${MOD}${SHIFT}O`, run: openFolderDialog },
  { id: "close-folder", title: "Đóng thư mục", category: "Tệp", run: () => setFolder(null) },
  { id: "quick-open", title: "Đi tới file…", category: "Tệp", hint: `${MOD}P`, run: quickOpen },
  { id: "save", title: "Lưu", category: "Tệp", hint: `${MOD}S`, run: () => save() },
  { id: "save-as", title: "Lưu thành…", category: "Tệp", hint: `${MOD}${SHIFT}S`, run: () => saveAs() },
  { id: "save-all", title: "Lưu tất cả", category: "Tệp", run: saveAll },
  { id: "close-tab", title: "Đóng tab", category: "Tệp", hint: `${MOD}W`, run: () => closeTab() },
  { id: "close-others", title: "Đóng các tab khác", category: "Tệp", run: closeOthers },
  { id: "next-tab", title: "Tab sau", category: "Tab", hint: "Ctrl+Tab", run: () => cycleTab(1) },
  { id: "prev-tab", title: "Tab trước", category: "Tab", hint: `Ctrl+${SHIFT}Tab`, run: () => cycleTab(-1) },
  { id: "find", title: "Tìm…", category: "Tìm", hint: `${MOD}F`, run: () => openFind("find") },
  { id: "replace", title: "Thay thế…", category: "Tìm", hint: isMac ? `${MOD}${ALT}F` : "Ctrl+H", run: () => openFind("replace") },
  { id: "find-in-files", title: "Tìm trong thư mục…", category: "Tìm", hint: `${MOD}${SHIFT}F`, run: () => openFind("files") },
  { id: "mark", title: "Đánh dấu (Mark)…", category: "Tìm", hint: isMac ? undefined : "Ctrl+M", run: () => openFind("mark") },
  { id: "find-next", title: "Tìm tiếp", category: "Tìm", hint: isMac ? `${MOD}G` : "F3", run: () => findNext(true) },
  { id: "find-prev", title: "Tìm ngược lại", category: "Tìm", hint: isMac ? `${MOD}${SHIFT}G` : "Shift+F3", run: () => findNext(false) },
  { id: "find-selected", title: "Tìm từ đang chọn", category: "Tìm", hint: isMac ? `${MOD}E` : "Ctrl+F3", run: () => findSelected(true) },
  { id: "find-selected-prev", title: "Tìm ngược từ đang chọn", category: "Tìm", hint: isMac ? undefined : "Ctrl+Shift+F3", run: () => findSelected(false) },
  { id: "result-next", title: "Kết quả tìm tiếp theo", category: "Tìm", hint: "F4", run: () => nextResult(1) },
  { id: "result-prev", title: "Kết quả tìm trước đó", category: "Tìm", hint: `${SHIFT}F4`, run: () => nextResult(-1) },
  { id: "mark-clear", title: "Xoá mọi đánh dấu", category: "Tìm", run: clearAllMarks },
  { id: "mark-copy", title: "Copy các đoạn đã đánh dấu", category: "Tìm", run: copyMarked },
  { id: "goto-line", title: "Đi tới dòng…", category: "Tìm", hint: isMac ? `${MOD}L` : "Ctrl+G", run: () => gotoLine(view) },
  { id: "bookmark-toggle", title: "Bật/tắt bookmark dòng", category: "Bookmark", hint: `${MOD}F2`, run: () => toggleBookmark(view) },
  { id: "bookmark-next", title: "Bookmark tiếp theo", category: "Bookmark", hint: "F2", run: () => gotoBookmark(view, 1) },
  { id: "bookmark-prev", title: "Bookmark trước đó", category: "Bookmark", hint: `${SHIFT}F2`, run: () => gotoBookmark(view, -1) },
  { id: "bookmark-clear", title: "Xoá mọi bookmark", category: "Bookmark", run: () => view.dispatch({ effects: clearBookmarks.of(null) }) },
  { id: "bookmark-copy", title: "Copy các dòng có bookmark", category: "Bookmark", run: copyBookmarkedLines },
  { id: "bookmark-delete", title: "Xoá các dòng có bookmark", category: "Bookmark", run: () => deleteBookmarkedLines(false) },
  { id: "bookmark-keep", title: "Chỉ giữ các dòng có bookmark", category: "Bookmark", run: () => deleteBookmarkedLines(true) },
  { id: "undo", title: "Hoàn tác", category: "Sửa", hint: `${MOD}Z`, run: () => undo(view) },
  { id: "redo", title: "Làm lại", category: "Sửa", hint: isMac ? `${MOD}${SHIFT}Z` : "Ctrl+Y", run: () => redo(view) },
  { id: "cut", title: "Cắt", category: "Sửa", hint: `${MOD}X`, run: cut },
  { id: "copy", title: "Sao chép", category: "Sửa", hint: `${MOD}C`, run: copy },
  { id: "paste", title: "Dán", category: "Sửa", hint: `${MOD}V`, run: paste },
  { id: "select-all", title: "Chọn tất cả", category: "Sửa", hint: `${MOD}A`, run: () => selectAll(view) },
  { id: "duplicate", title: "Nhân đôi dòng / vùng chọn", category: "Sửa", hint: `${MOD}D`, run: () => duplicate(view) },
  { id: "delete-line", title: "Xoá dòng", category: "Sửa", hint: `${MOD}${SHIFT}K`, run: () => deleteLine(view) },
  { id: "move-line-up", title: "Chuyển dòng lên", category: "Sửa", hint: `${ALT}↑`, run: () => moveLineUp(view) },
  { id: "move-line-down", title: "Chuyển dòng xuống", category: "Sửa", hint: `${ALT}↓`, run: () => moveLineDown(view) },
  { id: "copy-line-up", title: "Sao chép dòng lên trên", category: "Sửa", hint: `${SHIFT}${ALT}↑`, run: () => copyLineUp(view) },
  { id: "copy-line-down", title: "Sao chép dòng xuống dưới", category: "Sửa", hint: `${SHIFT}${ALT}↓`, run: () => copyLineDown(view) },
  { id: "join-lines", title: "Nối dòng", category: "Sửa", hint: `${MOD}J`, run: () => joinLines(view) },
  { id: "line-above", title: "Chèn dòng trống phía trên", category: "Sửa", hint: `${MOD}${SHIFT}↵`, run: () => insertLineAbove(view) },
  { id: "select-next", title: "Chọn thêm chỗ trùng tiếp theo", category: "Chọn", hint: `${MOD}${SHIFT}D`, run: () => selectNextOccurrence(view) },
  { id: "select-all-matches", title: "Chọn mọi chỗ trùng (multi-cursor)", category: "Chọn", hint: `${MOD}${SHIFT}L`, run: () => selectSelectionMatches(view) },
  { id: "cursor-above", title: "Thêm con trỏ ở dòng trên", category: "Chọn", hint: `${MOD}${ALT}↑`, run: () => addCursorVertical(view, false) },
  { id: "cursor-below", title: "Thêm con trỏ ở dòng dưới", category: "Chọn", hint: `${MOD}${ALT}↓`, run: () => addCursorVertical(view, true) },
  { id: "cursor-line-ends", title: "Con trỏ ở cuối mỗi dòng đã chọn", category: "Chọn", hint: `${SHIFT}${ALT}I`, run: () => cursorsAtLineEnds(view) },
  { id: "indent", title: "Thụt lề", category: "Sửa", hint: "Tab", run: () => indentMore(view) },
  { id: "outdent", title: "Bỏ thụt lề", category: "Sửa", hint: `${SHIFT}Tab`, run: () => indentLess(view) },
  { id: "comment", title: "Bật/tắt comment dòng", category: "Sửa", hint: `${MOD}/`, run: () => toggleComment(view) },
  { id: "block-comment", title: "Bật/tắt comment khối", category: "Sửa", hint: `${SHIFT}${ALT}A`, run: () => toggleBlockComment(view) },
  { id: "complete", title: "Gợi ý từ", category: "Sửa", hint: "Ctrl+Space", run: () => startCompletion(view) },
  { id: "toggle-autocomplete", title: "Bật/tắt tự gợi ý khi gõ", category: "Xem", run: () => toggleSetting("autocomplete") },
  { id: "toggle-brackets", title: "Bật/tắt tự đóng ngoặc", category: "Xem", run: () => toggleSetting("closeBrackets") },
  { id: "eol-crlf", title: "Chuyển xuống dòng sang Windows (CRLF)", category: "Tài liệu", run: () => setLineEnding("CRLF") },
  { id: "eol-lf", title: "Chuyển xuống dòng sang Unix / macOS (LF)", category: "Tài liệu", run: () => setLineEnding("LF") },
  { id: "eol-cr", title: "Chuyển xuống dòng sang Mac cũ (CR)", category: "Tài liệu", run: () => setLineEnding("CR") },
  { id: "copy-path", title: "Copy đường dẫn đầy đủ", category: "Clipboard", run: () => copyInfo("path") },
  { id: "copy-name", title: "Copy tên file", category: "Clipboard", run: () => copyInfo("name") },
  { id: "copy-dir", title: "Copy đường dẫn thư mục", category: "Clipboard", run: () => copyInfo("dir") },
  {
    id: "reveal", title: isMac ? "Hiện file trong Finder" : "Hiện file trong thư mục", category: "Tệp",
    run: () => (active?.path ? revealInFolder(active.path) : toast("File chưa được lưu", "warn")),
  },
  { id: "open-selection", title: "Mở file theo đường dẫn đang chọn", category: "Vùng chọn", run: openSelectionAsFile },
  { id: "open-url", title: "Mở URL đang chọn", category: "Vùng chọn", run: openSelectionAsUrl },
  { id: "search-web", title: "Tìm trên Google", category: "Vùng chọn", run: searchWeb },
  { id: "timestamp-convert", title: "Đổi Unix timestamp ↔ ngày giờ", category: "Chèn", run: convertTimestamp },
  { id: "insert-sequence", title: "Chèn dãy số 1, 2, 3… (mỗi con trỏ một số)", category: "Chèn", run: insertSequence },
  { id: "insert-timestamp", title: "Chèn Unix timestamp", category: "Chèn", run: () => insertText(String(Math.floor(Date.now() / 1000))) },
  { id: "palette", title: "Bảng lệnh", hidden: true, hint: `${MOD}${SHIFT}P`, run: () => showPalette() },
  { id: "toggle-sidebar", title: "Ẩn/hiện thanh bên", category: "Xem", hint: `${MOD}B`, run: toggleSidebar },
  { id: "toggle-wrap", title: "Bật/tắt tự xuống dòng", category: "Xem", hint: `${ALT}Z`, run: () => toggleSetting("wrap") },
  { id: "toggle-whitespace", title: "Hiện/ẩn ký tự ẩn", category: "Xem", run: () => toggleSetting("whitespace") },
  { id: "toggle-toolbar", title: "Ẩn/hiện thanh công cụ", category: "Xem", run: toggleToolbar },
  { id: "settings", title: "Cài đặt…", category: "Tệp", hint: `${MOD},`, run: () => showPrefs() },
  { id: "fullscreen", title: "Toàn màn hình", category: "Xem", hint: isMac ? "⌃⌘F" : "F11", run: toggleFullscreen },
  { id: "theme-auto", title: "Giao diện theo hệ thống", category: "Xem", run: () => setTheme("auto") },
  { id: "theme-light", title: "Giao diện sáng", category: "Xem", run: () => setTheme("light") },
  { id: "theme-dark", title: "Giao diện tối", category: "Xem", run: () => setTheme("dark") },
  { id: "font-bigger", title: "Phóng to chữ", category: "Xem", hint: `${MOD}+`, run: () => setFontSize(settings.fontSize + 1) },
  { id: "font-smaller", title: "Thu nhỏ chữ", category: "Xem", hint: `${MOD}−`, run: () => setFontSize(settings.fontSize - 1) },
  { id: "font-reset", title: "Cỡ chữ mặc định", category: "Xem", hint: `${MOD}0`, run: () => setFontSize(13) },
  { id: "encoding", title: "Bảng mã…", category: "Tài liệu", run: encodingMenu },
  { id: "line-ending", title: "Kiểu xuống dòng…", category: "Tài liệu", run: lineEndingMenu },
  { id: "language", title: "Ngôn ngữ tô màu…", category: "Tài liệu", run: languageMenu },
  ...TOOLS.map(([id, title, category]) => ({ id: `tool:${id}`, title, category, run: () => runTool(id, title) })),
  {
    id: "count", title: "Đếm từ & ký tự", category: "Văn bản",
    run: () => {
      const sel = view.state.selection.main;
      const text = sel.empty ? view.state.doc.toString() : view.state.sliceDoc(sel.from, sel.to);
      const chars = [...text].length;
      const noSpace = [...text.replace(/\s/g, "")].length;
      toast(`${sel.empty ? "Cả văn bản" : "Vùng chọn"}: ${countWords(text).toLocaleString("vi")} từ · ${chars.toLocaleString("vi")} ký tự · ${noSpace.toLocaleString("vi")} ký tự không tính khoảng trắng · ${text.split("\n").length} dòng`);
    },
  },
  { id: "insert-uuid", title: "Chèn UUID", category: "Chèn", run: () => insertText(crypto.randomUUID()) },
  {
    id: "insert-date", title: "Chèn ngày giờ", category: "Chèn",
    run: () => insertText(new Date().toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" })),
  },
  {
    id: "insert-date-long", title: "Chèn ngày giờ dạng dài", category: "Chèn",
    run: () => insertText(new Date().toLocaleString("vi-VN", { dateStyle: "full", timeStyle: "medium" })),
  },
  { id: "insert-iso-date", title: "Chèn thời gian ISO 8601", category: "Chèn", run: () => insertText(new Date().toISOString()) },
];
for (let i = 1; i <= 9; i++) {
  commands.push({ id: `tab-${i}`, title: `Tab ${i}`, hidden: true, run: () => tabs[i === 9 ? tabs.length - 1 : i - 1] && activateTab(tabs[i === 9 ? tabs.length - 1 : i - 1]) });
}
const byId = new Map(commands.map((c) => [c.id, c]));

export function runCommand(id: string) {
  const cmd = byId.get(id);
  if (cmd) void cmd.run();
}

export function showPalette() {
  openPalette(
    commands.filter((c) => !c.hidden).map((c) => ({ category: c.category ? `${c.category}:` : undefined, label: c.title, hint: c.hint, run: c.run as () => void })),
    "Gõ tên lệnh… (gõ không dấu cũng được)",
    afterPalette,
  );
}

type Toggle = "wrap" | "whitespace" | "autocomplete" | "closeBrackets";
const TOGGLE_LABEL: Record<Toggle, string> = {
  wrap: "Tự xuống dòng", whitespace: "Hiện ký tự ẩn", autocomplete: "Tự gợi ý khi gõ", closeBrackets: "Tự đóng ngoặc",
};

function toggleSetting(key: Toggle) {
  settings[key] = !settings[key];
  const effect = {
    wrap: () => wrapConf.reconfigure(wrapExtension(settings.wrap)),
    whitespace: () => whitespaceConf.reconfigure(whitespaceExtension(settings.whitespace)),
    autocomplete: () => autocompleteConf.reconfigure(autocompleteExtension(settings.autocomplete)),
    closeBrackets: () => bracketsConf.reconfigure(bracketsExtension(settings.closeBrackets)),
  }[key]();
  view.dispatch({ effects: effect });
  if (key === "autocomplete" || key === "closeBrackets") toast(`${TOGGLE_LABEL[key]}: ${settings[key] ? "bật" : "tắt"}`);
  renderStatus();
  scheduleSession();
}

// ---------------------------------------------------------------- menu chuột phải

function cmd(id: string, label?: string, hint?: string): MenuItem {
  const c = byId.get(id)!;
  return { label: label ?? c.title, hint: hint ?? c.hint, run: c.run };
}

function tools(...ids: string[]): MenuItem[] {
  return ids.map((id) => (id === "-" ? { sep: true } : cmd(`tool:${id}`)));
}

const SEP: MenuItem = { sep: true };

// ---- các menu con dùng chung cho menu chuột phải và thanh menu

const insertMenu = (): MenuItem[] => [
  cmd("insert-date", "Ngày giờ (ngắn)"), cmd("insert-date-long", "Ngày giờ (dài)"), cmd("insert-iso-date", "Thời gian ISO 8601"),
  cmd("insert-timestamp", "Unix timestamp"), cmd("insert-uuid", "UUID"), SEP,
  cmd("insert-sequence", "Dãy số 1, 2, 3… theo con trỏ"), cmd("timestamp-convert", "Đổi timestamp ↔ ngày giờ"),
];

const clipboardMenu = (): MenuItem[] => {
  const hasPath = !!active?.path;
  return [{ ...cmd("copy-path"), disabled: !hasPath }, cmd("copy-name"), { ...cmd("copy-dir"), disabled: !hasPath }];
};

const caseMenu = (): MenuItem[] => [
  cmd("tool:upper", undefined, `${MOD}${SHIFT}U`), cmd("tool:lower", undefined, `${MOD}U`),
  cmd("tool:title", undefined, isMac ? "⌃U" : "Alt+U"), cmd("tool:title_blend", undefined, isMac ? "⌃⇧U" : "Alt+Shift+U"),
  cmd("tool:sentence", undefined, isMac ? "⌃⌥U" : "Ctrl+Alt+U"),
  cmd("tool:sentence_blend", undefined, isMac ? "⌃⌥⇧U" : "Ctrl+Alt+Shift+U"),
  ...tools("invert", "random", "-", "camel", "pascal", "snake", "kebab", "constant"),
];

const lineMenu = (): MenuItem[] => [
  cmd("duplicate"), cmd("delete-line"), cmd("join-lines"), cmd("move-line-up"), cmd("move-line-down"),
  cmd("copy-line-up"), cmd("copy-line-down"), cmd("line-above"), SEP,
  ...tools("sort_asc", "sort_desc", "sort_asc_cs", "sort_desc_cs", "sort_num_asc", "sort_num_desc", "sort_len_asc",
    "sort_len_desc", "-", "reverse", "shuffle", "unique", "unique_consecutive", "remove_empty"),
];

const autoMenu = (): MenuItem[] => [
  cmd("complete"),
  { label: "Tự gợi ý khi gõ", checked: settings.autocomplete, run: () => toggleSetting("autocomplete") },
  { label: "Tự đóng ngoặc, dấu nháy", checked: settings.closeBrackets, run: () => toggleSetting("closeBrackets") },
];

const eolMenu = (): MenuItem[] => [
  { label: "Windows (CRLF)", checked: active?.lineEnding === "CRLF", run: () => setLineEnding("CRLF") },
  { label: "Unix / macOS (LF)", checked: active?.lineEnding === "LF", run: () => setLineEnding("LF") },
  { label: "Mac cũ (CR)", checked: active?.lineEnding === "CR", run: () => setLineEnding("CR") },
];

const whitespaceMenu = (): MenuItem[] =>
  tools("trim_trailing", "trim_leading", "trim_both", "-", "eol_to_space", "remove_empty", "-", "tabs_to_spaces",
    "spaces_to_tabs_leading", "spaces_to_tabs_all");

const multiMenu = (): MenuItem[] => [cmd("select-next"), cmd("select-all-matches"), cmd("cursor-above"), cmd("cursor-below"), cmd("cursor-line-ends")];
const vnMenu = (): MenuItem[] => tools("nfc", "nfd", "-", "remove_diacritics", "slug");
const encodeMenu = (): MenuItem[] =>
  tools("base64_encode", "base64_decode", "url_encode", "url_decode", "html_encode", "html_decode", "-", "md5", "sha1", "sha256");
const jsonMenu = (): MenuItem[] => tools("json_format", "json_minify");

const selectionMenu = (): MenuItem[] => {
  const st = view.state;
  return [
    cmd("open-selection"), cmd("open-url"), cmd("search-web"), SEP,
    { ...cmd("find-selected"), disabled: st.selection.main.empty && !st.wordAt(st.selection.main.head) },
    { ...cmd("reveal"), disabled: !active?.path },
  ];
};

const bookmarkMenu = (): MenuItem[] => [
  cmd("bookmark-toggle"), cmd("bookmark-next"), cmd("bookmark-prev"), SEP,
  cmd("bookmark-copy"), cmd("bookmark-delete"), cmd("bookmark-keep"), cmd("bookmark-clear"),
];

function editorContextMenu(x: number, y: number) {
  showContextMenu(x, y, [
    cmd("cut"), cmd("copy"), cmd("paste"), cmd("select-all"), SEP,
    cmd("undo"), cmd("redo"), SEP,
    { label: "Chèn", submenu: insertMenu() },
    { label: "Sao chép vào clipboard", submenu: clipboardMenu() },
    { label: "Thụt lề", submenu: [cmd("indent"), cmd("outdent")] },
    { label: "Đổi kiểu chữ", submenu: caseMenu() },
    { label: "Thao tác dòng", submenu: lineMenu() },
    { label: "Comment", submenu: [cmd("comment"), cmd("block-comment")] },
    { label: "Tự gợi ý", submenu: autoMenu() },
    { label: "Chuyển kiểu xuống dòng", submenu: eolMenu() },
    { label: "Khoảng trắng", submenu: whitespaceMenu() },
    { label: "Chọn nhiều", submenu: multiMenu() },
    SEP,
    { label: "Tiếng Việt", submenu: vnMenu() },
    { label: "Mã hoá", submenu: encodeMenu() },
    { label: "JSON", submenu: jsonMenu() },
    { label: "Trên vùng chọn", submenu: selectionMenu() },
    SEP,
    cmd("find"), cmd("replace"),
    { label: "Bookmark", submenu: bookmarkMenu() },
    cmd("count"),
  ]);
}

view.dom.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
  if (pos !== null && !view.state.selection.ranges.some((r) => r.from <= pos && pos <= r.to)) {
    view.dispatch({ selection: EditorSelection.cursor(pos) });
  }
  view.focus();
  editorContextMenu(e.clientX, e.clientY);
});

// ---- thanh menu (Windows / Linux; macOS dùng thanh menu hệ thống)

/** Các menu trên thanh menu; dựng lại mỗi lần mở để dấu ✓ và mục bị mờ luôn đúng. */
export function menubarMenus(): { label: string; items: () => MenuItem[] }[] {
  return [
    {
      label: "Tệp", items: () => [
        cmd("new"), cmd("open"), cmd("open-folder"), { ...cmd("close-folder"), disabled: !settings.folder }, cmd("quick-open"),
        {
          label: "Mở gần đây", disabled: !settings.recent.length,
          submenu: settings.recent.slice(0, 15).map((p) => ({ label: basename(p), hint: dirname(p), run: () => openPath(p) })),
        },
        SEP, cmd("save"), cmd("save-as"), cmd("save-all"), SEP,
        { ...cmd("reveal"), disabled: !active?.path },
        { label: "Sao chép vào clipboard", submenu: clipboardMenu() },
        SEP, cmd("close-tab"), cmd("close-others"), SEP,
        { label: "Thoát", hint: isWindows ? "Alt+F4" : undefined, run: closeWindow },
      ],
    },
    {
      label: "Sửa", items: () => [
        cmd("undo"), cmd("redo"), SEP, cmd("cut"), cmd("copy"), cmd("paste"), cmd("select-all"), SEP,
        cmd("duplicate"), cmd("delete-line"), cmd("join-lines"), cmd("move-line-up"), cmd("move-line-down"), SEP,
        cmd("comment"), cmd("block-comment"), cmd("indent"), cmd("outdent"), SEP,
        { label: "Chèn", submenu: insertMenu() },
        { label: "Đổi kiểu chữ", submenu: caseMenu() },
        { label: "Thao tác dòng", submenu: lineMenu() },
        { label: "Khoảng trắng", submenu: whitespaceMenu() },
        { label: "Chọn nhiều", submenu: multiMenu() },
        { label: "Tự gợi ý", submenu: autoMenu() },
      ],
    },
    {
      label: "Tìm", items: () => [
        cmd("find"), cmd("replace"), cmd("find-in-files"), cmd("mark"), SEP,
        cmd("find-next"), cmd("find-prev"), cmd("find-selected"), cmd("find-selected-prev"), SEP,
        cmd("result-next"), cmd("result-prev"), SEP,
        cmd("mark-clear"), cmd("mark-copy"), SEP,
        cmd("goto-line"),
        { label: "Bookmark", submenu: bookmarkMenu() },
      ],
    },
    {
      label: "Xem", items: () => [
        cmd("palette"), SEP,
        { label: "Thanh bên", hint: `${MOD}B`, checked: settings.sidebar, run: toggleSidebar },
        { label: "Thanh công cụ", checked: settings.toolbar, run: toggleToolbar },
        { label: "Tự xuống dòng", hint: `${ALT}Z`, checked: settings.wrap, run: () => toggleSetting("wrap") },
        { label: "Hiện ký tự ẩn", checked: settings.whitespace, run: () => toggleSetting("whitespace") },
        SEP,
        {
          label: "Giao diện", submenu: [
            { label: "Theo hệ thống", checked: settings.theme === "auto", run: () => setTheme("auto") },
            { label: "Sáng", checked: settings.theme === "light", run: () => setTheme("light") },
            { label: "Tối", checked: settings.theme === "dark", run: () => setTheme("dark") },
          ],
        },
        cmd("font-bigger"), cmd("font-smaller"), cmd("font-reset"), SEP,
        cmd("next-tab"), cmd("prev-tab"), SEP,
        { label: "Toàn màn hình", hint: "F11", run: toggleFullscreen },
        SEP,
        cmd("settings"),
      ],
    },
    {
      label: "Tài liệu", items: () => [
        cmd("encoding", "Bảng mã…"),
        { label: "Kiểu xuống dòng khi lưu", submenu: eolMenu() },
        cmd("language", "Ngôn ngữ tô màu…"), SEP,
        cmd("count"),
      ],
    },
    {
      label: "Công cụ", items: () => [
        { label: "Tiếng Việt", submenu: vnMenu() },
        { label: "Mã hoá", submenu: encodeMenu() },
        { label: "JSON", submenu: jsonMenu() },
        { label: "Trên vùng chọn", submenu: selectionMenu() },
        SEP, cmd("timestamp-convert"), cmd("insert-uuid"), cmd("insert-sequence"),
        SEP, cmd("settings"),
      ],
    },
    {
      label: "Trợ giúp", items: () => [
        { label: "Tất cả lệnh và phím tắt", hint: `${MOD}${SHIFT}P`, run: showPalette },
        { label: "Mã nguồn trên GitHub", run: () => openUrl("https://github.com/BoxiBoxi/RustNotepad") },
        SEP,
        { label: "Giới thiệu RustNotepad", run: () => toast("RustNotepad 0.1 · Tauri 2 + CodeMirror 6 · icon Lucide (ISC)") },
      ],
    },
  ];
}

export function applySettings() {
  const root = document.documentElement;
  if (settings.theme === "auto") delete root.dataset.theme;
  else root.dataset.theme = settings.theme;
  root.style.setProperty("--font-size", `${settings.fontSize}px`);
  root.style.setProperty("--ui-size", `${settings.uiFontSize}px`);
  if (settings.editorFont) root.style.setProperty("--editor-font", settings.editorFont);
  else root.style.removeProperty("--editor-font");
  applyAccent(settings.accent);
  document.body.classList.toggle("no-sidebar", !settings.sidebar);
  document.body.classList.toggle("no-toolbar", !settings.toolbar);
}

const ACCENT_VARS = ["--accent", "--accent-soft", "--sel", "--mark", "--mark-b"];

/** Màu nhấn tuỳ chọn; null = màu cam mặc định (lấy từ CSS, có bản sáng/tối riêng). */
function applyAccent(color: string | null) {
  const root = document.documentElement;
  if (!color || color.toLowerCase() === DEFAULT_ACCENT) {
    ACCENT_VARS.forEach((v) => root.style.removeProperty(v));
    return;
  }
  const n = parseInt(color.slice(1), 16);
  const rgb = `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  root.style.setProperty("--accent", color);
  root.style.setProperty("--accent-soft", `rgba(${rgb}, 0.12)`);
  root.style.setProperty("--sel", `rgba(${rgb}, 0.3)`);
  root.style.setProperty("--mark", `rgba(${rgb}, 0.15)`);
  root.style.setProperty("--mark-b", `rgba(${rgb}, 0.6)`);
}

// ---------------------------------------------------------------- thanh công cụ

interface ToolbarDef {
  id: string;
  item: Exclude<ToolbarItem, "sep">;
  /** bắt đầu một nhóm mới (vẽ vạch ngăn phía trước) */
  group?: boolean;
}

function toolbarDefs(): ToolbarDef[] {
  const b = (id: string, icon: ToolbarDef["item"]["icon"], cmdId: string, group = false): ToolbarDef => {
    const c = byId.get(cmdId)!;
    return { id, group, item: { icon, title: c.title, hint: c.hint, run: c.run } };
  };
  const m = (id: string, icon: ToolbarDef["item"]["icon"], title: string, menu: () => MenuItem[], group = false): ToolbarDef => ({
    id, group, item: { icon, title, menu },
  });
  return [
    b("new", "filePlus", "new"),
    b("open", "folderOpen", "open"),
    b("save", "save", "save"),
    b("save-all", "saveAll", "save-all"),
    b("undo", "undo", "undo", true),
    b("redo", "redo", "redo"),
    b("cut", "scissors", "cut", true),
    b("copy", "copy", "copy"),
    b("paste", "paste", "paste"),
    b("duplicate", "copyPlus", "duplicate"),
    b("find", "search", "find", true),
    b("replace", "replace", "replace"),
    b("find-in-files", "folderSearch", "find-in-files"),
    b("bookmark", "bookmark", "bookmark-toggle"),
    { id: "wrap", group: true, item: { icon: "wrap", title: "Tự xuống dòng", hint: `${ALT}Z`, run: () => toggleSetting("wrap"), active: () => settings.wrap } },
    { id: "whitespace", item: { icon: "pilcrow", title: "Hiện ký tự ẩn", run: () => toggleSetting("whitespace"), active: () => settings.whitespace } },
    b("comment", "comment", "comment"),
    m("case", "caseSensitive", "Đổi kiểu chữ", caseMenu, true),
    m("lines", "sortAz", "Thao tác dòng", lineMenu),
    m("blank", "space", "Khoảng trắng", whitespaceMenu),
    m("insert", "calendar", "Chèn", insertMenu),
    m("vietnamese", "languages", "Tiếng Việt", vnMenu),
    m("encode", "binary", "Mã hoá", encodeMenu),
    m("json", "braces", "JSON", jsonMenu),
    b("palette", "command", "palette", true),
  ];
}

function buildToolbar() {
  const items: ToolbarItem[] = [];
  let pendingSep = false;
  for (const d of toolbarDefs()) {
    if (d.group && items.length) pendingSep = true;
    if (settings.toolbarHidden.includes(d.id)) continue;
    if (pendingSep) items.push("sep");
    pendingSep = false;
    items.push(d.item);
  }
  initToolbar(document.getElementById("toolbar")!, items, () => [
    { label: "Ẩn thanh công cụ", run: toggleToolbar },
    { label: "Tuỳ chỉnh thanh công cụ…", run: () => showPrefs("toolbar") },
  ]);
}

function toggleToolbar() {
  settings.toolbar = !settings.toolbar;
  applySettings();
  scheduleSession();
  if (!settings.toolbar) toast("Đã ẩn thanh công cụ. Bật lại ở menu Xem › Thanh công cụ, hoặc trong Cài đặt.");
}

// ---------------------------------------------------------------- cài đặt

function showPrefs(page?: string) {
  const values = settings as unknown as PrefsValues;
  openPrefs(
    {
      values,
      toolbarEntries: toolbarDefs().map((d) => ({ id: d.id, title: d.item.title, icon: d.item.icon })),
      changed: (key) => {
        if (key === "wrap" || key === "whitespace" || key === "autocomplete" || key === "closeBrackets") {
          // toggleSetting đảo giá trị, nên đảo lại trước khi gọi
          settings[key] = !settings[key];
          toggleSetting(key);
          return;
        }
        if (key === "toolbarHidden") buildToolbar();
        applySettings();
        if (key === "fontSize") view.requestMeasure();
        scheduleSession();
      },
      reset: () => {
        Object.assign(settings, JSON.parse(JSON.stringify(DEFAULTS)));
        applySettings();
        buildToolbar();
        view.dispatch({
          effects: [
            wrapConf.reconfigure(wrapExtension(settings.wrap)),
            whitespaceConf.reconfigure(whitespaceExtension(settings.whitespace)),
            autocompleteConf.reconfigure(autocompleteExtension(settings.autocomplete)),
            bracketsConf.reconfigure(bracketsExtension(settings.closeBrackets)),
          ],
        });
        view.requestMeasure();
        renderStatus();
        scheduleSession();
      },
    },
    page,
  );
}

export function initChrome() {
  buildToolbar();
}

// ---------------------------------------------------------------- rendering

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderAll();
  });
}

function renderAll() {
  renderTabs();
  renderStatus();
  const t = active;
  if (!t) return;
  const title = `${isDirty(t) ? "● " : ""}${t.name}`;
  void setWindowTitle(`${title} — RustNotepad`);
  el.title.replaceChildren();
  const b = document.createElement("b");
  b.textContent = title;
  el.title.append(b);
  if (t.path) el.title.append(` — ${dirname(t.path)}`);
}

function renderTabs() {
  const make = (t: Tab, kind: "tab" | "row") => {
    const node = document.createElement("div");
    node.className = (kind === "tab" ? "tab" : "row") + (t === active ? " on" : "") + (isDirty(t) ? " dirty" : "");
    node.title = t.path ?? t.name;
    node.append(fileBadge(t.name));
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = t.name;
    node.append(name);
    const close = document.createElement("button");
    close.className = "close";
    close.title = "Đóng";
    close.onclick = (e) => {
      e.stopPropagation();
      void closeTab(t);
    };
    node.append(close);
    node.onmousedown = (e) => {
      if (e.button === 1) {
        e.preventDefault();
        void closeTab(t);
      }
    };
    node.onclick = () => activateTab(t);
    return node;
  };
  const plus = document.createElement("button");
  plus.className = "plus";
  plus.title = `Tab mới (${MOD}N)`;
  plus.textContent = "+";
  plus.onclick = () => addTab({ doc: "" });
  el.tabs.replaceChildren(...tabs.map((t) => make(t, "tab")), plus);
  el.tabs.querySelector(".tab.on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  el.openList.replaceChildren(...tabs.map((t) => make(t, "row")));
}

let wordCount: number | null = null;
let wordTimer = 0;
function scheduleWordCount() {
  clearTimeout(wordTimer);
  wordTimer = window.setTimeout(() => {
    const doc = view.state.doc;
    wordCount = doc.length > 3_000_000 ? null : countWords(doc.toString());
    renderStatus();
  }, 300);
}

function statusItem(text: string, onClick?: () => void, title?: string) {
  const node = document.createElement(onClick ? "button" : "span");
  node.textContent = text;
  if (title) node.title = title;
  if (onClick) node.addEventListener("click", onClick);
  return node;
}

function renderStatus() {
  refreshToolbar();
  const t = active;
  if (!t) return;
  const st = view.state;
  const sel = st.selection.main;
  const line = st.doc.lineAt(sel.head);
  const parts: HTMLElement[] = [];
  const sb = statusItem("", toggleSidebar, `Ẩn/hiện thanh bên (${MOD}B)`);
  sb.className = "icon sidebar-toggle";
  parts.push(sb);
  parts.push(statusItem(`Dòng ${line.number}, Cột ${sel.head - line.from + 1}`, () => gotoLine(view), "Đi tới dòng"));
  if (st.selection.ranges.length > 1) parts.push(statusItem(`${st.selection.ranges.length} con trỏ`));
  else if (!sel.empty) {
    const lines = st.doc.lineAt(sel.to).number - st.doc.lineAt(sel.from).number + 1;
    parts.push(statusItem(`Đã chọn ${sel.to - sel.from} ký tự${lines > 1 ? `, ${lines} dòng` : ""}`));
    const n = countSelectionMatches(st);
    if (n > 1) parts.push(statusItem(`${n} chỗ trùng`, () => selectSelectionMatches(view), `Chọn cả ${n} chỗ (${MOD}${SHIFT}L)`));
  }
  const grow = document.createElement("span");
  grow.className = "grow";
  parts.push(grow);
  if (settings.wrap) parts.push(statusItem("Tự xuống dòng", () => toggleSetting("wrap"), `Tắt tự xuống dòng (${ALT}Z)`));
  if (wordCount !== null) parts.push(statusItem(`${wordCount.toLocaleString("vi")} từ`, () => runCommand("count"), "Đếm từ & ký tự"));
  const enc = ENCODINGS.find(([l]) => l.toLowerCase() === t.encoding.toLowerCase())?.[1].split(" · ")[0] ?? t.encoding;
  parts.push(statusItem(enc + (t.bom ? " BOM" : ""), encodingMenu, "Bảng mã"));
  parts.push(statusItem(t.lineEnding, lineEndingMenu, "Kiểu xuống dòng"));
  parts.push(statusItem(t.language ?? "Văn bản", languageMenu, "Ngôn ngữ tô màu"));
  const saved = statusItem("● Phiên đã lưu");
  saved.className = "session";
  saved.title = "Tab và nội dung chưa lưu được giữ lại khi tắt app";
  parts.push(saved);
  el.status.replaceChildren(...parts);
}

onEditorUpdate((u: ViewUpdate) => {
  if (!active) return;
  active.state = u.state;
  if (u.docChanged) {
    onDocChanged(u.changes);
    scheduleRender();
    scheduleSession();
    scheduleWordCount();
  } else if (u.selectionSet) renderStatus();
});

// ---------------------------------------------------------------- session

interface SessionTab {
  path: string | null;
  name: string;
  content?: string;
  encoding: string;
  bom: boolean;
  lineEnding: LineEnding;
  language: string | null;
  meta: boolean;
  anchor: number;
  head: number;
}

interface Session {
  version: 1;
  tabs: SessionTab[];
  active: number;
  settings: typeof settings;
}

function snapshot(): Session {
  const kept = tabs.filter((t) => t.path || t.state.doc.length > 0);
  return {
    version: 1,
    active: Math.max(0, active ? kept.indexOf(active) : 0),
    settings,
    tabs: kept.map((t) => ({
      path: t.path,
      name: t.name,
      // chỉ lưu nội dung khi chưa lưu ra đĩa; file đã lưu thì đọc lại từ đĩa
      content: !t.path || !t.state.doc.eq(t.saved) ? t.state.doc.toString() : undefined,
      encoding: t.encoding,
      bom: t.bom,
      lineEnding: t.lineEnding,
      language: t.language,
      meta: t.metaDirty,
      anchor: t.state.selection.main.anchor,
      head: t.state.selection.main.head,
    })),
  };
}

let sessionTimer = 0;
function scheduleSession() {
  clearTimeout(sessionTimer);
  sessionTimer = window.setTimeout(() => void saveSessionNow(), 700);
}

export async function saveSessionNow() {
  clearTimeout(sessionTimer);
  try {
    await api.saveSession(JSON.stringify(snapshot()));
  } catch (e) {
    console.error("Không lưu được phiên làm việc", e);
  }
}

/** Khôi phục phiên trước. Trả về false nếu không có gì để khôi phục. */
export async function restoreSession(): Promise<boolean> {
  let s: Session;
  try {
    const raw = await api.loadSession();
    if (!raw) return false;
    s = JSON.parse(raw);
  } catch {
    return false;
  }
  Object.assign(settings, s.settings ?? {});
  settings.find = { ...defaultFindSettings(), ...(s.settings?.find ?? {}) };
  applySettings();
  for (const st of s.tabs ?? []) {
    const disk = st.path ? await api.openFile(st.path).catch(() => null) : null;
    if (st.content === undefined && !disk) continue; // file đã bị xoá và không có bản chưa lưu
    const doc = st.content ?? disk!.text;
    const tab = addTab(
      {
        doc, path: st.path, name: st.name,
        saved: disk ? textOf(disk.text) : Text.empty,
        encoding: st.encoding, bom: st.bom, lineEnding: st.lineEnding,
      },
      false,
    );
    tab.metaDirty = st.meta;
    const len = tab.state.doc.length;
    tab.state = tab.state.update({ selection: EditorSelection.single(Math.min(st.anchor, len), Math.min(st.head, len)), scrollIntoView: true }).state;
    void applyLanguage(tab, st.language ? languageByName(st.language) : languageForFile(tab.name));
  }
  if (settings.folder && (await api.pathKind(settings.folder)) === "dir") await tree.setRoot(settings.folder);
  else settings.folder = null;
  folderFilesCache = null;
  if (!tabs.length) return false;
  activateTab(tabs[Math.min(Math.max(0, s.active), tabs.length - 1)]);
  return true;
}

/** Đọc lại các tab chưa sửa sau khi file thay đổi trên đĩa (vd Thay trong thư mục). */
async function reloadFromDisk(paths: string[]) {
  const set = new Set(paths);
  let dirty = 0;
  for (const tab of tabs) {
    if (!tab.path || !set.has(tab.path)) continue;
    if (isDirty(tab)) {
      dirty++;
      continue;
    }
    try {
      const doc = await api.openFile(tab.path);
      updateTab(tab, { changes: { from: 0, to: tab.state.doc.length, insert: doc.text } });
      Object.assign(tab, { saved: tab.state.doc, encoding: doc.encoding, bom: doc.bom, lineEnding: doc.lineEnding, metaDirty: false });
    } catch (e) {
      toast(String(e), "error");
    }
  }
  renderAll();
  if (dirty) toast(`${dirty} tab đang có thay đổi chưa lưu nên không được tải lại`, "warn");
}

initFind({
  view,
  tabs: () => tabs,
  active: () => active,
  activate: (t) => activateTab(t as Tab),
  updateTab: (t, spec) => updateTab(t as Tab, spec),
  openPath: (p) => openPath(p),
  folder: () => settings.folder,
  toast,
  reloadFromDisk,
  get settings() {
    return settings.find;
  },
  saveSettings: scheduleSession,
});

export { closeFind, isFindOpen };

export function ensureTab() {
  if (!tabs.length) addTab({ doc: "" });
}

export const MENU_COMMANDS = new Set([
  "new", "open", "open-folder", "quick-open", "save", "save-as", "close-tab",
  "palette", "toggle-sidebar", "toggle-wrap", "next-tab", "prev-tab",
  "find", "replace", "find-in-files", "find-next", "find-prev", "find-selected", "goto-line", "settings",
]);

export { isMac };
