// Lõi giao diện RustNotepad: tab, lệnh, thanh trạng thái, phiên làm việc.
import { EditorSelection, EditorState, Text, TransactionSpec } from "@codemirror/state";
import { appVersion, checkForUpdates, type UpdaterHost } from "./updater";
import { EditorView, ViewUpdate } from "@codemirror/view";
import { gotoLine, selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import {
  copyLineDown, copyLineUp, deleteLine, indentLess, indentMore, moveLineDown, moveLineUp, redo, selectAll,
  toggleBlockComment, toggleComment, undo,
} from "@codemirror/commands";
import { startCompletion } from "@codemirror/autocomplete";
import { foldAll, LanguageDescription, unfoldAll } from "@codemirror/language";
import { api, ENCODINGS, isTauri, LineEnding, OpenedDoc } from "./api";
import {
  autocompleteConf, autocompleteExtension, bracketsConf, bracketsExtension, createState, languageByName,
  loadOptional, minimapConf, minimapExtension, vimConf, vimExtension,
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
import type { CompareSide } from "./compare";

// khung So sánh (kèm @codemirror/merge) chỉ nạp khi dùng lần đầu
let compareMod: typeof import("./compare") | null = null;
import { alignColumns, compactColumns, csvToJson, csvToMarkdown, delimiterFor } from "./csv";
import { askText } from "./ask";
import { DEFAULT_DATE_FORMAT, formatDate } from "./datefmt";
import { evaluate, formatNumber, numbersIn } from "./calc";
import { expandSelection, shrinkSelection } from "./editing";
import { initPreview, isPreviewOn, previewKind, refreshPreview, schedulePreview, togglePreview } from "./preview";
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
import { lang, LANGUAGES, Lang, setLang, t, translateError } from "./i18n";

const LOCALE = lang === "vi" ? "vi-VN" : undefined;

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
  /** Tự tải lại tab khi file bị sửa bên ngoài */
  autoReload: true,
  vim: false,
  minimap: false,
  find: defaultFindSettings(),
  /** Thanh công cụ: bật mặc định. Trên macOS là bản gọn nằm trên hàng tiêu đề. */
  toolbar: true,
  menubar: true,
  toolbarHidden: [] as string[],
  accent: null as string | null,
  editorFont: null as string | null,
  uiFontSize: 13,
  /** Tự kiểm tra bản mới lúc mở app (chỉ bản tải từ GitHub) */
  autoUpdate: true,
  /** Mẫu của lệnh "Chèn ngày giờ theo định dạng riêng" */
  dateFormat: DEFAULT_DATE_FORMAT,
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
/** Số tab đã có file trên đĩa mà đang có thay đổi chưa lưu */
export const unsavedCount = () => tabs.filter((x) => x.path && isDirty(x)).length;

let toastTimer = 0;
export function toast(message: string, kind: "info" | "warn" | "error" = "info") {
  el.toast.textContent = translateError(message);
  el.toast.className = kind;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.toast.hidden = true), kind === "error" ? 6000 : 3200);
}

export const updaterHost: UpdaterHost = {
  toast,
  unsavedCount: () => unsavedCount(),
  saveSession: () => saveSessionNow(),
};

function untitledName() {
  for (let n = 1; ; n++) {
    const name = t("Chưa đặt tên {0}", n);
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

/** Vim / minimap đang bật mà chưa nạp: nạp xong thì cấu hình lại editor đang hiển thị. */
function ensureOptional() {
  void loadOptional(settings).then((loaded) => {
    if (!loaded) return;
    view.dispatch({
      effects: [vimConf.reconfigure(vimExtension(settings.vim)), minimapConf.reconfigure(minimapExtension(settings.minimap))],
    });
  });
}

function activateTab(tab: Tab) {
  const switching = active !== tab;
  if (active && active !== tab) active.scrollTop = view.scrollDOM.scrollTop;
  active = tab;
  view.setState(tab.state);
  view.dispatch({
    effects: [
      wrapConf.reconfigure(wrapExtension(settings.wrap)),
      whitespaceConf.reconfigure(whitespaceExtension(settings.whitespace)),
      autocompleteConf.reconfigure(autocompleteExtension(settings.autocomplete)),
      bracketsConf.reconfigure(bracketsExtension(settings.closeBrackets)),
      vimConf.reconfigure(vimExtension(settings.vim)),
      minimapConf.reconfigure(minimapExtension(settings.minimap)),
    ],
  });
  ensureOptional();
  onTabSwitched();
  refreshPreview();
  if (switching) compareMod?.closeCompare(); // so sánh gắn với tab cũ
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
  if (tab === active) refreshPreview();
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
      toast(t("Một số byte không đọc được theo bảng mã {0}. Thử \"Mở lại với bảng mã…\" ở thanh trạng thái.", doc.encoding), "warn");
    }
    addRecent(path);
    scheduleSession();
    void rememberStamps([path]);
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

/** Tab vừa đóng, để "Mở lại tab vừa đóng" (Ctrl+Shift+T). File đã lưu nhớ đường dẫn, tab chưa lưu nhớ nội dung. */
const closedTabs: { path: string | null; name: string; doc: string }[] = [];

async function closeTab(tab: Tab | null = active): Promise<boolean> {
  if (!tab) return false;
  if (isDirty(tab) && (tab.path || tab.state.doc.length > 0)) {
    const ok = await confirmDialog(t("\"{0}\" có thay đổi chưa lưu. Đóng và bỏ các thay đổi này?", tab.name), t("Đóng, bỏ thay đổi"));
    if (!ok) return false;
  }
  // tab trống chưa lưu thì không cần nhớ
  if (tab.path || tab.state.doc.length > 0) {
    closedTabs.push({ path: tab.path, name: tab.name, doc: tab.path ? "" : tab.state.doc.toString() });
    if (closedTabs.length > 30) closedTabs.shift();
  }
  removeTab(tab);
  return true;
}

/** Đóng lần lượt; dừng nếu người dùng bấm Huỷ ở hộp hỏi lưu. */
async function closeMany(list: Tab[]) {
  for (const tb of list) if (tabs.includes(tb) && !(await closeTab(tb))) return;
}

const closeOthers = (keep: Tab | null = active) => closeMany(tabs.filter((x) => x !== keep));
const closeLeft = (of: Tab | null = active) => (of ? closeMany(tabs.slice(0, tabs.indexOf(of))) : undefined);
const closeRight = (of: Tab | null = active) => (of ? closeMany(tabs.slice(tabs.indexOf(of) + 1)) : undefined);
const closeSaved = () => closeMany(tabs.filter((x) => !isDirty(x)));
const closeAll = () => closeMany([...tabs]);

async function reopenClosed() {
  const last = closedTabs.pop();
  if (!last) return toast(t("Không còn tab nào vừa đóng"), "warn");
  if (last.path) {
    const tab = await openPath(last.path);
    if (!tab) closedTabs.length = 0; // file đã mất: thông báo lỗi đã hiện
    return;
  }
  addTab({ doc: last.doc, name: last.name, saved: Text.empty });
}

/** Mở bản sao nội dung tab thành một tab mới chưa lưu. */
function duplicateTab(tab: Tab | null = active) {
  if (!tab) return;
  const dot = tab.name.lastIndexOf(".");
  const name = dot > 0 ? `${tab.name.slice(0, dot)} (${t("bản sao")})${tab.name.slice(dot)}` : `${tab.name} (${t("bản sao")})`;
  const copy = addTab({ doc: tab.state.doc.toString(), name, saved: Text.empty, encoding: tab.encoding, bom: tab.bom, lineEnding: tab.lineEnding });
  void applyLanguage(copy, tab.language ? languageByName(tab.language) : languageForFile(name));
}

/** Đổi tên tab; file đã lưu thì đổi tên luôn trên đĩa. */
async function renameTab(tab: Tab | null = active) {
  if (!tab) return;
  const name = (await askText(t("Đổi tên"), { initial: tab.name }))?.trim();
  if (!name || name === tab.name || !tabs.includes(tab)) return;
  if (tab.path) {
    try {
      const path = await api.renameFile(tab.path, name);
      tab.path = path;
      await rememberStamps([path]);
    } catch (e) {
      return toast(translateError(String(e)), "error");
    }
  }
  tab.name = name;
  void applyLanguage(tab, languageForFile(name) ?? languageByName(tab.language ?? ""));
  if (tab === active) tree.setActive(tab.path);
  void tree.refresh();
  renderAll();
  scheduleSession();
}

/** Menu chuột phải trên một tab (mẫu theo menu tab của File Explorer trên Windows 11). */
function tabMenu(tab: Tab): MenuItem[] {
  const i = tabs.indexOf(tab);
  const noPath = !tab.path;
  return [
    { label: t("Tab mới"), icon: "plus", hint: `${MOD}N`, run: () => addTab({ doc: "" }) },
    { label: t("Nhân bản tab"), icon: "copy", run: () => duplicateTab(tab) },
    { label: t("Đổi tên…"), icon: "pencil", run: () => renameTab(tab) },
    { label: t("Mở trong terminal"), icon: "terminal", disabled: noPath, run: () => api.openTerminal(dirname(tab.path!)).catch((e) => toast(translateError(String(e)), "error")) },
    { label: isMac ? t("Hiện file trong Finder") : t("Hiện file trong thư mục"), icon: "folderOpen", disabled: noPath, run: () => revealInFolder(tab.path!) },
    {
      label: t("Copy đường dẫn đầy đủ"), icon: "clipboardCopy", disabled: noPath,
      run: async () => {
        await clipboardWrite(tab.path!);
        toast(t("Đã copy: {0}", tab.path!));
      },
    },
    { sep: true },
    { label: t("Đóng các tab khác"), disabled: tabs.length < 2, run: () => closeOthers(tab) },
    { label: t("Đóng các tab bên trái"), disabled: i <= 0, run: () => closeLeft(tab) },
    { label: t("Đóng các tab bên phải"), disabled: i >= tabs.length - 1, run: () => closeRight(tab) },
    { label: t("Đóng các tab đã lưu"), disabled: !tabs.some((x) => !isDirty(x)), run: closeSaved },
    { label: t("Đóng tất cả"), run: closeAll },
    { label: t("Đóng tab"), icon: "x", hint: `${MOD}W`, run: () => closeTab(tab) },
    { sep: true },
    { label: t("Mở lại tab vừa đóng"), icon: "reopen", hint: `${MOD}${SHIFT}T`, disabled: !closedTabs.length, run: reopenClosed },
  ];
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
    await rememberStamps([tab.path]);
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
  if (isDirty(tab) && !(await confirmDialog(t("Mở lại sẽ bỏ các thay đổi chưa lưu. Tiếp tục?"), t("Mở lại")))) return;
  try {
    const doc = await api.reopenWithEncoding(tab.path, encoding);
    updateTab(tab, { changes: { from: 0, to: tab.state.doc.length, insert: doc.text } });
    Object.assign(tab, { saved: tab.state.doc, encoding: doc.encoding, bom: doc.bom, lineEnding: doc.lineEnding, metaDirty: false });
    renderAll();
    if (doc.hadErrors) toast(t("Vẫn có byte không đọc được theo {0}", doc.encoding), "warn");
  } catch (e) {
    toast(String(e), "error");
  }
}

// ---------------------------------------------------------------- text tools (Rust)

const TOOLS: [id: string, title: string, category: string][] = [
  ["sort_asc", t("Sắp xếp dòng A → Z"), t("Dòng")],
  ["sort_desc", t("Sắp xếp dòng Z → A"), t("Dòng")],
  ["sort_asc_cs", t("Sắp xếp A → Z (phân biệt hoa/thường)"), t("Dòng")],
  ["sort_desc_cs", t("Sắp xếp Z → A (phân biệt hoa/thường)"), t("Dòng")],
  ["sort_num_asc", t("Sắp xếp theo số tăng dần"), t("Dòng")],
  ["sort_num_desc", t("Sắp xếp theo số giảm dần"), t("Dòng")],
  ["sort_len_asc", t("Sắp xếp theo độ dài tăng dần"), t("Dòng")],
  ["sort_len_desc", t("Sắp xếp theo độ dài giảm dần"), t("Dòng")],
  ["reverse", t("Đảo thứ tự dòng"), t("Dòng")],
  ["shuffle", t("Xáo trộn dòng"), t("Dòng")],
  ["unique", t("Xoá dòng trùng"), t("Dòng")],
  ["unique_consecutive", t("Xoá dòng trùng liền nhau"), t("Dòng")],
  ["remove_empty", t("Xoá dòng trống"), t("Dòng")],
  ["trim_trailing", t("Xoá khoảng trắng cuối dòng"), t("Khoảng trắng")],
  ["trim_leading", t("Xoá khoảng trắng đầu dòng"), t("Khoảng trắng")],
  ["trim_both", t("Xoá khoảng trắng đầu và cuối dòng"), t("Khoảng trắng")],
  ["eol_to_space", t("Nối các dòng (xuống dòng → dấu cách)"), t("Khoảng trắng")],
  ["tabs_to_spaces", t("Tab → dấu cách"), t("Khoảng trắng")],
  ["spaces_to_tabs_leading", t("Dấu cách đầu dòng → Tab"), t("Khoảng trắng")],
  ["spaces_to_tabs_all", t("Mọi dấu cách → Tab"), t("Khoảng trắng")],
  ["upper", t("CHỮ HOA"), t("Kiểu chữ")],
  ["lower", t("chữ thường"), t("Kiểu chữ")],
  ["title", t("Viết Hoa Đầu Từ"), t("Kiểu chữ")],
  ["title_blend", t("Viết Hoa Đầu Từ (giữ chữ hoa sẵn có)"), t("Kiểu chữ")],
  ["sentence", t("Viết hoa đầu câu"), t("Kiểu chữ")],
  ["sentence_blend", t("Viết hoa đầu câu (giữ chữ hoa sẵn có)"), t("Kiểu chữ")],
  ["invert", t("đẢO hOA tHƯỜNG"), t("Kiểu chữ")],
  ["random", t("hOa ThƯờNg NgẪu NhIêN"), t("Kiểu chữ")],
  ["camel", "camelCase", t("Kiểu chữ")],
  ["pascal", "PascalCase", t("Kiểu chữ")],
  ["snake", "snake_case", t("Kiểu chữ")],
  ["kebab", "kebab-case", t("Kiểu chữ")],
  ["constant", "CONSTANT_CASE", t("Kiểu chữ")],
  ["base64_encode", t("Mã hoá Base64"), t("Mã hoá")],
  ["base64_decode", t("Giải mã Base64"), t("Mã hoá")],
  ["url_encode", t("Mã hoá URL"), t("Mã hoá")],
  ["url_decode", t("Giải mã URL"), t("Mã hoá")],
  ["html_encode", t("Mã hoá HTML (< > & thành &lt; &gt; &amp;)"), t("Mã hoá")],
  ["html_decode", t("Giải mã HTML"), t("Mã hoá")],
  ["md5", t("Băm MD5"), t("Mã hoá")],
  ["sha1", t("Băm SHA-1"), t("Mã hoá")],
  ["sha256", t("Băm SHA-256"), t("Mã hoá")],
  ["nfc", t("Chuẩn hoá Unicode dựng sẵn (NFC)"), t("Tiếng Việt")],
  ["nfd", t("Chuẩn hoá Unicode tổ hợp (NFD)"), t("Tiếng Việt")],
  ["remove_diacritics", t("Bỏ dấu tiếng Việt"), t("Tiếng Việt")],
  ["slug", t("Tạo slug URL"), t("Tiếng Việt")],
  ["legacy_to_unicode", t("TCVN3 / VNI → Unicode (tự nhận)"), t("Tiếng Việt")],
  ["tcvn3_to_unicode", t("TCVN3 (ABC, font .Vn…) → Unicode"), t("Tiếng Việt")],
  ["vni_to_unicode", t("VNI-Windows (font VNI-…) → Unicode"), t("Tiếng Việt")],
  ["json_format", "Format JSON", "JSON"],
  ["json_minify", "Minify JSON", "JSON"],
  ["json_sort_keys", t("Sắp xếp key JSON A → Z"), "JSON"],
  ["json_to_yaml", "JSON → YAML", "JSON"],
  ["yaml_to_json", "YAML → JSON", "YAML"],
  ["xml_format", "Format XML", "XML"],
  ["xml_minify", "Minify XML", "XML"],
  ["json_escape", t("Escape thành chuỗi JSON"), "JSON"],
  ["json_unescape", t("Bỏ escape chuỗi JSON"), "JSON"],
  ["base64url_encode", t("Mã hoá Base64URL"), t("Mã hoá")],
  ["base64url_decode", t("Giải mã Base64URL"), t("Mã hoá")],
  ["hex_encode", t("Mã hoá Hex"), t("Mã hoá")],
  ["hex_decode", t("Giải mã Hex"), t("Mã hoá")],
  ["sha512", t("Băm SHA-512"), t("Mã hoá")],
  ["crc32", "CRC32", t("Mã hoá")],
  ["js_escape", t("Escape chuỗi JS / C (\\n \\t \\\" …)"), t("Escape")],
  ["js_unescape", t("Bỏ escape chuỗi JS / C"), t("Escape")],
  ["unicode_escape", t("Ký tự ngoài ASCII → \\uXXXX"), t("Escape")],
  ["unicode_unescape", t("\\uXXXX → ký tự"), t("Escape")],
  ["regex_escape", t("Escape cho regex"), t("Escape")],
  ["sql_escape", t("Escape dấu nháy SQL (' → '')"), t("Escape")],
  ["sql_in", t("Dòng → danh sách SQL IN (…)"), t("Dòng")],
  ["json_array", t("Dòng → mảng JSON"), t("Dòng")],
];
const toolTitle = new Map(TOOLS.map(([id, title]) => [id, title]));

/** Công cụ làm việc theo dòng: vùng chọn dở dang được mở rộng ra trọn dòng. */
const LINE_TOOLS = new Set([
  "sql_in", "json_array", "prefix", "suffix", "wrap", "join_with", "filter_keep", "filter_remove",
  "sort_asc", "sort_desc", "sort_asc_cs", "sort_desc_cs", "sort_num_asc", "sort_num_desc", "sort_len_asc",
  "sort_len_desc", "reverse", "shuffle", "unique", "unique_consecutive", "remove_empty", "trim_trailing",
  "trim_leading", "trim_both", "eol_to_space", "tabs_to_spaces", "spaces_to_tabs_leading", "spaces_to_tabs_all",
]);

const CASE_TOOLS = new Set([
  "upper", "lower", "title", "title_blend", "sentence", "sentence_blend", "invert", "random",
  "camel", "pascal", "snake", "kebab", "constant",
]);

/** Áp công cụ lên các vùng đang chọn, hoặc cả văn bản nếu không chọn gì. */
const LEGACY_REOPEN: Record<string, string> = { legacy_to_unicode: "vn-auto", tcvn3_to_unicode: "tcvn3", vni_to_unicode: "vni" };

async function runTool(tool: string, title = toolTitle.get(tool) ?? tool) {
  // File TCVN3 / VNI trên đĩa chưa ở dạng UTF-8: đọc lại byte gốc thì chính xác hơn
  // (bảng mã tự đoán, thường là Windows-1258, đã làm biến dạng một số byte)
  if (LEGACY_REOPEN[tool] && active?.path && active.encoding !== "UTF-8" && view.state.selection.main.empty && !isDirty(active)) {
    await reopenWithEncoding(LEGACY_REOPEN[tool]);
    toast(t("Đã chuyển sang Unicode. Lưu lại sẽ ghi file dạng UTF-8."));
    return;
  }
  const st = view.state;
  const doc = st.doc;
  const baseId = tool.split(":")[0];
  let picked = st.selection.ranges.filter((r) => !r.empty).map((r) => ({ from: r.from, to: r.to }));
  if (LINE_TOOLS.has(baseId)) {
    picked = picked.map((r) => {
      const first = doc.lineAt(r.from);
      let last = doc.lineAt(r.to);
      if (r.to === last.from && last.number > first.number) last = doc.line(last.number - 1);
      return { from: first.from, to: last.to };
    });
    // chọn trong một dòng thì làm trên cả văn bản (sắp xếp một dòng là vô nghĩa)
    if (picked.length === 1 && doc.lineAt(picked[0].from).number === doc.lineAt(picked[0].to).number) picked = [];
  } else if (!picked.length && CASE_TOOLS.has(baseId)) {
    // đổi kiểu chữ khi không chọn gì: chỉ áp lên từ dưới con trỏ, tránh bấm nhầm làm hỏng cả file
    picked = st.selection.ranges.map((r) => st.wordAt(r.head)).filter((w) => w !== null).map((w) => ({ from: w!.from, to: w!.to }));
    if (!picked.length) return toast(t("Hãy chọn đoạn cần đổi kiểu chữ"), "warn");
  }
  const targets = picked.length ? picked : [{ from: 0, to: doc.length }];
  try {
    const results = await Promise.all(targets.map((r) => api.transformText(tool, st.sliceDoc(r.from, r.to))));
    if (view.state !== st) {
      toast(t("Văn bản đã thay đổi trong lúc xử lý, hãy chạy lại"), "warn");
      return;
    }
    const specs = targets
      .map((r, i) => ({ ...r, insert: results[i] }))
      .filter((c) => st.sliceDoc(c.from, c.to) !== c.insert);
    if (!specs.length) return toast(t("Không có gì thay đổi"));
    const changes = st.changes(specs);
    const selection = picked.length
      ? EditorSelection.create(targets.map((r) => EditorSelection.range(changes.mapPos(r.from, -1), changes.mapPos(r.to, 1))))
      : undefined;
    view.dispatch({ changes, selection, userEvent: "input.tool", scrollIntoView: true });
    toast(t("Đã áp dụng: {0}{1}", title, picked.length ? "" : t(" (cả văn bản)")));
  } catch (e) {
    toast(String(e), "error");
  }
}
hooks.runTool = (id) => void runTool(id);
hooks.runCommand = (id) => runCommand(id);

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
  if (n === 1) toast(t("Mẹo: tạo nhiều con trỏ ({0}{1}↓ hoặc {2}+kéo chuột) rồi chèn để có 1, 2, 3…", MOD, ALT, ALT));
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
  if (failed) toast(t("Hãy chọn một Unix timestamp (vd 1766217600) hoặc một ngày giờ (vd 2026-12-20T08:00:00Z)"), "warn");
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
  if (!p) return toast(t("Hãy chọn một đường dẫn file"), "warn");
  if (!isAbsolutePath(p)) {
    const base = active?.path ? dirname(active.path) : settings.folder;
    if (!base) return toast(t("Đường dẫn tương đối: hãy lưu file hoặc mở thư mục trước"), "warn");
    p = `${base}/${p}`;
  }
  const kind = await api.pathKind(p).catch(() => "missing");
  if (kind === "file") await openPath(p);
  else if (kind === "dir") await setFolder(p);
  else toast(t("Không tìm thấy: {0}", p), "warn");
}

async function openSelectionAsUrl() {
  let url = tokenAtCursor();
  if (!url) return toast(t("Hãy chọn một URL"), "warn");
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = "https://" + url;
  try {
    await openUrl(url);
  } catch (e) {
    toast(String(e), "error");
  }
}

async function searchWeb() {
  const text = selectedText().trim();
  if (!text) return toast(t("Hãy chọn đoạn cần tìm"), "warn");
  await openUrl(`https://www.google.com/search?q=${encodeURIComponent(text)}`).catch((e) => toast(String(e), "error"));
}

async function copyInfo(kind: "path" | "name" | "dir") {
  const tb = active;
  if (!tb) return;
  const value = kind === "name" ? tb.name : tb.path ? (kind === "path" ? tb.path : dirname(tb.path)) : null;
  if (!value) return toast(t("File chưa được lưu"), "warn");
  await clipboardWrite(value);
  toast(t("Đã copy: {0}", value));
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
    toast(t("Hãy dùng {0}V để dán", MOD), "warn");
  }
}

async function copyBookmarkedLines() {
  const st = view.state;
  const lines = bookmarkLines(st).map((p) => st.doc.lineAt(p));
  if (!lines.length) return toast(t("Chưa có dòng nào được bookmark"), "warn");
  await clipboardWrite(lines.map((l) => l.text).join("\n"));
  toast(t("Đã copy {0} dòng có bookmark", lines.length));
}

function deleteBookmarkedLines(keep: boolean) {
  const st = view.state;
  const marked = new Set(bookmarkLines(st).map((p) => st.doc.lineAt(p).number));
  if (!marked.size) return toast(t("Chưa có dòng nào được bookmark"), "warn");
  const out: string[] = [];
  for (let n = 1; n <= st.doc.lines; n++) if (marked.has(n) === keep) out.push(st.doc.line(n).text);
  view.dispatch({ changes: { from: 0, to: st.doc.length, insert: out.join("\n") }, effects: clearBookmarks.of(null), userEvent: "delete" });
  toast(keep ? t("Đã giữ lại các dòng có bookmark") : t("Đã xoá {0} dòng có bookmark", marked.size));
}

function setLineEnding(le: LineEnding) {
  const tab = active;
  if (!tab || tab.lineEnding === le) return;
  tab.lineEnding = le;
  tab.metaDirty = true;
  renderAll();
  scheduleSession();
  toast(t("Khi lưu sẽ dùng xuống dòng {0}", le));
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
    category: t("Lưu với:"),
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
      category: t("Lưu với:"),
      label: tab.bom ? t("UTF-8 không BOM") : t("UTF-8 có BOM"),
      run: () => {
        tab.bom = !tab.bom;
        tab.metaDirty = true;
        renderAll();
      },
    });
  }
  if (tab.path) {
    items.push(...ENCODINGS.map(([label, title]) => ({ category: t("Mở lại với:"), label: title, run: () => reopenWithEncoding(label) })));
    items.push(
      { category: t("Mở lại với:"), label: t("TCVN3 (ABC) → Unicode"), run: () => reopenWithEncoding("tcvn3") },
      { category: t("Mở lại với:"), label: t("VNI-Windows → Unicode"), run: () => reopenWithEncoding("vni") },
    );
  }
  openPalette(items, t("Chọn bảng mã khi lưu, hoặc mở lại file với bảng mã khác…"), afterPalette);
}

function lineEndingMenu() {
  const tab = active;
  if (!tab) return;
  const opts: [LineEnding, string][] = [["LF", "LF · macOS / Linux"], ["CRLF", "CRLF · Windows"], ["CR", t("CR · Mac OS cũ")]];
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
    t("Kiểu xuống dòng khi lưu…"),
    afterPalette,
  );
}

function languageMenu() {
  const tab = active;
  if (!tab) return;
  const items: PaletteItem[] = [
    { label: t("Văn bản thường") + (tab.language ? "" : "  ✓"), run: () => applyLanguage(tab, null) },
    ...[...languageList]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((d) => ({ label: d.name + (d.name === tab.language ? "  ✓" : ""), run: () => applyLanguage(tab, d) })),
  ];
  openPalette(items, t("Chọn ngôn ngữ để tô màu cú pháp…"), afterPalette);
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
  const items: PaletteItem[] = tabs.map((tb) => ({
    category: t("Đang mở"),
    label: tb.name + (isDirty(tb) ? " ●" : ""),
    hint: tb.path ? dirname(tb.path) : "",
    run: () => activateTab(tb),
  }));
  const seen = new Set(tabs.map((tb) => tb.path));
  for (const p of settings.recent) {
    if (seen.has(p)) continue;
    seen.add(p);
    items.push({ category: t("Gần đây"), label: basename(p), hint: dirname(p), run: () => void openPath(p) });
  }
  const root = browseRoot();
  if (root) {
    if (folderFilesCache?.root !== root) folderFilesCache = { root, files: await listFolderFiles(root) };
    for (const p of folderFilesCache.files) {
      if (seen.has(p)) continue;
      items.push({ label: basename(p), hint: dirname(p).slice(root.length).replace(/^[\\/]/, "") || "·", run: () => void openPath(p) });
    }
  }
  openPalette(items, t("Gõ tên file để mở…"), afterPalette);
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
  { id: "new", title: t("Tab mới"), category: t("Tệp"), hint: `${MOD}N`, run: () => addTab({ doc: "" }) },
  { id: "open", title: t("Mở file…"), category: t("Tệp"), hint: `${MOD}O`, run: openFilesDialog },
  { id: "open-folder", title: t("Mở thư mục…"), category: t("Tệp"), hint: `${MOD}${SHIFT}O`, run: openFolderDialog },
  { id: "close-folder", title: t("Đóng thư mục"), category: t("Tệp"), run: () => setFolder(null) },
  { id: "quick-open", title: t("Đi tới file…"), category: t("Tệp"), hint: `${MOD}P`, run: quickOpen },
  { id: "save", title: t("Lưu"), category: t("Tệp"), hint: `${MOD}S`, run: () => save() },
  { id: "save-as", title: t("Lưu thành…"), category: t("Tệp"), hint: `${MOD}${SHIFT}S`, run: () => saveAs() },
  { id: "save-all", title: t("Lưu tất cả"), category: t("Tệp"), run: saveAll },
  { id: "close-tab", title: t("Đóng tab"), category: t("Tệp"), hint: `${MOD}W`, run: () => closeTab() },
  { id: "close-others", title: t("Đóng các tab khác"), category: t("Tệp"), run: () => closeOthers() },
  { id: "close-left", title: t("Đóng các tab bên trái"), category: t("Tệp"), run: () => closeLeft() },
  { id: "close-right", title: t("Đóng các tab bên phải"), category: t("Tệp"), run: () => closeRight() },
  { id: "close-saved", title: t("Đóng các tab đã lưu"), category: t("Tệp"), run: closeSaved },
  { id: "close-all", title: t("Đóng tất cả"), category: t("Tệp"), run: closeAll },
  { id: "reopen-closed", title: t("Mở lại tab vừa đóng"), category: t("Tệp"), hint: `${MOD}${SHIFT}T`, run: reopenClosed },
  { id: "duplicate-tab", title: t("Nhân bản tab"), category: t("Tệp"), run: () => duplicateTab() },
  { id: "rename-tab", title: t("Đổi tên…"), category: t("Tệp"), run: () => renameTab() },
  { id: "next-tab", title: t("Tab sau"), category: "Tab", hint: "Ctrl+Tab", run: () => cycleTab(1) },
  { id: "prev-tab", title: t("Tab trước"), category: "Tab", hint: `Ctrl+${SHIFT}Tab`, run: () => cycleTab(-1) },
  { id: "find", title: t("Tìm…"), category: t("Tìm"), hint: `${MOD}F`, run: () => openFind("find") },
  { id: "replace", title: t("Thay thế…"), category: t("Tìm"), hint: isMac ? `${MOD}${ALT}F` : "Ctrl+H", run: () => openFind("replace") },
  { id: "find-in-files", title: t("Tìm trong thư mục…"), category: t("Tìm"), hint: `${MOD}${SHIFT}F`, run: () => openFind("files") },
  { id: "mark", title: t("Đánh dấu (Mark)…"), category: t("Tìm"), hint: isMac ? undefined : "Ctrl+M", run: () => openFind("mark") },
  { id: "find-next", title: t("Tìm tiếp"), category: t("Tìm"), hint: isMac ? `${MOD}G` : "F3", run: () => findNext(true) },
  { id: "find-prev", title: t("Tìm ngược lại"), category: t("Tìm"), hint: isMac ? `${MOD}${SHIFT}G` : "Shift+F3", run: () => findNext(false) },
  { id: "find-selected", title: t("Tìm từ đang chọn"), category: t("Tìm"), hint: isMac ? `${MOD}E` : "Ctrl+F3", run: () => findSelected(true) },
  { id: "find-selected-prev", title: t("Tìm ngược từ đang chọn"), category: t("Tìm"), hint: isMac ? undefined : "Ctrl+Shift+F3", run: () => findSelected(false) },
  { id: "result-next", title: t("Kết quả tìm tiếp theo"), category: t("Tìm"), hint: "F4", run: () => nextResult(1) },
  { id: "result-prev", title: t("Kết quả tìm trước đó"), category: t("Tìm"), hint: `${SHIFT}F4`, run: () => nextResult(-1) },
  { id: "mark-clear", title: t("Xoá mọi đánh dấu"), category: t("Tìm"), run: clearAllMarks },
  { id: "mark-copy", title: t("Copy các đoạn đã đánh dấu"), category: t("Tìm"), run: copyMarked },
  { id: "goto-line", title: t("Đi tới dòng…"), category: t("Tìm"), hint: isMac ? `${MOD}L` : "Ctrl+G", run: () => gotoLine(view) },
  { id: "bookmark-toggle", title: t("Bật/tắt bookmark dòng"), category: "Bookmark", hint: `${MOD}F2`, run: () => toggleBookmark(view) },
  { id: "bookmark-next", title: t("Bookmark tiếp theo"), category: "Bookmark", hint: "F2", run: () => gotoBookmark(view, 1) },
  { id: "bookmark-prev", title: t("Bookmark trước đó"), category: "Bookmark", hint: `${SHIFT}F2`, run: () => gotoBookmark(view, -1) },
  { id: "bookmark-clear", title: t("Xoá mọi bookmark"), category: "Bookmark", run: () => view.dispatch({ effects: clearBookmarks.of(null) }) },
  { id: "bookmark-copy", title: t("Copy các dòng có bookmark"), category: "Bookmark", run: copyBookmarkedLines },
  { id: "bookmark-delete", title: t("Xoá các dòng có bookmark"), category: "Bookmark", run: () => deleteBookmarkedLines(false) },
  { id: "bookmark-keep", title: t("Chỉ giữ các dòng có bookmark"), category: "Bookmark", run: () => deleteBookmarkedLines(true) },
  { id: "undo", title: t("Hoàn tác"), category: t("Sửa"), hint: `${MOD}Z`, run: () => undo(view) },
  { id: "redo", title: t("Làm lại"), category: t("Sửa"), hint: isMac ? `${MOD}${SHIFT}Z` : "Ctrl+Y", run: () => redo(view) },
  { id: "cut", title: t("Cắt"), category: t("Sửa"), hint: `${MOD}X`, run: cut },
  { id: "copy", title: t("Sao chép"), category: t("Sửa"), hint: `${MOD}C`, run: copy },
  { id: "paste", title: t("Dán"), category: t("Sửa"), hint: `${MOD}V`, run: paste },
  { id: "select-all", title: t("Chọn tất cả"), category: t("Sửa"), hint: `${MOD}A`, run: () => selectAll(view) },
  { id: "duplicate", title: t("Nhân đôi dòng / vùng chọn"), category: t("Sửa"), hint: `${MOD}D`, run: () => duplicate(view) },
  { id: "delete-line", title: t("Xoá dòng"), category: t("Sửa"), hint: `${MOD}${SHIFT}K`, run: () => deleteLine(view) },
  { id: "move-line-up", title: t("Chuyển dòng lên"), category: t("Sửa"), hint: `${ALT}↑`, run: () => moveLineUp(view) },
  { id: "move-line-down", title: t("Chuyển dòng xuống"), category: t("Sửa"), hint: `${ALT}↓`, run: () => moveLineDown(view) },
  { id: "copy-line-up", title: t("Sao chép dòng lên trên"), category: t("Sửa"), hint: `${SHIFT}${ALT}↑`, run: () => copyLineUp(view) },
  { id: "copy-line-down", title: t("Sao chép dòng xuống dưới"), category: t("Sửa"), hint: `${SHIFT}${ALT}↓`, run: () => copyLineDown(view) },
  { id: "join-lines", title: t("Nối dòng"), category: t("Sửa"), hint: `${MOD}J`, run: () => joinLines(view) },
  { id: "line-above", title: t("Chèn dòng trống phía trên"), category: t("Sửa"), hint: `${MOD}${SHIFT}↵`, run: () => insertLineAbove(view) },
  { id: "select-next", title: t("Chọn thêm chỗ trùng tiếp theo"), category: t("Chọn"), hint: `${MOD}${SHIFT}D`, run: () => selectNextOccurrence(view) },
  { id: "select-all-matches", title: t("Chọn mọi chỗ trùng (multi-cursor)"), category: t("Chọn"), hint: `${MOD}${SHIFT}L`, run: () => selectSelectionMatches(view) },
  { id: "cursor-above", title: t("Thêm con trỏ ở dòng trên"), category: t("Chọn"), hint: `${MOD}${ALT}↑`, run: () => addCursorVertical(view, false) },
  { id: "cursor-below", title: t("Thêm con trỏ ở dòng dưới"), category: t("Chọn"), hint: `${MOD}${ALT}↓`, run: () => addCursorVertical(view, true) },
  { id: "cursor-line-ends", title: t("Con trỏ ở cuối mỗi dòng đã chọn"), category: t("Chọn"), hint: `${SHIFT}${ALT}I`, run: () => cursorsAtLineEnds(view) },
  { id: "indent", title: t("Thụt lề"), category: t("Sửa"), hint: "Tab", run: () => indentMore(view) },
  { id: "outdent", title: t("Bỏ thụt lề"), category: t("Sửa"), hint: `${SHIFT}Tab`, run: () => indentLess(view) },
  { id: "comment", title: t("Bật/tắt comment dòng"), category: t("Sửa"), hint: `${MOD}/`, run: () => toggleComment(view) },
  { id: "block-comment", title: t("Bật/tắt comment khối"), category: t("Sửa"), hint: `${SHIFT}${ALT}A`, run: () => toggleBlockComment(view) },
  { id: "complete", title: t("Gợi ý từ"), category: t("Sửa"), hint: "Ctrl+Space", run: () => startCompletion(view) },
  { id: "toggle-autocomplete", title: t("Bật/tắt tự gợi ý khi gõ"), category: t("Xem"), run: () => toggleSetting("autocomplete") },
  { id: "toggle-brackets", title: t("Bật/tắt tự đóng ngoặc"), category: t("Xem"), run: () => toggleSetting("closeBrackets") },
  { id: "eol-crlf", title: t("Chuyển xuống dòng sang Windows (CRLF)"), category: t("Tài liệu"), run: () => setLineEnding("CRLF") },
  { id: "eol-lf", title: t("Chuyển xuống dòng sang Unix / macOS (LF)"), category: t("Tài liệu"), run: () => setLineEnding("LF") },
  { id: "eol-cr", title: t("Chuyển xuống dòng sang Mac cũ (CR)"), category: t("Tài liệu"), run: () => setLineEnding("CR") },
  { id: "copy-path", title: t("Copy đường dẫn đầy đủ"), category: "Clipboard", run: () => copyInfo("path") },
  { id: "copy-name", title: t("Copy tên file"), category: "Clipboard", run: () => copyInfo("name") },
  { id: "copy-dir", title: t("Copy đường dẫn thư mục"), category: "Clipboard", run: () => copyInfo("dir") },
  {
    id: "reveal", title: isMac ? t("Hiện file trong Finder") : t("Hiện file trong thư mục"), category: t("Tệp"),
    run: () => (active?.path ? revealInFolder(active.path) : toast(t("File chưa được lưu"), "warn")),
  },
  { id: "open-selection", title: t("Mở file theo đường dẫn đang chọn"), category: t("Vùng chọn"), run: openSelectionAsFile },
  { id: "open-url", title: t("Mở URL đang chọn"), category: t("Vùng chọn"), run: openSelectionAsUrl },
  { id: "search-web", title: t("Tìm trên Google"), category: t("Vùng chọn"), run: searchWeb },
  { id: "timestamp-convert", title: t("Đổi Unix timestamp ↔ ngày giờ"), category: t("Chèn"), run: convertTimestamp },
  { id: "insert-sequence", title: t("Chèn dãy số 1, 2, 3… (mỗi con trỏ một số)"), category: t("Chèn"), run: insertSequence },
  { id: "insert-timestamp", title: t("Chèn Unix timestamp"), category: t("Chèn"), run: () => insertText(String(Math.floor(Date.now() / 1000))) },
  { id: "palette", title: t("Bảng lệnh"), hidden: true, hint: `${MOD}${SHIFT}P`, run: () => showPalette() },
  { id: "toggle-sidebar", title: t("Ẩn/hiện thanh bên"), category: t("Xem"), hint: `${MOD}B`, run: toggleSidebar },
  { id: "toggle-wrap", title: t("Bật/tắt tự xuống dòng"), category: t("Xem"), hint: `${ALT}Z`, run: () => toggleSetting("wrap") },
  { id: "toggle-whitespace", title: t("Hiện/ẩn ký tự ẩn"), category: t("Xem"), run: () => toggleSetting("whitespace") },
  { id: "toggle-toolbar", title: t("Ẩn/hiện thanh công cụ"), category: t("Xem"), run: toggleToolbar },
  ...(isMac ? [] : [{ id: "toggle-menubar", title: t("Ẩn/hiện thanh menu"), category: t("Xem"), run: toggleMenubar }]),
  { id: "settings", title: t("Cài đặt…"), category: t("Tệp"), hint: `${MOD},`, run: () => showPrefs() },
  { id: "check-updates", title: t("Kiểm tra cập nhật…"), category: t("Trợ giúp"), run: () => void checkForUpdates(updaterHost, true) },
  { id: "compare", title: t("So sánh với…"), category: t("Công cụ"), run: compareWith },
  { id: "json-validate", title: t("Kiểm tra JSON (nhảy tới chỗ lỗi)"), category: "JSON", run: validateJson },
  { id: "jwt-decode", title: t("Giải mã JWT (tab mới)"), category: t("Mã hoá"), run: () => toolToTab("jwt_decode", "jwt.json") },
  { id: "count-dupes", title: t("Đếm số lần lặp mỗi dòng (tab mới)"), category: t("Dòng"), run: () => toolToTab("count_dupes", "dem-dong.txt") },
  { id: "extract-emails", title: t("Trích email"), category: t("Trích xuất"), run: () => toolToTab("extract_emails", "emails.txt") },
  { id: "extract-urls", title: t("Trích URL"), category: t("Trích xuất"), run: () => toolToTab("extract_urls", "urls.txt") },
  { id: "extract-ips", title: t("Trích địa chỉ IP"), category: t("Trích xuất"), run: () => toolToTab("extract_ips", "ips.txt") },
  { id: "extract-numbers", title: t("Trích các số"), category: t("Trích xuất"), run: () => toolToTab("extract_numbers", "numbers.txt") },
  { id: "filter-keep", title: t("Chỉ giữ dòng chứa…"), category: t("Dòng"), run: () => toolWithArg("filter_keep", t("Chỉ giữ dòng chứa…"), { placeholder: "error", hint: t("Không phân biệt hoa/thường. Dùng /regex/ cho biểu thức chính quy, vd /^\\d+$/") }) },
  { id: "filter-remove", title: t("Xoá dòng chứa…"), category: t("Dòng"), run: () => toolWithArg("filter_remove", t("Xoá dòng chứa…"), { placeholder: "debug", hint: t("Không phân biệt hoa/thường. Dùng /regex/ cho biểu thức chính quy, vd /^\\d+$/") }) },
  { id: "prefix", title: t("Thêm vào đầu mỗi dòng…"), category: t("Dòng"), run: () => toolWithArg("prefix", t("Thêm vào đầu mỗi dòng…"), { placeholder: "- " }) },
  { id: "suffix", title: t("Thêm vào cuối mỗi dòng…"), category: t("Dòng"), run: () => toolWithArg("suffix", t("Thêm vào cuối mỗi dòng…"), { placeholder: "," }) },
  { id: "wrap", title: t("Bọc mỗi dòng bằng…"), category: t("Dòng"), run: () => toolWithArg("wrap", t("Bọc mỗi dòng bằng…"), { initial: '"', hint: t("Nhập \" ' ` hoặc ( [ { < để bọc hai đầu") }) },
  { id: "join-with", title: t("Nối các dòng bằng…"), category: t("Dòng"), run: () => toolWithArg("join_with", t("Nối các dòng bằng…"), { initial: ", ", hint: t("Hiểu \\n \\t") }) },
  { id: "split-by", title: t("Tách thành nhiều dòng theo…"), category: t("Dòng"), run: () => toolWithArg("split_by", t("Tách thành nhiều dòng theo…"), { initial: ",", hint: t("Hiểu \\n \\t") }) },
  { id: "calc", title: t("Tính nhanh biểu thức"), category: t("Công cụ"), hint: `${MOD}${SHIFT}Y`, run: quickCalc },
  { id: "dec-hex", title: t("Thập phân → Hex"), category: t("Đổi hệ số"), run: () => convertBase(10, 16) },
  { id: "hex-dec", title: t("Hex → Thập phân"), category: t("Đổi hệ số"), run: () => convertBase(16, 10) },
  { id: "dec-bin", title: t("Thập phân → Nhị phân"), category: t("Đổi hệ số"), run: () => convertBase(10, 2) },
  { id: "bin-dec", title: t("Nhị phân → Thập phân"), category: t("Đổi hệ số"), run: () => convertBase(2, 10) },
  { id: "toggle-vim", title: t("Bật/tắt phím Vim"), category: t("Xem"), run: () => toggleSetting("vim") },
  { id: "toggle-minimap", title: t("Bật/tắt minimap"), category: t("Xem"), run: () => toggleSetting("minimap") },
  { id: "zen", title: t("Chế độ Zen (chỉ còn văn bản)"), category: t("Xem"), run: toggleZen },
  { id: "fold-all", title: t("Gập tất cả"), category: t("Xem"), hint: isMac ? "⌃⌥[" : "Ctrl+Alt+[", run: () => void foldAll(view) },
  { id: "unfold-all", title: t("Mở tất cả"), category: t("Xem"), hint: isMac ? "⌃⌥]" : "Ctrl+Alt+]", run: () => void unfoldAll(view) },
  { id: "expand-selection", title: t("Mở rộng vùng chọn"), category: t("Chọn"), hint: isMac ? "⌃⇧⌘→" : "Shift+Alt+→", run: () => void expandSelection(view) },
  { id: "shrink-selection", title: t("Thu hẹp vùng chọn"), category: t("Chọn"), hint: isMac ? "⌃⇧⌘←" : "Shift+Alt+←", run: () => void shrinkSelection(view) },
  { id: "preview", title: t("Xem trước Markdown / HTML"), category: t("Xem"), hint: `${MOD}${SHIFT}V`, run: runPreview },
  { id: "fullscreen", title: t("Toàn màn hình"), category: t("Xem"), hint: isMac ? "⌃⌘F" : "F11", run: toggleFullscreen },
  { id: "theme-auto", title: t("Giao diện theo hệ thống"), category: t("Xem"), run: () => setTheme("auto") },
  { id: "theme-light", title: t("Giao diện sáng"), category: t("Xem"), run: () => setTheme("light") },
  { id: "theme-dark", title: t("Giao diện tối"), category: t("Xem"), run: () => setTheme("dark") },
  { id: "font-bigger", title: t("Phóng to chữ"), category: t("Xem"), hint: `${MOD}+`, run: () => setFontSize(settings.fontSize + 1) },
  { id: "font-smaller", title: t("Thu nhỏ chữ"), category: t("Xem"), hint: `${MOD}−`, run: () => setFontSize(settings.fontSize - 1) },
  { id: "font-reset", title: t("Cỡ chữ mặc định"), category: t("Xem"), hint: `${MOD}0`, run: () => setFontSize(13) },
  { id: "encoding", title: t("Bảng mã…"), category: t("Tài liệu"), run: encodingMenu },
  { id: "line-ending", title: t("Kiểu xuống dòng…"), category: t("Tài liệu"), run: lineEndingMenu },
  { id: "language", title: t("Ngôn ngữ tô màu…"), category: t("Tài liệu"), run: languageMenu },
  ...TOOLS.map(([id, title, category]) => ({ id: `tool:${id}`, title, category, run: () => runTool(id, title) })),
  {
    id: "count", title: t("Đếm từ & ký tự"), category: t("Văn bản"),
    run: () => {
      const sel = view.state.selection.main;
      const text = sel.empty ? view.state.doc.toString() : view.state.sliceDoc(sel.from, sel.to);
      const chars = [...text].length;
      const noSpace = [...text.replace(/\s/g, "")].length;
      toast(t("{0}: {1} từ · {2} ký tự · {3} ký tự không tính khoảng trắng · {4} dòng", sel.empty ? t("Cả văn bản") : t("Vùng chọn"), countWords(text).toLocaleString(LOCALE), chars.toLocaleString(LOCALE), noSpace.toLocaleString(LOCALE), text.split("\n").length));
    },
  },
  { id: "insert-uuid", title: t("Chèn UUID"), category: t("Chèn"), run: () => insertText(crypto.randomUUID()) },
  {
    id: "insert-date", title: t("Chèn ngày giờ"), category: t("Chèn"),
    run: () => insertText(new Date().toLocaleString(LOCALE, { dateStyle: "short", timeStyle: "short" })),
  },
  {
    id: "insert-date-long", title: t("Chèn ngày giờ dạng dài"), category: t("Chèn"),
    run: () => insertText(new Date().toLocaleString(LOCALE, { dateStyle: "full", timeStyle: "medium" })),
  },
  {
    id: "insert-date-custom", title: t("Chèn ngày giờ theo định dạng riêng"), category: t("Chèn"),
    run: () => insertText(formatDate(new Date(), settings.dateFormat, LOCALE)),
  },
  {
    id: "date-format", title: t("Đổi định dạng ngày giờ…"), category: t("Chèn"),
    run: () => {
      showPrefs("editor");
      const input = document.querySelector<HTMLInputElement>("#pf-date-format");
      input?.scrollIntoView({ block: "center" });
      input?.select();
    },
  },
  { id: "insert-iso-date", title: t("Chèn thời gian ISO 8601"), category: t("Chèn"), run: () => insertText(new Date().toISOString()) },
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
    t("Gõ tên lệnh… (gõ không dấu cũng được)"),
    afterPalette,
  );
}

type Toggle = "wrap" | "whitespace" | "autocomplete" | "closeBrackets" | "vim" | "minimap";
const TOGGLE_LABEL: Record<Toggle, string> = {
  wrap: t("Tự xuống dòng"), whitespace: t("Hiện ký tự ẩn"), autocomplete: t("Tự gợi ý khi gõ"), closeBrackets: t("Tự đóng ngoặc"),
  vim: t("Phím Vim"), minimap: "Minimap",
};

function toggleSetting(key: Toggle) {
  settings[key] = !settings[key];
  const effect = {
    wrap: () => wrapConf.reconfigure(wrapExtension(settings.wrap)),
    whitespace: () => whitespaceConf.reconfigure(whitespaceExtension(settings.whitespace)),
    autocomplete: () => autocompleteConf.reconfigure(autocompleteExtension(settings.autocomplete)),
    closeBrackets: () => bracketsConf.reconfigure(bracketsExtension(settings.closeBrackets)),
    vim: () => vimConf.reconfigure(vimExtension(settings.vim)),
    minimap: () => minimapConf.reconfigure(minimapExtension(settings.minimap)),
  }[key]();
  view.dispatch({ effects: effect });
  ensureOptional();
  if (key === "autocomplete" || key === "closeBrackets" || key === "vim") toast(`${TOGGLE_LABEL[key]}: ${settings[key] ? t("bật") : t("tắt")}`);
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
  cmd("insert-date", t("Ngày giờ (ngắn)")), cmd("insert-date-long", t("Ngày giờ (dài)")),
  cmd("insert-date-custom", t("Ngày giờ (định dạng riêng)"), formatDate(new Date(), settings.dateFormat, LOCALE)), cmd("date-format"),
  cmd("insert-iso-date", t("Thời gian ISO 8601")),
  cmd("insert-timestamp", "Unix timestamp"), cmd("insert-uuid", "UUID"), SEP,
  cmd("insert-sequence", t("Dãy số 1, 2, 3… theo con trỏ")), cmd("timestamp-convert", t("Đổi timestamp ↔ ngày giờ")),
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
  SEP, { label: t("Lọc và biến đổi dòng"), submenu: transformLinesMenu() },
];

const autoMenu = (): MenuItem[] => [
  cmd("complete"),
  { label: t("Tự gợi ý khi gõ"), checked: settings.autocomplete, run: () => toggleSetting("autocomplete") },
  { label: t("Tự đóng ngoặc, dấu nháy"), checked: settings.closeBrackets, run: () => toggleSetting("closeBrackets") },
  { label: "Minimap", checked: settings.minimap, run: () => toggleSetting("minimap") },
  { label: t("Phím Vim"), checked: settings.vim, run: () => toggleSetting("vim") },
];

const eolMenu = (): MenuItem[] => [
  { label: "Windows (CRLF)", checked: active?.lineEnding === "CRLF", run: () => setLineEnding("CRLF") },
  { label: "Unix / macOS (LF)", checked: active?.lineEnding === "LF", run: () => setLineEnding("LF") },
  { label: t("Mac cũ (CR)"), checked: active?.lineEnding === "CR", run: () => setLineEnding("CR") },
];

const whitespaceMenu = (): MenuItem[] =>
  tools("trim_trailing", "trim_leading", "trim_both", "-", "eol_to_space", "remove_empty", "-", "tabs_to_spaces",
    "spaces_to_tabs_leading", "spaces_to_tabs_all");

const multiMenu = (): MenuItem[] => [cmd("select-next"), cmd("select-all-matches"), cmd("cursor-above"), cmd("cursor-below"), cmd("cursor-line-ends")];
const vnMenu = (): MenuItem[] => tools("nfc", "nfd", "-", "remove_diacritics", "slug", "-", "legacy_to_unicode", "tcvn3_to_unicode", "vni_to_unicode");
const encodeMenu = (): MenuItem[] => [
  ...tools("base64_encode", "base64_decode", "base64url_encode", "base64url_decode", "url_encode", "url_decode",
    "html_encode", "html_decode", "hex_encode", "hex_decode", "-", "md5", "sha1", "sha256", "sha512", "crc32"),
  SEP, cmd("jwt-decode"),
];
const escapeMenu = (): MenuItem[] => tools("js_escape", "js_unescape", "-", "unicode_escape", "unicode_unescape", "-", "json_escape", "json_unescape", "-", "regex_escape", "sql_escape");
const jsonMenu = (): MenuItem[] => [
  cmd("json-validate"), SEP, ...tools("json_format", "json_minify", "json_sort_keys"), SEP,
  ...tools("json_to_yaml", "yaml_to_json"), SEP, ...tools("xml_format", "xml_minify"), SEP,
  ...tools("json_escape", "json_unescape"), SEP, cmd("jwt-decode"),
];
const transformLinesMenu = (): MenuItem[] => [
  cmd("filter-keep"), cmd("filter-remove"), SEP, cmd("prefix"), cmd("suffix"), cmd("wrap"), SEP,
  cmd("join-with"), cmd("split-by"), SEP, ...tools("sql_in", "json_array"), SEP, cmd("count-dupes"),
];
const extractMenu = (): MenuItem[] => [cmd("extract-emails"), cmd("extract-urls"), cmd("extract-ips"), cmd("extract-numbers")];
const devMenu = (): MenuItem[] => [
  cmd("calc"), SEP,
  { label: t("Đổi hệ số"), submenu: [cmd("dec-hex"), cmd("hex-dec"), cmd("dec-bin"), cmd("bin-dec")] },
  { label: "Escape", submenu: escapeMenu() },
  { label: t("Trích xuất"), submenu: extractMenu() },
  SEP, cmd("expand-selection"), cmd("shrink-selection"), cmd("fold-all"), cmd("unfold-all"),
];

// ---- CSV: căn cột (trên vùng chọn hoặc cả file), chuyển sang JSON / bảng Markdown (mở tab mới)
function csvSource() {
  const st = view.state;
  const sel = st.selection.main;
  const text = sel.empty ? st.doc.toString() : st.sliceDoc(sel.from, sel.to);
  return { text, from: sel.empty ? 0 : sel.from, to: sel.empty ? st.doc.length : sel.to, delim: delimiterFor(active?.language ?? null, st.doc.toString()) };
}
function csvReplace(fn: (text: string, delim: string) => string) {
  const s = csvSource();
  const out = fn(s.text, s.delim);
  if (out === s.text) return toast(t("Không có gì thay đổi"));
  view.dispatch({ changes: { from: s.from, to: s.to, insert: out }, userEvent: "input.csv" });
}
function csvOpen(fn: (text: string, delim: string) => string, ext: string) {
  const s = csvSource();
  const base = (active?.name ?? "data").replace(/\.[^.]+$/, "");
  const tab = addTab({ doc: fn(s.text, s.delim), name: `${base}.${ext}` });
  void applyLanguage(tab, languageForFile(tab.name));
}
const csvMenu = (): MenuItem[] => [
  { label: t("Căn thẳng cột"), run: () => csvReplace(alignColumns) },
  { label: t("Bỏ căn cột (xoá khoảng trắng thừa)"), run: () => csvReplace(compactColumns) },
  SEP,
  { label: t("CSV → JSON (tab mới)"), run: () => csvOpen(csvToJson, "json") },
  { label: t("CSV → bảng Markdown (tab mới)"), run: () => csvOpen(csvToMarkdown, "md") },
  SEP,
  { label: t("Xem dạng bảng"), checked: isPreviewOn(), run: runPreview },
];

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
    { label: t("Chèn"), submenu: insertMenu() },
    { label: t("Sao chép vào clipboard"), submenu: clipboardMenu() },
    { label: t("Thụt lề"), submenu: [cmd("indent"), cmd("outdent")] },
    { label: t("Đổi kiểu chữ"), submenu: caseMenu() },
    { label: t("Thao tác dòng"), submenu: lineMenu() },
    { label: "Comment", submenu: [cmd("comment"), cmd("block-comment")] },
    { label: t("Tự gợi ý"), submenu: autoMenu() },
    { label: t("Chuyển kiểu xuống dòng"), submenu: eolMenu() },
    { label: t("Khoảng trắng"), submenu: whitespaceMenu() },
    { label: t("Chọn nhiều"), submenu: multiMenu() },
    SEP,
    { label: t("Tiếng Việt"), submenu: vnMenu() },
    { label: t("Mã hoá"), submenu: encodeMenu() },
    { label: "JSON", submenu: jsonMenu() },
    ...(isCsv() ? [{ label: "CSV", submenu: csvMenu() }] : []),
    { label: "Dev", submenu: devMenu() },
    { label: t("Trên vùng chọn"), submenu: selectionMenu() },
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
      label: t("Tệp"), items: () => [
        cmd("new"), cmd("open"), cmd("open-folder"), { ...cmd("close-folder"), disabled: !settings.folder }, cmd("quick-open"),
        {
          label: t("Mở gần đây"), disabled: !settings.recent.length,
          submenu: settings.recent.slice(0, 15).map((p) => ({ label: basename(p), hint: dirname(p), run: () => openPath(p) })),
        },
        SEP, cmd("save"), cmd("save-as"), cmd("save-all"), SEP,
        { ...cmd("reveal"), disabled: !active?.path },
        { label: t("Sao chép vào clipboard"), submenu: clipboardMenu() },
        SEP, cmd("close-tab"), cmd("close-others"), SEP,
        { label: t("Thoát"), hint: isWindows ? "Alt+F4" : undefined, run: closeWindow },
      ],
    },
    {
      label: t("Sửa"), items: () => [
        cmd("undo"), cmd("redo"), SEP, cmd("cut"), cmd("copy"), cmd("paste"), cmd("select-all"), SEP,
        cmd("duplicate"), cmd("delete-line"), cmd("join-lines"), cmd("move-line-up"), cmd("move-line-down"), SEP,
        cmd("comment"), cmd("block-comment"), cmd("indent"), cmd("outdent"), SEP,
        { label: t("Chèn"), submenu: insertMenu() },
        { label: t("Đổi kiểu chữ"), submenu: caseMenu() },
        { label: t("Thao tác dòng"), submenu: lineMenu() },
        { label: t("Khoảng trắng"), submenu: whitespaceMenu() },
        { label: t("Chọn nhiều"), submenu: multiMenu() },
        { label: t("Tự gợi ý"), submenu: autoMenu() },
      ],
    },
    {
      label: t("Tìm"), items: () => [
        cmd("find"), cmd("replace"), cmd("find-in-files"), cmd("mark"), SEP,
        cmd("find-next"), cmd("find-prev"), cmd("find-selected"), cmd("find-selected-prev"), SEP,
        cmd("result-next"), cmd("result-prev"), SEP,
        cmd("mark-clear"), cmd("mark-copy"), SEP,
        cmd("goto-line"),
        { label: "Bookmark", submenu: bookmarkMenu() },
      ],
    },
    {
      label: t("Xem"), items: () => [
        cmd("palette"), SEP,
        { label: t("Thanh bên"), hint: `${MOD}B`, checked: settings.sidebar, run: toggleSidebar },
        { label: t("Thanh menu"), checked: settings.menubar, hint: "Alt", run: toggleMenubar },
        { label: t("Thanh công cụ"), checked: settings.toolbar, run: toggleToolbar },
        { label: t("Tự xuống dòng"), hint: `${ALT}Z`, checked: settings.wrap, run: () => toggleSetting("wrap") },
        { label: t("Hiện ký tự ẩn"), checked: settings.whitespace, run: () => toggleSetting("whitespace") },
        SEP,
        {
          label: t("Giao diện"), submenu: [
            { label: t("Theo hệ thống"), checked: settings.theme === "auto", run: () => setTheme("auto") },
            { label: t("Sáng"), checked: settings.theme === "light", run: () => setTheme("light") },
            { label: t("Tối"), checked: settings.theme === "dark", run: () => setTheme("dark") },
          ],
        },
        cmd("font-bigger"), cmd("font-smaller"), cmd("font-reset"), SEP,
        cmd("next-tab"), cmd("prev-tab"), SEP,
        { label: t("Xem trước Markdown / HTML"), checked: isPreviewOn(), hint: `${MOD}${SHIFT}V`, run: runPreview },
        { label: t("Toàn màn hình"), hint: "F11", run: toggleFullscreen },
        cmd("zen"),
        SEP,
        cmd("settings"),
      ],
    },
    {
      label: t("Tài liệu"), items: () => [
        cmd("encoding", t("Bảng mã…")),
        { label: t("Kiểu xuống dòng khi lưu"), submenu: eolMenu() },
        cmd("language", t("Ngôn ngữ tô màu…")), SEP,
        cmd("count"),
      ],
    },
    {
      label: t("Công cụ"), items: () => [
        { label: t("So sánh với…"), run: compareWith },
        { sep: true },
        { label: t("Tiếng Việt"), submenu: vnMenu() },
        { label: t("Mã hoá"), submenu: encodeMenu() },
        { label: "JSON", submenu: jsonMenu() },
        { label: "CSV", submenu: csvMenu() },
        { label: "Escape", submenu: escapeMenu() },
        { label: t("Lọc và biến đổi dòng"), submenu: transformLinesMenu() },
        { label: t("Trích xuất"), submenu: extractMenu() },
        { label: t("Đổi hệ số"), submenu: [cmd("dec-hex"), cmd("hex-dec"), cmd("dec-bin"), cmd("bin-dec")] },
        { label: t("Trên vùng chọn"), submenu: selectionMenu() },
        SEP, cmd("calc"),
        SEP, cmd("timestamp-convert"), cmd("insert-uuid"), cmd("insert-sequence"),
        SEP, cmd("settings"),
      ],
    },
    {
      label: t("Trợ giúp"), items: () => [
        { label: t("Tất cả lệnh và phím tắt"), hint: `${MOD}${SHIFT}P`, run: showPalette },
        { label: t("Mã nguồn trên GitHub"), run: () => openUrl("https://github.com/BoxiBoxi/oxpad") },
        cmd("check-updates"),
        SEP,
        { label: t("Giới thiệu Oxpad"), run: () => void appVersion().then((v) => toast(`Oxpad ${v} · Tauri 2 + CodeMirror 6 · icon Lucide (ISC)`)) },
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
  document.body.classList.toggle("no-menubar", !settings.menubar);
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
  if (isMac) return macToolbarDefs(b, m);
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
    { id: "wrap", group: true, item: { icon: "wrap", title: t("Tự xuống dòng"), hint: `${ALT}Z`, run: () => toggleSetting("wrap"), active: () => settings.wrap } },
    { id: "whitespace", item: { icon: "pilcrow", title: t("Hiện ký tự ẩn"), run: () => toggleSetting("whitespace"), active: () => settings.whitespace } },
    b("comment", "comment", "comment"),
    m("case", "caseSensitive", t("Đổi kiểu chữ"), caseMenu, true),
    m("lines", "sortAz", t("Thao tác dòng"), lineMenu),
    m("blank", "space", t("Khoảng trắng"), whitespaceMenu),
    m("insert", "calendar", t("Chèn"), insertMenu),
    m("vietnamese", "languages", t("Tiếng Việt"), vnMenu),
    m("encode", "binary", t("Mã hoá"), encodeMenu),
    m("json", "braces", "JSON", jsonMenu),
    { id: "compare", group: true, item: { icon: "diff", title: t("So sánh với…"), run: compareWith } },
    { id: "preview", item: { icon: "eye", title: t("Xem trước Markdown / HTML"), hint: `${MOD}${SHIFT}V`, run: runPreview, active: () => isPreviewOn() } },
    b("palette", "palette", "palette", true),
  ];
}

/**
 * Thanh công cụ gọn cho macOS, nằm trên hàng tiêu đề: chỉ việc hay dùng.
 * Mọi lệnh khác đã có ở thanh menu hệ thống và bảng lệnh (nút ⌘ bên phải hàng tiêu đề);
 * các nhóm công cụ văn bản gom vào một nút "Công cụ".
 */
function macToolbarDefs(
  b: (id: string, icon: ToolbarDef["item"]["icon"], cmdId: string, group?: boolean) => ToolbarDef,
  m: (id: string, icon: ToolbarDef["item"]["icon"], title: string, menu: () => MenuItem[], group?: boolean) => ToolbarDef,
): ToolbarDef[] {
  return [
    b("new", "filePlus", "new"),
    b("open", "folderOpen", "open"),
    b("save", "save", "save"),
    b("find", "search", "find", true),
    { id: "wrap", group: true, item: { icon: "wrap", title: t("Tự xuống dòng"), hint: `${ALT}Z`, run: () => toggleSetting("wrap"), active: () => settings.wrap } },
    { id: "preview", item: { icon: "eye", title: t("Xem trước Markdown / HTML"), hint: `${MOD}${SHIFT}V`, run: runPreview, active: () => isPreviewOn() } },
    m("tools", "tools", t("Công cụ"), () => [
      { label: t("Đổi kiểu chữ"), submenu: caseMenu() },
      { label: t("Thao tác dòng"), submenu: lineMenu() },
      { label: t("Khoảng trắng"), submenu: whitespaceMenu() },
      { label: t("Chèn"), submenu: insertMenu() },
      { label: t("Tiếng Việt"), submenu: vnMenu() },
      { label: t("Mã hoá"), submenu: encodeMenu() },
      { label: "JSON", submenu: jsonMenu() },
      SEP,
      cmd("comment"),
      { label: t("So sánh với…"), run: compareWith },
    ], true),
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
    { label: t("Ẩn thanh công cụ"), run: toggleToolbar },
    { label: t("Tuỳ chỉnh thanh công cụ…"), run: () => showPrefs("toolbar") },
  ]);
}

function toggleMenubar() {
  settings.menubar = !settings.menubar;
  applySettings();
  scheduleSession();
  if (!settings.menubar) toast(t("Đã ẩn thanh menu. Nhấn Alt để hiện tạm; bật lại: chuột phải vào hàng tab, hoặc Cài đặt."));
}

function toggleToolbar() {
  settings.toolbar = !settings.toolbar;
  applySettings();
  scheduleSession();
  if (!settings.toolbar) toast(t("Đã ẩn thanh công cụ. Bật lại: chuột phải vào hàng tab, menu Xem, hoặc Cài đặt."));
}

// ---------------------------------------------------------------- cài đặt

function showPrefs(page?: string) {
  const values = settings as unknown as PrefsValues;
  openPrefs(
    {
      values,
      toolbarEntries: toolbarDefs().map((d) => ({ id: d.id, title: d.item.title, icon: d.item.icon })),
      changed: (key) => {
        if (key === "wrap" || key === "whitespace" || key === "autocomplete" || key === "closeBrackets" || key === "vim" || key === "minimap") {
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
      lang,
      locale: LOCALE,
      languages: LANGUAGES,
      setLang: (l) => {
        if (l === lang) return;
        setLang(l as Lang);
        toast(t("Đổi ngôn ngữ…"));
        // lưu phiên rồi tải lại giao diện: tab và nội dung chưa lưu được khôi phục như cũ
        void saveSessionNow().then(() => location.reload());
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
            vimConf.reconfigure(vimExtension(settings.vim)),
            minimapConf.reconfigure(minimapExtension(settings.minimap)),
          ],
        });
        ensureOptional();
        view.requestMeasure();
        renderStatus();
        scheduleSession();
      },
    },
    page,
  );
}

// ---------------------------------------------------------------- so sánh file
async function sideOf(name: string, text: string, language: string | null): Promise<CompareSide> {
  const desc = (language ? languageByName(language) : null) ?? languageForFile(name);
  return { name, text, language: await loadLanguage(desc).catch(() => []) };
}

async function startCompare(other: Promise<CompareSide | null>) {
  if (!active) return;
  const cur = active;
  const a = await other;
  if (!a || cur !== active) return;
  const b = await sideOf(cur.name, cur.state.doc.toString(), cur.language);
  compareMod ??= await import("./compare");
  if (cur !== active) return;
  compareMod.openCompare(document.getElementById("editor-wrap")!, a, b, () => view.focus());
}

/** Chọn văn bản để so với file đang mở: bản đã lưu, một tab khác, hoặc một file trên đĩa. */
function compareWith() {
  if (!active) return;
  const cur = active;
  const items: PaletteItem[] = [];
  if (isDirty(cur) && cur.path) {
    items.push({
      category: t("So sánh"),
      label: t("Bản đã lưu trên đĩa"),
      hint: t("xem đã sửa những gì"),
      run: () => void startCompare(sideOf(t("{0} (đã lưu)", cur.name), cur.saved.toString(), cur.language)),
    });
  }
  for (const tb of tabs) {
    if (tb === cur) continue;
    items.push({
      category: t("Đang mở"),
      label: tb.name + (isDirty(tb) ? " ●" : ""),
      hint: tb.path ? dirname(tb.path) : "",
      run: () => void startCompare(sideOf(tb.name, tb.state.doc.toString(), tb.language)),
    });
  }
  items.push({
    category: t("File"),
    label: t("Chọn file trên đĩa…"),
    run: () =>
      void startCompare(
        (async () => {
          const [path] = await pickFiles(cur.path ? dirname(cur.path) : browseRoot() ?? undefined);
          if (!path) return null;
          try {
            const doc = await api.openFile(path);
            return sideOf(doc.name, doc.text, null);
          } catch (e) {
            toast(String(e));
            return null;
          }
        })(),
      ),
  });
  openPalette(items, t("So sánh {0} với…", cur.name), afterPalette);
}

// ---------------------------------------------------------------- công cụ dev

/** Vùng chọn chính, hoặc cả văn bản nếu không chọn gì. */
function selectionOrDoc() {
  const st = view.state;
  const m = st.selection.main;
  return m.empty ? { from: 0, to: st.doc.length, text: st.doc.toString(), whole: true } : { from: m.from, to: m.to, text: st.sliceDoc(m.from, m.to), whole: false };
}

/** Chạy công cụ Rust và mở kết quả trong tab mới (JWT, trích xuất, đếm dòng trùng). */
async function toolToTab(tool: string, name: string) {
  const src = selectionOrDoc();
  try {
    const out = await api.transformText(tool, src.text);
    if (!out.trim()) return toast(t("Không tìm thấy gì"), "warn");
    const tab = addTab({ doc: out, name });
    void applyLanguage(tab, languageForFile(name));
  } catch (e) {
    toast(String(e), "error");
  }
}

async function validateJson() {
  const src = selectionOrDoc();
  try {
    await api.transformText("json_validate", src.text);
    toast(t("JSON hợp lệ ✓"));
  } catch (e) {
    const msg = String(e);
    const m = /dòng (\d+), cột (\d+)/.exec(msg);
    if (m) {
      // nhảy tới chỗ lỗi (tính từ đầu vùng đang kiểm tra)
      const doc = view.state.doc;
      const baseLine = doc.lineAt(src.from).number;
      const line = doc.line(Math.min(doc.lines, baseLine + +m[1] - 1));
      const col = (+m[1] === 1 ? src.from - doc.lineAt(src.from).from : 0) + +m[2] - 1;
      const pos = Math.min(line.to, line.from + Math.max(0, col));
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
      view.focus();
    }
    toast(msg, "error");
  }
}

/** Công cụ cần một tham số: hỏi trước rồi chạy, ví dụ "prefix:- ". */
async function toolWithArg(tool: string, title: string, ask: { placeholder?: string; hint?: string; initial?: string }) {
  const arg = await askText(title, ask);
  if (arg === null) return;
  await runTool(`${tool}:${arg}`, title);
}

/** Tính biểu thức đang chọn (hoặc cả dòng hiện tại); thêm " = kết quả" phía sau. */
function quickCalc() {
  const st = view.state;
  const ranges = st.selection.ranges.map((r) => (r.empty ? { from: st.doc.lineAt(r.head).from, to: st.doc.lineAt(r.head).to } : { from: r.from, to: r.to }));
  const changes: { from: number; insert: string }[] = [];
  let last = "";
  for (const r of ranges) {
    const raw = st.sliceDoc(r.from, r.to);
    const expr = raw.replace(/\s*=\s*[^=]*$/, (m) => (/=\s*$/.test(raw) ? "" : m)).trim();
    if (!expr) continue;
    try {
      last = formatNumber(evaluate(expr));
      changes.push({ from: r.to, insert: /=\s*$/.test(raw) ? (raw.endsWith(" ") ? "" : " ") + last : ` = ${last}` });
    } catch (e) {
      return toast(t("Không tính được: {0}", (e as Error).message), "warn");
    }
  }
  if (!changes.length) return toast(t("Hãy chọn một biểu thức, vd 12*3+4"), "warn");
  view.dispatch({ changes, userEvent: "input.calc" });
  void clipboardWrite(last);
  toast(t("= {0} (đã copy)", last));
}

/** Đổi hệ số cho số đang chọn (hoặc từ dưới con trỏ). */
function convertBase(from: number, to: number) {
  const st = view.state;
  const changes: { from: number; to: number; insert: string }[] = [];
  for (const r of st.selection.ranges) {
    const w = r.empty ? st.wordAt(r.head) : r;
    if (!w) continue;
    const raw = st.sliceDoc(w.from, w.to).trim();
    const clean = raw.replace(/^(0x|#|0b|0o)/i, "").replace(/[_\s]/g, "");
    const digits = { 2: /^[01]+$/, 8: /^[0-7]+$/, 10: /^\d+$/, 16: /^[0-9a-f]+$/i }[from as 2 | 8 | 10 | 16];
    if (!digits.test(clean)) continue;
    let v: bigint;
    try {
      v = BigInt((from === 16 ? "0x" : from === 2 ? "0b" : from === 8 ? "0o" : "") + clean);
    } catch {
      continue;
    }
    const out = v.toString(to);
    changes.push({ from: w.from, to: w.to, insert: to === 16 ? "0x" + out.toUpperCase() : to === 2 ? "0b" + out : out });
  }
  if (!changes.length) return toast(t("Hãy chọn một số hợp lệ"), "warn");
  view.dispatch({ changes, userEvent: "input.convert" });
}

/** Zen: ẩn mọi thanh, chỉ còn vùng soạn thảo ở giữa. Esc hoặc chạy lại lệnh để thoát. */
function toggleZen() {
  const on = document.body.classList.toggle("zen");
  if (on) toast(t("Chế độ Zen. Nhấn Esc để thoát."));
  view.requestMeasure();
  view.focus();
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.body.classList.contains("zen") && !document.querySelector("#palette:not([hidden]), #prefs, #ask, .ctxmenu")) {
    // Vim dùng Esc để về chế độ thường: chỉ thoát Zen khi Vim đang tắt
    if (!settings.vim) toggleZen();
  }
});

function runPreview() {
  if (!togglePreview()) toast(t("Chỉ xem trước được file Markdown, HTML và CSV"));
}

function isCsv() {
  return previewKind(active?.path ?? null, active?.language ?? null) === "csv";
}

initPreview({
  view,
  current: () => (active ? { path: active.path, language: active.language, name: active.name } : null),
  onToggle: () => renderStatus(),
});

/** Menu bật lại các thanh: luôn có ở hàng tab và thanh trạng thái, kể cả khi đã ẩn hết thanh menu và thanh công cụ. */
function chromeMenu(): MenuItem[] {
  return [
    ...(isMac ? [] : [{ label: t("Thanh menu"), checked: settings.menubar, hint: "Alt", run: toggleMenubar }]),
    { label: t("Thanh công cụ"), checked: settings.toolbar, run: toggleToolbar },
    { label: t("Thanh bên"), checked: settings.sidebar, hint: `${MOD}B`, run: toggleSidebar },
    { sep: true },
    { label: t("Cài đặt…"), hint: `${MOD},`, run: () => showPrefs() },
  ];
}

let chromeMenuBound = false;
export function initChrome() {
  // macOS: thanh công cụ gọn nằm bên trái hàng tiêu đề, cạnh nút đèn giao thông
  if (isMac) {
    const bar = document.getElementById("titlebar")!;
    bar.insertBefore(document.getElementById("toolbar")!, document.getElementById("win-title"));
  }
  buildToolbar();
  if (chromeMenuBound) return;
  chromeMenuBound = true;
  for (const target of [el.tabs, el.status]) {
    target.addEventListener("contextmenu", (e) => {
      // chuột phải vào một tab cụ thể vẫn có menu riêng của tab (nếu có)
      if ((e.target as HTMLElement).closest(".tab")) return;
      e.preventDefault();
      showContextMenu(e.clientX, e.clientY, chromeMenu());
    });
  }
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
  void setWindowTitle(`${title} — Oxpad`);
  el.title.replaceChildren();
  const b = document.createElement("b");
  b.textContent = title;
  el.title.append(b);
  if (t.path) el.title.append(` — ${dirname(t.path)}`);
}

function renderTabs() {
  const make = (tb: Tab, kind: "tab" | "row") => {
    const node = document.createElement("div");
    node.className = (kind === "tab" ? "tab" : "row") + (tb === active ? " on" : "") + (isDirty(tb) ? " dirty" : "");
    node.title = tb.path ?? tb.name;
    node.append(fileBadge(tb.name));
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = tb.name;
    node.append(name);
    const close = document.createElement("button");
    close.className = "close";
    close.title = t("Đóng");
    close.onclick = (e) => {
      e.stopPropagation();
      void closeTab(tb);
    };
    node.append(close);
    node.onmousedown = (e) => {
      if (e.button === 1) {
        e.preventDefault();
        void closeTab(tb);
      }
    };
    node.onclick = () => activateTab(tb);
    node.oncontextmenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      showContextMenu(e.clientX, e.clientY, tabMenu(tb));
    };
    return node;
  };
  const plus = document.createElement("button");
  plus.className = "plus";
  plus.title = t("Tab mới ({0}N)", MOD);
  plus.textContent = "+";
  plus.onclick = () => addTab({ doc: "" });
  el.tabs.replaceChildren(...tabs.map((tb) => make(tb, "tab")), plus);
  el.tabs.querySelector(".tab.on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  el.openList.replaceChildren(...tabs.map((tb) => make(tb, "row")));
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
  const tb = active;
  if (!tb) return;
  const st = view.state;
  const sel = st.selection.main;
  const line = st.doc.lineAt(sel.head);
  const parts: HTMLElement[] = [];
  const sb = statusItem("", toggleSidebar, t("Ẩn/hiện thanh bên ({0}B)", MOD));
  sb.className = "icon sidebar-toggle";
  parts.push(sb);
  parts.push(statusItem(t("Dòng {0}, Cột {1}", line.number, sel.head - line.from + 1), () => gotoLine(view), t("Đi tới dòng")));
  if (st.selection.ranges.length > 1) parts.push(statusItem(t("{0} con trỏ", st.selection.ranges.length)));
  else if (!sel.empty) {
    const lines = st.doc.lineAt(sel.to).number - st.doc.lineAt(sel.from).number + 1;
    parts.push(statusItem(t("Đã chọn {0} ký tự{1}", sel.to - sel.from, lines > 1 ? t(", {0} dòng", lines) : "")));
    if (sel.to - sel.from < 200_000) {
      const nums = view.state.selection.ranges.flatMap((r) => numbersIn(view.state.sliceDoc(r.from, r.to)));
      if (nums.length >= 2) {
        const sum = nums.reduce((a, b) => a + b, 0);
        const fmt = (v: number) => (LOCALE === "vi-VN" ? v.toLocaleString("vi-VN", { maximumFractionDigits: 6 }) : v.toLocaleString("en-US", { maximumFractionDigits: 6 }));
        const item = statusItem(`Σ ${fmt(sum)} · ${t("TB")} ${fmt(sum / nums.length)} · ${nums.length} ${t("số")}`, () => {
          void clipboardWrite(formatNumber(sum));
          toast(t("Đã copy tổng: {0}", formatNumber(sum)));
        }, t("Tổng, trung bình các số trong vùng chọn (bấm để copy tổng)"));
        parts.push(item);
      }
    }
    const n = countSelectionMatches(st);
    if (n > 1) parts.push(statusItem(t("{0} chỗ trùng", n), () => selectSelectionMatches(view), t("Chọn cả {0} chỗ ({1}{2}L)", n, MOD, SHIFT)));
  }
  const grow = document.createElement("span");
  grow.className = "grow";
  parts.push(grow);
  if (settings.wrap) parts.push(statusItem(t("Tự xuống dòng"), () => toggleSetting("wrap"), t("Tắt tự xuống dòng ({0}Z)", ALT)));
  if (previewKind(tb.path, tb.language)) {
    const pvLabel = previewKind(tb.path, tb.language) === "csv" ? t("Xem dạng bảng") : t("Xem trước");
    const pv = statusItem(isPreviewOn() ? t("Đóng xem trước") : pvLabel, runPreview, t("Xem trước Markdown / HTML"));
    if (isPreviewOn()) pv.classList.add("on");
    parts.push(pv);
  }
  if (wordCount !== null) parts.push(statusItem(t("{0} từ", wordCount.toLocaleString(LOCALE)), () => runCommand("count"), t("Đếm từ & ký tự")));
  const enc = ENCODINGS.find(([l]) => l.toLowerCase() === tb.encoding.toLowerCase())?.[1].split(" · ")[0] ?? tb.encoding;
  parts.push(statusItem(enc + (tb.bom ? " BOM" : ""), encodingMenu, t("Bảng mã")));
  parts.push(statusItem(tb.lineEnding, lineEndingMenu, t("Kiểu xuống dòng")));
  parts.push(statusItem(tb.language ?? t("Văn bản"), languageMenu, t("Ngôn ngữ tô màu")));
  const saved = statusItem(t("● Phiên đã lưu"));
  saved.className = "session";
  saved.title = t("Tab và nội dung chưa lưu được giữ lại khi tắt app");
  parts.push(saved);
  el.status.replaceChildren(...parts);
}

onEditorUpdate((u: ViewUpdate) => {
  if (!active) return;
  active.state = u.state;
  if (u.docChanged) {
    onDocChanged(u.changes);
    schedulePreview();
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
    console.error(t("Không lưu được phiên làm việc"), e);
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
  // đọc mọi file và thư mục cùng lúc (không chờ từng cái), rồi mới dựng tab theo đúng thứ tự
  const folder = settings.folder;
  const folderReady = folder
    ? api.pathKind(folder).then((k) => (k === "dir" ? tree.setRoot(folder).then(() => true) : false)).catch(() => false)
    : Promise.resolve(false);
  const sessionTabs = s.tabs ?? [];
  const disks = await Promise.all(sessionTabs.map((st) => (st.path ? api.openFile(st.path).catch(() => null) : null)));
  for (const [i, st] of sessionTabs.entries()) {
    const disk = disks[i];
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
  if (!(await folderReady)) settings.folder = null;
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
  await rememberStamps(paths);
  if (dirty) toast(t("{0} tab đang có thay đổi chưa lưu nên không được tải lại", dirty), "warn");
}

// ---------------------------------------------------------------- theo dõi file trên đĩa
/** Dấu "mtime:size" của mỗi file lúc mở / lưu / tải lại gần nhất. */
const stamps = new Map<string, string | null>();
let watching = false;

async function rememberStamps(paths: (string | null)[]) {
  const list = paths.filter((p): p is string => !!p);
  if (!list.length) return;
  const got = await api.fileStamps(list).catch(() => null);
  if (got) list.forEach((p, i) => stamps.set(p, got[i]));
}

/** Thay nội dung tab bằng bản trên đĩa, chỉ đổi phần khác nhau để giữ con trỏ và vị trí cuộn. */
function applyDiskText(tab: Tab, doc: OpenedDoc) {
  const old = tab.state.doc.toString();
  const next = doc.text;
  const atEnd = tab.state.selection.main.head === old.length && old.length > 0;
  let p = 0;
  const max = Math.min(old.length, next.length);
  while (p < max && old.charCodeAt(p) === next.charCodeAt(p)) p++;
  let s = 0;
  while (s < max - p && old.charCodeAt(old.length - 1 - s) === next.charCodeAt(next.length - 1 - s)) s++;
  const spec: TransactionSpec = { changes: { from: p, to: old.length - s, insert: next.slice(p, next.length - s) }, userEvent: "reload" };
  // con trỏ đang ở cuối file (đang theo dõi log): giữ ở cuối, kiểu tail -f
  if (atEnd) Object.assign(spec, { selection: { anchor: next.length }, scrollIntoView: true });
  updateTab(tab, spec);
  Object.assign(tab, { saved: tab.state.doc, encoding: doc.encoding, bom: doc.bom, lineEnding: doc.lineEnding, metaDirty: false });
}

async function checkDisk() {
  if (watching || !settings.autoReload) return;
  const list = [...new Set(tabs.map((tb) => tb.path).filter((p): p is string => !!p))];
  if (!list.length) return;
  watching = true;
  try {
    const got = await api.fileStamps(list);
    for (let i = 0; i < list.length; i++) {
      const path = list[i];
      const now = got[i];
      if (!stamps.has(path)) {
        stamps.set(path, now);
        continue;
      }
      if (stamps.get(path) === now) continue;
      stamps.set(path, now);
      const tab = tabs.find((tb) => tb.path === path);
      if (!tab) continue;
      if (now === null) {
        toast(t("\"{0}\" đã bị xoá hoặc đổi tên bên ngoài. Lưu lại để giữ nội dung.", tab.name), "warn");
        tab.metaDirty = true;
        renderAll();
        continue;
      }
      if (isDirty(tab)) {
        const ok = await confirmDialog(t("\"{0}\" vừa được sửa bên ngoài, trong khi bạn cũng đang sửa. Tải lại bản trên đĩa và bỏ thay đổi của bạn?", tab.name), t("Tải lại"));
        if (!ok) continue;
      }
      try {
        applyDiskText(tab, await api.openFile(path));
        if (tab === active) refreshPreview();
      } catch (e) {
        toast(String(e), "error");
      }
    }
    renderAll();
  } finally {
    watching = false;
  }
}

if (isTauri) {
  window.addEventListener("focus", () => void checkDisk());
  // chỉ kiểm tra khi cửa sổ đang được dùng, để không tốn pin
  window.setInterval(() => document.hasFocus() && void checkDisk(), 2000);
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
  "find", "replace", "find-in-files", "find-next", "find-prev", "find-selected", "goto-line", "settings", "preview",
]);

export { isMac };
