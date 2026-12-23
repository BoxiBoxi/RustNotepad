// Định dạng ngày giờ theo mẫu người dùng nhập, vd "YYYY-MM-DD HH24:MI:SS".
// Nhận cả kiểu Oracle/PostgreSQL (HH24, MI, SS) lẫn kiểu quen dùng khác (yyyy-MM-dd HH:mm:ss).

export const DEFAULT_DATE_FORMAT = "YYYY-MM-DD HH24:MI:SS";

// Chữ trong "…", '…' hoặc […] được giữ nguyên. Mẫu dài đứng trước mẫu ngắn.
const TOKENS =
  /"([^"]*)"|'([^']*)'|\[([^\]]*)\]|YYYY|yyyy|YY|yy|MONTH|Month|month|MON|Mon|mon|MM|DAY|Day|day|DY|Dy|dy|DD|dd|HH24|hh24|HH12|hh12|HH|hh|MI|mi|mm|SSS|FF3|ff3|SS|ss|TZH|TZM|AM|PM|am|pm|[MDdHhms]/g;

const LETTER = /\p{L}/u;
const pad = (n: number, len = 2) => String(n).padStart(len, "0");

/** Theo kiểu chữ của mẫu: MONTH → DECEMBER, month → december, Month → giữ nguyên. */
function matchCase(token: string, text: string) {
  if (token === token.toUpperCase()) return text.toLocaleUpperCase();
  return token === token.toLowerCase() ? text.toLocaleLowerCase() : text;
}

export function formatDate(d: Date, format: string, locale?: string): string {
  const bare = format.replace(/"[^"]*"|'[^']*'|\[[^\]]*\]/g, " ");
  // Có AM/PM thì HH là giờ 12
  const half = /(^|[^\p{L}])(AM|PM|am|pm)(?!\p{L})/u.test(bare);
  // "yyyy-mm-dd hh24:mi:ss": đã có mi là phút thì mm là tháng
  const mmIsMonth = /MI|mi/.test(bare);
  const h12 = d.getHours() % 12 || 12;
  const tz = -d.getTimezoneOffset();

  return format.replace(TOKENS, (tok: string, q1?: string, q2?: string, q3?: string, at = 0) => {
    const quoted = q1 ?? q2 ?? q3;
    if (quoted !== undefined) return quoted;
    // Một chữ cái, tên tháng/thứ và AM/PM chỉ tính khi đứng riêng, để không ăn vào chữ thường như "at", "tháng"
    if (tok.length === 1 || /^(month|mon|day|dy|am|pm)$/i.test(tok)) {
      if (LETTER.test(format[at - 1] ?? "") || LETTER.test(format[at + tok.length] ?? "")) return tok;
    }
    switch (tok) {
      case "YYYY": case "yyyy": return pad(d.getFullYear(), 4);
      case "YY": case "yy": return pad(d.getFullYear() % 100);
      case "MM": return pad(d.getMonth() + 1);
      case "M": return String(d.getMonth() + 1);
      case "DD": case "dd": return pad(d.getDate());
      case "D": case "d": return String(d.getDate());
      case "HH24": case "hh24": return pad(d.getHours());
      case "HH12": case "hh12": case "hh": return pad(h12);
      case "HH": return pad(half ? h12 : d.getHours());
      case "H": return String(half ? h12 : d.getHours());
      case "h": return String(h12);
      case "MI": case "mi": return pad(d.getMinutes());
      case "mm": return pad(mmIsMonth ? d.getMonth() + 1 : d.getMinutes());
      case "m": return String(d.getMinutes());
      case "SS": case "ss": return pad(d.getSeconds());
      case "s": return String(d.getSeconds());
      case "SSS": case "FF3": case "ff3": return pad(d.getMilliseconds(), 3);
      case "TZH": return (tz < 0 ? "-" : "+") + pad(Math.floor(Math.abs(tz) / 60));
      case "TZM": return pad(Math.abs(tz) % 60);
      case "AM": case "PM": return d.getHours() < 12 ? "AM" : "PM";
      case "am": case "pm": return d.getHours() < 12 ? "am" : "pm";
    }
    const part: Intl.DateTimeFormatOptions = /^month$/i.test(tok) ? { month: "long" }
      : /^mon$/i.test(tok) ? { month: "short" }
      : /^day$/i.test(tok) ? { weekday: "long" } : { weekday: "short" };
    return matchCase(tok, d.toLocaleDateString(locale, part));
  });
}
