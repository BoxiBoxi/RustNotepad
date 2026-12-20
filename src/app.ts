// Lõi giao diện RustNotepad: tab, lệnh, thanh trạng thái, phiên làm việc.
import { EditorSelection, EditorState, Text, TransactionSpec } from "@codemirror/state";
import { EditorView, ViewUpdate } from "@codemirror/view";
import { gotoLine, openSearchPanel } from "@codemirror/search";
import { LanguageDescription } from "@codemirror/language";
import { api, ENCODINGS, LineEnding, OpenedDoc } from "./api";
import {
  createState, languageByName, languageConf, languageForFile, languageList, loadLanguage,
  onEditorUpdate, whitespaceConf, whitespaceExtension, wrapConf, wrapExtension,
} from "./editor";
import { openPalette, PaletteItem } from "./palette";
import { FileTree } from "./sidebar";
import { fileBadge } from "./badge";
import {
  ALT, basename, confirmDialog, dirname, isMac, isWindows, MOD, pickFiles, pickFolder,
  pickSavePath, setWindowTitle, SHIFT,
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
};

const DEFAULT_EOL: LineEnding = isWindows ? "CRLF" : "LF";
const MAX_RECENT = 20;

let tabs: Tab[] = [];
let active: Tab | null = null;
let nextId = 1;

const el = {
  tabs: document.getElementById("tabs")!,
  openList: document.getElementById("open-list")!,
  openCount: document.getElementById("open-count")!,
  status: document.getElementById("status")!,
  title: document.getElementById("win-title")!,
  toast: document.getElementById("toast")!,
};

export const view = new EditorView({
  parent: document.getElementById("editor")!,
  state: createState("", settings),
});

const tree = new FileTree(document.getElementById("tree")!, (p) => void openPath(p), () => void openFolderDialog());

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
    ],
  });
  const top = tab.scrollTop;
  requestAnimationFrame(() => (view.scrollDOM.scrollTop = top));
  tree.setActive(tab.path);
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
  folderFilesCache = null;
  tree.setActive(active?.path ?? null);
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
  ["unique", "Xoá dòng trùng", "Dòng"],
  ["remove_empty", "Xoá dòng trống", "Dòng"],
  ["trim_trailing", "Xoá khoảng trắng cuối dòng", "Dòng"],
  ["reverse", "Đảo thứ tự dòng", "Dòng"],
  ["upper", "CHỮ HOA", "Kiểu chữ"],
  ["lower", "chữ thường", "Kiểu chữ"],
  ["title", "Viết Hoa Đầu Từ", "Kiểu chữ"],
  ["camel", "camelCase", "Kiểu chữ"],
  ["pascal", "PascalCase", "Kiểu chữ"],
  ["snake", "snake_case", "Kiểu chữ"],
  ["kebab", "kebab-case", "Kiểu chữ"],
  ["constant", "CONSTANT_CASE", "Kiểu chữ"],
  ["base64_encode", "Mã hoá Base64", "Mã hoá"],
  ["base64_decode", "Giải mã Base64", "Mã hoá"],
  ["url_encode", "Mã hoá URL", "Mã hoá"],
  ["url_decode", "Giải mã URL", "Mã hoá"],
  ["nfc", "Chuẩn hoá Unicode dựng sẵn (NFC)", "Tiếng Việt"],
  ["nfd", "Chuẩn hoá Unicode tổ hợp (NFD)", "Tiếng Việt"],
  ["remove_diacritics", "Bỏ dấu tiếng Việt", "Tiếng Việt"],
  ["slug", "Tạo slug URL", "Tiếng Việt"],
  ["json_format", "Format JSON", "JSON"],
  ["json_minify", "Minify JSON", "JSON"],
];

/** Áp công cụ lên các vùng đang chọn, hoặc cả văn bản nếu không chọn gì. */
async function runTool(tool: string, title: string) {
  const st = view.state;
  const picked = st.selection.ranges.filter((r) => !r.empty);
  const targets = picked.length ? picked.map((r) => ({ from: r.from, to: r.to })) : [{ from: 0, to: st.doc.length }];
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

function insertText(text: string) {
  view.dispatch(view.state.replaceSelection(text));
  view.focus();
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

let folderFilesCache: string[] | null = null;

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
  if (settings.folder) {
    folderFilesCache ??= await listFolderFiles(settings.folder);
    const root = settings.folder;
    for (const p of folderFilesCache) {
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
  { id: "find", title: "Tìm / thay", category: "Sửa", hint: `${MOD}F`, run: () => openSearchPanel(view) },
  { id: "goto-line", title: "Đi tới dòng…", category: "Sửa", hint: `${MOD}${ALT}G`, run: () => gotoLine(view) },
  { id: "palette", title: "Bảng lệnh", hidden: true, hint: `${MOD}${SHIFT}P`, run: () => showPalette() },
  { id: "toggle-sidebar", title: "Ẩn/hiện thanh bên", category: "Xem", hint: `${MOD}B`, run: toggleSidebar },
  { id: "toggle-wrap", title: "Bật/tắt tự xuống dòng", category: "Xem", hint: `${ALT}Z`, run: () => toggleSetting("wrap") },
  { id: "toggle-whitespace", title: "Hiện/ẩn ký tự ẩn", category: "Xem", run: () => toggleSetting("whitespace") },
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

function toggleSetting(key: "wrap" | "whitespace") {
  settings[key] = !settings[key];
  view.dispatch({
    effects: key === "wrap" ? wrapConf.reconfigure(wrapExtension(settings.wrap)) : whitespaceConf.reconfigure(whitespaceExtension(settings.whitespace)),
  });
  renderStatus();
  scheduleSession();
}

export function applySettings() {
  const root = document.documentElement;
  if (settings.theme === "auto") delete root.dataset.theme;
  else root.dataset.theme = settings.theme;
  root.style.setProperty("--font-size", `${settings.fontSize}px`);
  document.body.classList.toggle("no-sidebar", !settings.sidebar);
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
  el.openCount.textContent = String(tabs.length);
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
  else if (!sel.empty) parts.push(statusItem(`Đã chọn ${sel.to - sel.from} ký tự`));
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
  if (!tabs.length) return false;
  activateTab(tabs[Math.min(Math.max(0, s.active), tabs.length - 1)]);
  return true;
}

export function ensureTab() {
  if (!tabs.length) addTab({ doc: "" });
}

export const MENU_COMMANDS = new Set([
  "new", "open", "open-folder", "quick-open", "save", "save-as", "close-tab",
  "palette", "toggle-sidebar", "toggle-wrap", "next-tab", "prev-tab",
]);

export { isMac };
