// Lệnh sửa văn bản kiểu Notepad++ / VS Code và bảng phím tắt của editor.
import { EditorSelection, Prec, SelectionRange, StateEffect, StateField } from "@codemirror/state";
import { EditorView, KeyBinding, keymap } from "@codemirror/view";
import { insertBlankLine, moveLineDown, moveLineUp, selectParentSyntax } from "@codemirror/commands";
import { selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import { startCompletion } from "@codemirror/autocomplete";
import { bookmarkLines, toggleBookmarks } from "./decorations";
import { hooks } from "./hooks";

/** Nhân đôi: có vùng chọn thì nhân đôi vùng chọn, không thì nhân đôi dòng. */
export function duplicate(view: EditorView): boolean {
  const st = view.state;
  view.dispatch(
    st.changeByRange((r) => {
      if (r.empty) {
        const line = st.doc.lineAt(r.head);
        return { changes: { from: line.to, insert: "\n" + line.text }, range: EditorSelection.cursor(r.head + line.length + 1) };
      }
      const text = st.sliceDoc(r.from, r.to);
      return { changes: { from: r.to, insert: text }, range: EditorSelection.range(r.to, r.to + text.length) };
    }),
    { userEvent: "input.copyline", scrollIntoView: true },
  );
  return true;
}

/** Nối các dòng đã chọn (hoặc dòng hiện tại với dòng sau) bằng một dấu cách. */
export function joinLines(view: EditorView): boolean {
  const st = view.state;
  const doc = st.doc;
  view.dispatch(
    st.changeByRange((r) => {
      const first = doc.lineAt(r.from);
      let last = doc.lineAt(r.to);
      if (last.number === first.number) {
        if (first.number === doc.lines) return { range: r };
        last = doc.line(first.number + 1);
      } else if (r.to === last.from && last.number > first.number + 1) {
        last = doc.line(last.number - 1);
      }
      const changes = [];
      for (let n = first.number; n < last.number; n++) {
        const cur = doc.line(n);
        const next = doc.line(n + 1);
        const trailing = cur.text.length - cur.text.trimEnd().length;
        const leading = next.text.length - next.text.trimStart().length;
        const joiner = cur.text.trim() && next.text.trim() ? " " : "";
        changes.push({ from: cur.to - trailing, to: next.from + leading, insert: joiner });
      }
      return { changes, range: EditorSelection.cursor(r.from) };
    }),
    { userEvent: "delete.join", scrollIntoView: true },
  );
  return true;
}

/** Chèn dòng trống phía trên, giữ thụt lề. */
export function insertLineAbove(view: EditorView): boolean {
  const st = view.state;
  view.dispatch(
    st.changeByRange((r) => {
      const line = st.doc.lineAt(r.head);
      const indent = /^\s*/.exec(line.text)![0];
      return { changes: { from: line.from, insert: indent + "\n" }, range: EditorSelection.cursor(line.from + indent.length) };
    }),
    { userEvent: "input", scrollIntoView: true },
  );
  return true;
}

/** Thêm con trỏ ở dòng trên / dưới (multi-cursor). */
export function addCursorVertical(view: EditorView, forward: boolean): boolean {
  const sel = view.state.selection;
  const ranges: SelectionRange[] = [...sel.ranges];
  for (const r of sel.ranges) {
    const moved = view.moveVertically(EditorSelection.cursor(r.head, r.assoc, r.bidiLevel ?? undefined, r.goalColumn), forward);
    if (moved.head !== r.head) ranges.push(EditorSelection.cursor(moved.head, moved.assoc, undefined, moved.goalColumn));
  }
  view.dispatch({ selection: EditorSelection.create(ranges, ranges.length - 1), scrollIntoView: true });
  return true;
}

/** Đặt một con trỏ ở cuối mỗi dòng trong vùng chọn (Shift+Alt+I). */
export function cursorsAtLineEnds(view: EditorView): boolean {
  const st = view.state;
  const ranges: SelectionRange[] = [];
  for (const r of st.selection.ranges) {
    if (r.empty) {
      ranges.push(r);
      continue;
    }
    const first = st.doc.lineAt(r.from).number;
    const last = st.doc.lineAt(r.to).number;
    for (let n = first; n <= last; n++) {
      const line = st.doc.line(n);
      if (n === last && r.to === line.from && n > first) break;
      ranges.push(EditorSelection.cursor(n === last ? Math.min(line.to, r.to) : line.to));
    }
  }
  if (!ranges.length) return false;
  view.dispatch({ selection: EditorSelection.create(ranges, ranges.length - 1) });
  return true;
}

export function toggleBookmark(view: EditorView): boolean {
  view.dispatch({ effects: toggleBookmarks.of(view.state.selection.ranges.map((r) => r.head)) });
  return true;
}

export function gotoBookmark(view: EditorView, dir: 1 | -1): boolean {
  const lines = bookmarkLines(view.state);
  if (!lines.length) return false;
  const here = view.state.doc.lineAt(view.state.selection.main.head).from;
  const target = dir > 0 ? lines.find((p) => p > here) ?? lines[0] : [...lines].reverse().find((p) => p < here) ?? lines[lines.length - 1];
  view.dispatch({ selection: EditorSelection.cursor(target), scrollIntoView: true });
  return true;
}

// ---- mở rộng / thu hẹp vùng chọn (Shift+Alt+→ / ←): từ → chuỗi → ngoặc → khối…
const pushSel = StateEffect.define<EditorSelection>();
const clearSel = StateEffect.define<null>();
/** Các vùng chọn trước mỗi lần mở rộng, để thu hẹp lại đúng thứ tự. */
export const selectionStack = StateField.define<EditorSelection[]>({
  create: () => [],
  update(stack, tr) {
    for (const e of tr.effects) {
      if (e.is(pushSel)) return [...stack, e.value];
      if (e.is(clearSel)) return stack.slice(0, -1);
    }
    // gõ chữ hoặc tự di chuyển con trỏ thì bỏ lịch sử
    return tr.docChanged || (tr.selection && !tr.effects.length) ? [] : stack;
  },
});

export function expandSelection(view: EditorView): boolean {
  const before = view.state.selection;
  const main = before.main;
  // lần đầu: chọn từ dưới con trỏ trước khi leo lên cây cú pháp
  if (main.empty) {
    const w = view.state.wordAt(main.head);
    if (w) {
      view.dispatch({ selection: EditorSelection.single(w.from, w.to), effects: pushSel.of(before) });
      return true;
    }
  }
  let next: EditorSelection | null = null;
  selectParentSyntax({ state: view.state, dispatch: (tr) => (next = tr.state.selection) });
  const sel = next as EditorSelection | null;
  if (!sel || sel.eq(before)) {
    // hết cây cú pháp: chọn cả dòng, rồi cả văn bản
    const line = view.state.doc.lineAt(main.from);
    const target = main.from === line.from && main.to >= line.to ? EditorSelection.single(0, view.state.doc.length) : EditorSelection.single(line.from, line.to);
    if (target.eq(before)) return true;
    view.dispatch({ selection: target, effects: pushSel.of(before) });
    return true;
  }
  view.dispatch({ selection: sel, effects: pushSel.of(before) });
  return true;
}

export function shrinkSelection(view: EditorView): boolean {
  const stack = view.state.field(selectionStack, false) ?? [];
  if (!stack.length) return false;
  view.dispatch({ selection: stack[stack.length - 1], effects: clearSel.of(null) });
  return true;
}

const command = (id: string) => () => {
  hooks.runCommand(id);
  return true;
};

const tool = (id: string) => () => {
  hooks.runTool(id);
  return true;
};

/** Phím tắt riêng của RustNotepad, ưu tiên cao hơn phím mặc định của CodeMirror. */
export const editingKeymap: KeyBinding[] = [
  { key: "Mod-d", run: duplicate, preventDefault: true },
  { key: "Mod-Shift-d", run: selectNextOccurrence, preventDefault: true },
  { key: "Mod-Shift-l", run: selectSelectionMatches, preventDefault: true },
  { key: "Mod-j", run: joinLines, preventDefault: true },
  { key: "Mod-Enter", run: insertBlankLine },
  { key: "Mod-Shift-Enter", run: insertLineAbove },
  // Notepad++ trên Windows/Linux; trên Mac ⌘⇧↑ là "chọn tới đầu văn bản" nên giữ nguyên
  { win: "Ctrl-Shift-ArrowUp", linux: "Ctrl-Shift-ArrowUp", run: moveLineUp, preventDefault: true },
  { win: "Ctrl-Shift-ArrowDown", linux: "Ctrl-Shift-ArrowDown", run: moveLineDown, preventDefault: true },
  { key: "Mod-Alt-ArrowUp", run: (v) => addCursorVertical(v, false), preventDefault: true },
  { key: "Mod-Alt-ArrowDown", run: (v) => addCursorVertical(v, true), preventDefault: true },
  { key: "Shift-Alt-i", run: cursorsAtLineEnds, preventDefault: true },
  // Đổi kiểu chữ (giống Notepad++; trên Mac ⌥U là phím chết nên dùng ⌃)
  { key: "Mod-Shift-u", run: tool("upper"), preventDefault: true },
  { key: "Mod-u", run: tool("lower"), preventDefault: true },
  { key: "Alt-u", mac: "Ctrl-u", run: tool("title"), preventDefault: true },
  { key: "Alt-Shift-u", mac: "Ctrl-Shift-u", run: tool("title_blend"), preventDefault: true },
  { key: "Mod-Alt-u", mac: "Ctrl-Alt-u", run: tool("sentence"), preventDefault: true },
  { key: "Mod-Alt-Shift-u", mac: "Ctrl-Alt-Shift-u", run: tool("sentence_blend"), preventDefault: true },
  // Bookmark
  { key: "Mod-F2", run: toggleBookmark, preventDefault: true },
  { key: "F2", run: (v) => gotoBookmark(v, 1), preventDefault: true },
  { key: "Shift-F2", run: (v) => gotoBookmark(v, -1), preventDefault: true },
  { key: "Ctrl-Space", run: startCompletion },
  // Mở rộng / thu hẹp vùng chọn (VS Code)
  { key: "Shift-Alt-ArrowRight", mac: "Ctrl-Shift-Cmd-ArrowRight", run: expandSelection, preventDefault: true },
  { key: "Shift-Alt-ArrowLeft", mac: "Ctrl-Shift-Cmd-ArrowLeft", run: shrinkSelection, preventDefault: true },
  // Tính nhanh biểu thức đang chọn
  { key: "Mod-Shift-y", run: command("calc"), preventDefault: true },
];

export const editingKeys = [selectionStack, Prec.high(keymap.of(editingKeymap))];

