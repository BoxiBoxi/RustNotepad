// CSV / TSV: đọc, nhận dấu phân cách, tô màu từng cột trong editor (kiểu Rainbow CSV),
// và ngôn ngữ "CSV" / "TSV" để hiện ở thanh trạng thái và bật xem dạng bảng.
import { LanguageDescription, LanguageSupport, StreamLanguage } from "@codemirror/language";
import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";

export const CSV_COLORS = 8;
const DELIMS = [",", ";", "\t", "|"];

/** Đoán dấu phân cách: dấu nào cho số cột đều nhau và nhiều nhất trên vài chục dòng đầu. */
export function detectDelimiter(text: string, fallback = ","): string {
  const lines = text.split(/\r?\n/, 40).filter((l) => l.trim());
  if (!lines.length) return fallback;
  let best = fallback;
  let bestScore = 0;
  for (const d of DELIMS) {
    const counts = lines.map((l) => splitLine(l, d).length);
    const first = counts[0];
    if (first < 2) continue;
    const same = counts.filter((c) => c === first).length / counts.length;
    const score = same * 10 + Math.min(first, 50) / 50;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

/** Tách một dòng thành các ô (tôn trọng dấu nháy kép), trả về vị trí [from, to) của từng ô trong dòng. */
export function fieldRanges(line: string, delim: string): [number, number][] {
  const out: [number, number][] = [];
  let start = 0;
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQuote && line[i + 1] === '"') i++;
      else inQuote = !inQuote;
    } else if (c === delim && !inQuote) {
      out.push([start, i]);
      start = i + 1;
    }
  }
  out.push([start, line.length]);
  return out;
}

function unquote(cell: string) {
  const t = cell.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1).replace(/""/g, '"');
  return cell;
}

function splitLine(line: string, delim: string) {
  return fieldRanges(line, delim).map(([a, b]) => unquote(line.slice(a, b)));
}

export interface CsvTable {
  rows: string[][];
  /** Số dòng (bắt đầu từ 1) trong file của mỗi hàng, để bấm hàng thì nhảy tới dòng đó */
  lines: number[];
  columns: number;
  truncated: boolean;
}

/** Đọc cả văn bản; ô có xuống dòng bên trong dấu nháy vẫn được ghép đúng. */
export function parseCsv(text: string, delim: string, maxRows = Infinity): CsvTable {
  const rows: string[][] = [];
  const lines: number[] = [];
  let row: string[] = [];
  let cell = "";
  let inQuote = false;
  let line = 1;
  let rowLine = 1;
  let columns = 0;
  let truncated = false;
  const endRow = () => {
    row.push(cell);
    cell = "";
    if (!(row.length === 1 && row[0] === "")) {
      rows.push(row);
      lines.push(rowLine);
      if (row.length > columns) columns = row.length;
    }
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuote) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuote = false;
      } else {
        if (c === "\n") line++;
        cell += c;
      }
    } else if (c === '"' && cell.trim() === "") {
      inQuote = true;
      cell = "";
    } else if (c === delim) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endRow();
      line++;
      rowLine = line;
      if (rows.length >= maxRows) {
        truncated = i < text.length - 1;
        break;
      }
    } else cell += c;
  }
  if (!truncated && (cell !== "" || row.length)) endRow();
  return { rows, lines, columns, truncated };
}

// ---- tô màu cột trong editor

const colMarks = Array.from({ length: CSV_COLORS }, (_, i) => Decoration.mark({ class: `cm-csv-c${i}` }));
const delimMark = Decoration.mark({ class: "cm-csv-sep" });

function rainbow(delim: string | null) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      delim: string;
      constructor(view: EditorView) {
        this.delim = delim ?? detectDelimiter(view.state.sliceDoc(0, 20000));
        this.decorations = this.build(view);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
      }
      build(view: EditorView) {
        const b = new RangeSetBuilder<Decoration>();
        for (const { from, to } of view.visibleRanges) {
          let pos = from;
          while (pos <= to) {
            const line = view.state.doc.lineAt(pos);
            if (line.length > 0 && line.length < 20000) {
              const fields = fieldRanges(line.text, this.delim);
              fields.forEach(([a, z], i) => {
                if (z > a) b.add(line.from + a, line.from + z, colMarks[i % CSV_COLORS]);
                if (i < fields.length - 1) b.add(line.from + z, line.from + z + 1, delimMark);
              });
            }
            pos = line.to + 1;
          }
        }
        return b.finish();
      }
    },
    { decorations: (v) => v.decorations },
  );
}

const plain = StreamLanguage.define({
  name: "csv",
  token(stream) {
    stream.skipToEnd();
    return null;
  },
});

export const csvLanguages = [
  LanguageDescription.of({
    name: "CSV",
    extensions: ["csv"],
    load: async () => new LanguageSupport(plain, rainbow(null)),
  }),
  LanguageDescription.of({
    name: "TSV",
    extensions: ["tsv", "tab"],
    load: async () => new LanguageSupport(plain, rainbow("\t")),
  }),
  LanguageDescription.of({
    name: "PSV",
    extensions: ["psv"],
    load: async () => new LanguageSupport(plain, rainbow("|")),
  }),
];

export const delimiterFor = (language: string | null, text: string) =>
  language === "TSV" ? "\t" : language === "PSV" ? "|" : detectDelimiter(text);

// ---- chuyển đổi

export function csvToJson(text: string, delim: string): string {
  const { rows } = parseCsv(text, delim);
  if (!rows.length) return "[]";
  const [head, ...body] = rows;
  const keys = head.map((h, i) => h.trim() || `column${i + 1}`);
  const asValue = (s: string): unknown => {
    const t = s.trim();
    if (/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(t)) return Number(t);
    if (t === "true" || t === "false") return t === "true";
    if (t === "") return null;
    return s;
  };
  return JSON.stringify(
    body.map((r) => Object.fromEntries(keys.map((k, i) => [k, asValue(r[i] ?? "")]))),
    null,
    2,
  );
}

const width = (s: string) => [...s].length;

export function csvToMarkdown(text: string, delim: string): string {
  const { rows, columns } = parseCsv(text, delim);
  if (!rows.length) return "";
  const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  const cells = rows.map((r) => Array.from({ length: columns }, (_, i) => esc(r[i] ?? "")));
  const w = Array.from({ length: columns }, (_, i) => Math.max(3, ...cells.map((r) => width(r[i]))));
  const fmt = (r: string[]) => "| " + r.map((c, i) => c + " ".repeat(w[i] - width(c))).join(" | ") + " |";
  return [fmt(cells[0]), "| " + w.map((n) => "-".repeat(n)).join(" | ") + " |", ...cells.slice(1).map(fmt)].join("\n") + "\n";
}

/** Căn thẳng cột bằng cách thêm dấu cách sau mỗi ô (giữ nguyên dấu phân cách và dấu nháy). */
export function alignColumns(text: string, delim: string): string {
  const lines = text.split(/\r?\n/);
  const split = lines.map((l) => {
    const r = fieldRanges(l, delim);
    return r.map(([a, b]) => l.slice(a, b).trim());
  });
  const w: number[] = [];
  for (const r of split) r.forEach((c, i) => (w[i] = Math.max(w[i] ?? 0, width(c))));
  const sep = delim === "\t" ? "\t" : delim + " ";
  return split
    .map((r, li) => (lines[li].trim() === "" ? lines[li] : r.map((c, i) => (i < r.length - 1 ? c + " ".repeat(w[i] - width(c)) : c)).join(sep)))
    .join("\n");
}

/** Bỏ khoảng trắng thừa quanh các ô (ngược với căn cột). */
export function compactColumns(text: string, delim: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => fieldRanges(l, delim).map(([a, b]) => l.slice(a, b).trim()).join(delim))
    .join("\n");
}
