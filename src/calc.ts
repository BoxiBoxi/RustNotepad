// Tính nhanh biểu thức số học (không dùng eval): + - * / % ^, ngoặc, hàm thông dụng, hằng pi / e.
const FUNCS: Record<string, (...a: number[]) => number> = {
  sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log10, ln: Math.log, exp: Math.exp,
  min: Math.min, max: Math.max, pow: Math.pow,
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };

export function evaluate(src: string): number {
  // cho phép dấu phẩy thập phân kiểu Việt khi không phải dấu tách tham số: "1,5 + 2"
  const text = src.replace(/×/g, "*").replace(/÷/g, "/").replace(/(\d),(\d)(?!\d*\s*[,)])/g, "$1.$2").replace(/=\s*$/, "");
  let i = 0;
  const peek = () => {
    while (text[i] === " " || text[i] === "\t") i++;
    return text[i];
  };
  const expect = (c: string) => {
    if (peek() !== c) throw new Error(`Thiếu "${c}"`);
    i++;
  };
  function primary(): number {
    const c = peek();
    if (c === "(") {
      i++;
      const v = expr();
      expect(")");
      return v;
    }
    if (c === "-") { i++; return -factor(); }
    if (c === "+") { i++; return factor(); }
    const num = /^(?:0x[0-9a-f]+|0b[01]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+)/i.exec(text.slice(i));
    if (num) {
      i += num[0].length;
      const s = num[0].toLowerCase();
      const v = s.startsWith("0x") ? parseInt(s, 16) : s.startsWith("0b") ? parseInt(s.slice(2), 2) : parseFloat(s);
      if (peek() === "%") { i++; return v / 100; }
      return v;
    }
    const id = /^[a-z_]\w*/i.exec(text.slice(i));
    if (id) {
      i += id[0].length;
      const name = id[0].toLowerCase();
      if (name in CONSTS) return CONSTS[name];
      const fn = FUNCS[name];
      if (!fn) throw new Error(`Không biết "${id[0]}"`);
      expect("(");
      const args = [expr()];
      while (peek() === ",") { i++; args.push(expr()); }
      expect(")");
      return fn(...args);
    }
    throw new Error("Biểu thức không hợp lệ");
  }
  function factor(): number {
    const base = primary();
    if (peek() === "^" || (text[i] === "*" && text[i + 1] === "*")) {
      i += text[i] === "^" ? 1 : 2;
      return Math.pow(base, factor());
    }
    return base;
  }
  function term(): number {
    let v = factor();
    for (;;) {
      const c = peek();
      if (c === "*" && text[i + 1] !== "*") { i++; v *= factor(); }
      else if (c === "/") { i++; v /= factor(); }
      else if (c === "%") { i++; v %= factor(); }
      else return v;
    }
  }
  function expr(): number {
    let v = term();
    for (;;) {
      const c = peek();
      if (c === "+") { i++; v += term(); }
      else if (c === "-") { i++; v -= term(); }
      else return v;
    }
  }
  const v = expr();
  if (peek() !== undefined) throw new Error("Biểu thức không hợp lệ");
  if (!isFinite(v)) throw new Error("Kết quả không xác định");
  return v;
}

export function formatNumber(v: number): string {
  if (Number.isInteger(v)) return String(v);
  return String(parseFloat(v.toPrecision(12)));
}

/** Các số trong vùng chọn (dùng cho ô tổng ở thanh trạng thái). */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/-?\d+(?:[.,]\d+)?/g)) {
    const s = m[0];
    // "1,234" (phân cách nghìn) và "1,5" (thập phân)
    const v = /^-?\d{1,3}(,\d{3})+$/.test(s) ? parseFloat(s.replace(/,/g, "")) : parseFloat(s.replace(",", "."));
    if (!isNaN(v)) out.push(v);
  }
  return out;
}
