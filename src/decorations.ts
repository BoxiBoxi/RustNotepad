// Trang trí trong editor: tô sáng chỗ trùng với vùng chọn (smart highlight), tô kết quả tìm,
// đánh dấu (Mark) và bookmark dòng.
import { CharCategory, EditorState, RangeSet, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, gutter, GutterMarker, ViewPlugin, ViewUpdate } from "@codemirror/view";
import { SearchCursor, SearchQuery } from "@codemirror/search";

const MAX_DECORATIONS = 3000;

// ---------------------------------------------------------------- kết quả tìm

/** Truy vấn đang hiển thị (dùng chung cho mọi tab). */
let highlightQuery: SearchQuery | null = null;
export const refreshSearch = StateEffect.define<null>();

export function setHighlightQuery(view: EditorView, q: SearchQuery | null) {
  highlightQuery = q && q.valid ? q : null;
  view.dispatch({ effects: refreshSearch.of(null) });
}

const matchDeco = Decoration.mark({ class: "cm-searchMatch" });
const currentDeco = Decoration.mark({ class: "cm-searchMatch cm-searchMatch-selected" });

const searchHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || u.transactions.some((t) => t.effects.some((e) => e.is(refreshSearch)))) {
        this.decorations = this.build(u.view);
      }
    }
    build(view: EditorView): DecorationSet {
      const q = highlightQuery;
      if (!q) return Decoration.none;
      const b = new RangeSetBuilder<Decoration>();
      const sel = view.state.selection.main;
      let last = 0;
      let n = 0;
      for (const { from, to } of view.visibleRanges) {
        const start = view.state.doc.lineAt(from).from;
        const end = view.state.doc.lineAt(to).to;
        const cursor = q.getCursor(view.state, Math.max(start, last), end);
        for (let r = cursor.next(); !r.done; r = cursor.next()) {
          const m = r.value;
          if (m.from === m.to || m.from < last) continue;
          b.add(m.from, m.to, m.from === sel.from && m.to === sel.to ? currentDeco : matchDeco);
          last = m.to;
          if (++n > MAX_DECORATIONS) return b.finish();
        }
      }
      return b.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

// ---------------------------------------------------------------- smart highlight

interface SmartQuery {
  text: string;
  word: boolean;
  from: number;
  to: number;
}

function isWordAt(state: EditorState, from: number, to: number) {
  const cat = state.charCategorizer(from);
  const before = from > 0 ? cat(state.sliceDoc(from - 1, from)) : CharCategory.Space;
  const after = to < state.doc.length ? cat(state.sliceDoc(to, to + 1)) : CharCategory.Space;
  return before !== CharCategory.Word && after !== CharCategory.Word;
}

/** Vùng chọn hiện tại có đủ điều kiện để tô các chỗ trùng không. */
function smartQuery(state: EditorState): SmartQuery | null {
  const sel = state.selection;
  if (sel.ranges.length > 1) return null;
  const { from, to } = sel.main;
  if (from === to || to - from > 200) return null;
  const text = state.sliceDoc(from, to);
  if (text.includes("\n") || !text.trim()) return null;
  const cat = state.charCategorizer(from);
  const allWord = [...text].every((c) => cat(c) === CharCategory.Word);
  const word = allWord && isWordAt(state, from, to);
  if (!word && text.length < 2) return null;
  return { text, word, from, to };
}

const fold = (s: string) => s.toLowerCase();

function* smartMatches(state: EditorState, q: SmartQuery, from: number, to: number) {
  const cursor = new SearchCursor(state.doc, q.text, from, to, fold);
  for (let r = cursor.next(); !r.done; r = cursor.next()) {
    const m = r.value;
    if (q.word && !isWordAt(state, m.from, m.to)) continue;
    yield m;
  }
}

/** Số chỗ trùng với vùng chọn trong cả văn bản (để hiện ở thanh trạng thái). */
export function countSelectionMatches(state: EditorState): number {
  const q = smartQuery(state);
  if (!q || state.doc.length > 5_000_000) return 0;
  let n = 0;
  for (const _ of smartMatches(state, q, 0, state.doc.length)) if (++n >= 99999) break;
  return n;
}

const smartDeco = Decoration.mark({ class: "cm-selectionMatch" });

const smartHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged) this.decorations = this.build(u.view);
    }
    build(view: EditorView): DecorationSet {
      const q = smartQuery(view.state);
      if (!q) return Decoration.none;
      const b = new RangeSetBuilder<Decoration>();
      let last = 0;
      let n = 0;
      for (const { from, to } of view.visibleRanges) {
        for (const m of smartMatches(view.state, q, Math.max(from, last), to)) {
          if (m.from === q.from && m.to === q.to) continue;
          b.add(m.from, m.to, smartDeco);
          last = m.to;
          if (++n > MAX_DECORATIONS) return b.finish();
        }
      }
      return b.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

// ---------------------------------------------------------------- đánh dấu (Mark)

export const addMarks = StateEffect.define<{ from: number; to: number }[]>();
export const clearMarks = StateEffect.define<null>();
const markDeco = Decoration.mark({ class: "cm-markAll" });

export const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(clearMarks)) deco = Decoration.none;
      else if (e.is(addMarks)) deco = deco.update({ add: e.value.map((r) => markDeco.range(r.from, r.to)), sort: true });
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function markedRanges(state: EditorState): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  state.field(marksField, false)?.between(0, state.doc.length, (from, to) => {
    out.push({ from, to });
  });
  return out;
}

// ---------------------------------------------------------------- bookmark

class BookmarkMarker extends GutterMarker {
  toDOM() {
    const d = document.createElement("div");
    d.className = "cm-bookmark";
    return d;
  }
}
const bookmarkMarker = new BookmarkMarker();

/** Bật/tắt bookmark ở các dòng chứa các vị trí này. */
export const toggleBookmarks = StateEffect.define<number[]>();
export const clearBookmarks = StateEffect.define<null>();

export const bookmarkField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(clearBookmarks)) set = RangeSet.empty;
      if (!e.is(toggleBookmarks)) continue;
      const doc = tr.state.doc;
      const lines = [...new Set(e.value.map((p) => doc.lineAt(p).from))];
      for (const lineFrom of lines) {
        const line = doc.lineAt(lineFrom);
        let has = false;
        set.between(line.from, line.to, () => {
          has = true;
        });
        set = has
          ? set.update({ filter: (from) => from < line.from || from > line.to })
          : set.update({ add: [bookmarkMarker.range(line.from)], sort: true });
      }
    }
    return set;
  },
});

/** Vị trí đầu các dòng có bookmark, theo thứ tự. */
export function bookmarkLines(state: EditorState): number[] {
  const out: number[] = [];
  const set = state.field(bookmarkField, false);
  if (!set) return out;
  for (let it = set.iter(); it.value; it.next()) {
    const p = state.doc.lineAt(it.from).from;
    if (out[out.length - 1] !== p) out.push(p);
  }
  return out;
}

const bookmarkGutter = gutter({
  class: "cm-bookmark-gutter",
  markers: (v) => v.state.field(bookmarkField),
  initialSpacer: () => bookmarkMarker,
  domEventHandlers: {
    mousedown(view, line) {
      view.dispatch({ effects: toggleBookmarks.of([line.from]) });
      return true;
    },
  },
});

export const editorDecorations = [searchHighlighter, smartHighlighter, marksField, bookmarkField, bookmarkGutter];
