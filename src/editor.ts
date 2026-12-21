// Cấu hình CodeMirror 6: phần mở rộng, màu cú pháp (theo biến CSS), ngôn ngữ.
import { Compartment, EditorState, Extension } from "@codemirror/state";
import {
  EditorView, crosshairCursor, drawSelection, dropCursor, highlightActiveLine,
  highlightActiveLineGutter, highlightSpecialChars, highlightWhitespace, keymap,
  lineNumbers, rectangularSelection, ViewUpdate,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  autocompletion, closeBrackets, closeBracketsKeymap, completeAnyWord, CompletionContext, completionKeymap,
} from "@codemirror/autocomplete";
import { editorDecorations } from "./decorations";
import { editingKeys } from "./editing";
import { lang } from "./i18n";
import {
  bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput,
  LanguageDescription, syntaxHighlighting,
} from "@codemirror/language";
import { languages as builtinLanguages } from "@codemirror/language-data";
import { csvLanguages } from "./csv";
import { indentationMarkers } from "@replit/codemirror-indentation-markers";

const languages = [...builtinLanguages, ...csvLanguages];
import { tags as t } from "@lezer/highlight";

export const languageConf = new Compartment();
export const wrapConf = new Compartment();
export const whitespaceConf = new Compartment();
export const autocompleteConf = new Compartment();
export const bracketsConf = new Compartment();
export const vimConf = new Compartment();
export const minimapConf = new Compartment();

export interface EditorOptions {
  wrap: boolean;
  whitespace: boolean;
  autocomplete: boolean;
  closeBrackets: boolean;
  vim: boolean;
  minimap: boolean;
}

/** Gợi ý từ có trong văn bản: tự bật khi đã gõ từ 3 ký tự, hoặc Ctrl+Space. */
function wordCompletion(ctx: CompletionContext) {
  const w = ctx.matchBefore(/[\p{L}\p{N}_$]+/u);
  if (!ctx.explicit && (!w || w.to - w.from < 3)) return null;
  return completeAnyWord(ctx);
}

export const autocompleteExtension = (on: boolean): Extension =>
  autocompletion({ activateOnTyping: on, icons: false, maxRenderedOptions: 50 });
export const bracketsExtension = (on: boolean): Extension => (on ? closeBrackets() : []);
// Vim và minimap ít người bật nhưng nặng (Vim chiếm khoảng 1/3 gói JS), nên chỉ nạp khi cần:
// lúc chưa nạp xong, phần mở rộng tương ứng tạm là rỗng; app gọi loadOptional rồi cấu hình lại.
let vimMod: typeof import("@replit/codemirror-vim") | null = null;
let minimapMod: typeof import("@replit/codemirror-minimap") | null = null;

/** Nạp Vim / minimap nếu đang bật mà chưa có; trả về true khi vừa nạp thêm (cần cấu hình lại editor). */
export async function loadOptional(opts: { vim: boolean; minimap: boolean }): Promise<boolean> {
  const jobs: Promise<unknown>[] = [];
  if (opts.vim && !vimMod) jobs.push(import("@replit/codemirror-vim").then((m) => (vimMod = m)));
  if (opts.minimap && !minimapMod) jobs.push(import("@replit/codemirror-minimap").then((m) => (minimapMod = m)));
  if (!jobs.length) return false;
  await Promise.all(jobs);
  return true;
}

export const vimExtension = (on: boolean): Extension => (on && vimMod ? vimMod.vim({ status: true }) : []);
export const minimapExtension = (on: boolean): Extension =>
  on && minimapMod
    ? minimapMod.showMinimap.compute([], () => ({
        create: () => ({ dom: Object.assign(document.createElement("div"), { className: "rnp-minimap" }) }),
        displayText: "blocks",
        showOverlay: "mouse-over",
      }))
    : [];

let updateHandler: (u: ViewUpdate) => void = () => {};
export function onEditorUpdate(fn: (u: ViewUpdate) => void) {
  updateHandler = fn;
}

// Chữ tiếng Việt cho khung tìm/thay và "đi tới dòng" của CodeMirror
const phrases = lang !== "vi" ? [] : EditorState.phrases.of({
  "Find": "Tìm",
  "Replace": "Thay bằng",
  "next": "Tiếp",
  "previous": "Trước",
  "all": "Tất cả",
  "match case": "Hoa/thường",
  "by word": "Cả từ",
  "regexp": "Regex",
  "replace": "Thay",
  "replace all": "Thay hết",
  "close": "Đóng",
  "current match": "vùng khớp hiện tại",
  "replaced $ matches": "đã thay $ chỗ",
  "replaced match on line $": "đã thay ở dòng $",
  "on line": "ở dòng",
  "Go to line": "Đi tới dòng",
  "go": "Đi",
  "Folded lines": "Dòng đã thu gọn",
  "Unfolded lines": "Dòng đã mở",
  "folded code": "đoạn đã thu gọn",
  "Fold line": "Thu gọn",
  "Unfold line": "Mở rộng",
  "Control character": "Ký tự điều khiển",
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword, t.definitionKeyword, t.modifier, t.self], color: "var(--k)" },
  { tag: [t.string, t.special(t.string), t.character, t.inserted, t.attributeValue], color: "var(--s)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName))], color: "var(--f)" },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: "var(--t)" },
  { tag: [t.number, t.bool, t.atom, t.null, t.constant(t.name), t.standard(t.name)], color: "var(--n)" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--c)", fontStyle: "italic" },
  { tag: [t.macroName, t.meta, t.annotation, t.processingInstruction, t.regexp, t.escape], color: "var(--m)" },
  { tag: [t.propertyName, t.attributeName, t.labelName], color: "var(--p)" },
  { tag: t.heading, color: "var(--k)", fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "var(--f)", textDecoration: "underline" },
  { tag: [t.deleted, t.invalid], color: "var(--del)" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--win)", color: "var(--text)" },
  ".cm-scroller": { fontFamily: "var(--editor-font, var(--mono))", lineHeight: "1.6", fontSize: "var(--font-size)" },
  ".cm-content": { caretColor: "var(--accent)", paddingTop: "8px", paddingBottom: "40vh" },
  ".cm-gutters": { backgroundColor: "var(--win)", color: "var(--faint)", border: "none", paddingLeft: "6px" },
  ".cm-activeLine": { backgroundColor: "var(--cur-line)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--text)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "var(--sel) !important" },
  ".cm-selectionMatch": { backgroundColor: "var(--mark)", outline: "1px solid var(--mark-b)", borderRadius: "2px" },
  ".cm-searchMatch": { backgroundColor: "var(--mark)", outline: "1px solid var(--mark-b)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--sel)" },
  ".cm-matchingBracket": { backgroundColor: "var(--mark)", outline: "1px solid var(--mark-b)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--accent-soft)", color: "var(--accent)", border: "none", padding: "0 6px" },
  ".cm-foldGutter .cm-gutterElement": { color: "var(--faint)" },
  ".cm-panels": { backgroundColor: "var(--side)", color: "var(--text)", fontFamily: "var(--ui)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--line)" },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--line)" },
  ".cm-panel.cm-search": { padding: "8px 10px", fontSize: "12.5px" },
  ".cm-panel.cm-search label": { fontSize: "12px", color: "var(--muted)" },
  ".cm-textfield": {
    backgroundColor: "var(--win)", color: "var(--text)", border: "1px solid var(--line)",
    borderRadius: "6px", padding: "3px 8px", fontFamily: "var(--mono)", fontSize: "12.5px",
  },
  ".cm-textfield:focus": { outline: "none", borderColor: "var(--accent)", boxShadow: "0 0 0 3px var(--accent-soft)" },
  ".cm-button": {
    backgroundImage: "none", backgroundColor: "var(--btn)", color: "var(--text)",
    border: "1px solid var(--line)", borderRadius: "6px", padding: "2px 10px", fontSize: "12px",
  },
  ".cm-button:active": { backgroundColor: "var(--accent)", color: "#fff" },
  ".cm-panel.cm-search [name=close]": { color: "var(--muted)", fontSize: "18px" },
  ".cm-tooltip": { backgroundColor: "var(--pop)", border: "1px solid var(--pop-b)", borderRadius: "8px" },
  ".cm-highlightSpace": { backgroundImage: "radial-gradient(circle at 50% 55%, var(--faint) 12%, transparent 13%)" },
  ".cm-highlightTab": { backgroundImage: "none", position: "relative" },
  ".cm-specialChar": { color: "var(--del)" },
  ".cm-markAll": { backgroundColor: "var(--markall)", borderRadius: "2px" },
  ".cm-bookmark-gutter": { width: "14px" },
  ".cm-bookmark-gutter .cm-gutterElement": { cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" },
  ".cm-bookmark": { width: "8px", height: "8px", borderRadius: "50%", backgroundColor: "var(--accent)" },
  ".cm-tooltip.cm-tooltip-autocomplete": { padding: "3px", boxShadow: "var(--shadow)" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--mono)", fontSize: "12.5px", maxHeight: "16em" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "2px 8px", borderRadius: "4px" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "var(--accent)", color: "#fff" },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "700" },
});

export function createState(doc: string, opts: EditorOptions): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      // Vim phải đứng đầu để bắt phím trước các keymap khác
      vimConf.of(vimExtension(opts.vim)),
      lineNumbers(),
      highlightActiveLineGutter(),
      // hiện cả ký tự zero-width, khoảng trắng lạ (U+00A0, U+200B…)
      highlightSpecialChars({ addSpecialChars: /[\u00a0\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\ufeff]/ }),
      history(),
      foldGutter({ openText: "▾", closedText: "▸" }),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      syntaxHighlighting(highlight),
      bracketMatching(),
      rectangularSelection(), // Alt + kéo chuột = chọn theo cột
      crosshairCursor(),
      highlightActiveLine(),
      editorDecorations,
      editingKeys,
      indentationMarkers({ thickness: 1, colors: { light: "#00000014", dark: "#ffffff14", activeLight: "#00000033", activeDark: "#ffffff38" } }),
      keymap.of([...closeBracketsKeymap, ...completionKeymap, ...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
      EditorState.languageData.of(() => [{ autocomplete: wordCompletion }]),
      autocompleteConf.of(autocompleteExtension(opts.autocomplete)),
      bracketsConf.of(bracketsExtension(opts.closeBrackets)),
      minimapConf.of(minimapExtension(opts.minimap)),
      languageConf.of([]),
      wrapConf.of(opts.wrap ? EditorView.lineWrapping : []),
      whitespaceConf.of(opts.whitespace ? highlightWhitespace() : []),
      phrases,
      theme,
      EditorView.updateListener.of((u) => updateHandler(u)),
    ],
  });
}

export const wrapExtension = (on: boolean): Extension => (on ? EditorView.lineWrapping : []);
export const whitespaceExtension = (on: boolean): Extension => (on ? highlightWhitespace() : []);

export const languageList = languages;

export async function loadLanguage(desc: LanguageDescription | null): Promise<Extension> {
  if (!desc) return [];
  return desc.support ?? (await desc.load());
}

export function languageForFile(filename: string): LanguageDescription | null {
  return LanguageDescription.matchFilename(languages, filename);
}

export function languageByName(name: string): LanguageDescription | null {
  return languages.find((l) => l.name === name) ?? null;
}

/** Phần mở rộng cho một bên của khung so sánh: tô màu cú pháp, số dòng, chỉ đọc. */
export function compareExtensions(language: Extension, wrap: boolean): Extension[] {
  return [
    lineNumbers(),
    highlightSpecialChars({ addSpecialChars: /[\u00a0\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\ufeff]/ }),
    drawSelection(),
    syntaxHighlighting(highlight),
    EditorState.readOnly.of(true),
    wrap ? EditorView.lineWrapping : [],
    language,
    phrases,
    theme,
  ];
}
