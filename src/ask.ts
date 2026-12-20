// Hộp nhập một dòng (thay cho window.prompt, vốn không chạy ổn định trong WebView trên macOS).
import { t } from "./i18n";

export function askText(title: string, opts: { placeholder?: string; initial?: string; hint?: string } = {}): Promise<string | null> {
  return new Promise((resolve) => {
    const prev = document.activeElement as HTMLElement | null;
    const wrap = document.createElement("div");
    wrap.id = "ask";
    wrap.innerHTML = `<form class="ask-box"><label class="ask-title"></label><input class="ask-input" spellcheck="false" autocomplete="off"><div class="ask-hint"></div><div class="ask-btns"><button type="button" class="ask-cancel"></button><button type="submit" class="ask-ok"></button></div></form>`;
    const form = wrap.querySelector("form")!;
    const input = wrap.querySelector<HTMLInputElement>(".ask-input")!;
    wrap.querySelector(".ask-title")!.textContent = title;
    wrap.querySelector(".ask-hint")!.textContent = opts.hint ?? "";
    wrap.querySelector(".ask-cancel")!.textContent = t("Huỷ");
    wrap.querySelector(".ask-ok")!.textContent = "OK";
    input.placeholder = opts.placeholder ?? "";
    input.value = opts.initial ?? "";
    const done = (v: string | null) => {
      wrap.remove();
      prev?.focus();
      resolve(v);
    };
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      done(input.value);
    });
    wrap.querySelector(".ask-cancel")!.addEventListener("click", () => done(null));
    wrap.addEventListener("mousedown", (e) => e.target === wrap && done(null));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        done(null);
      }
    });
    document.body.append(wrap);
    input.focus();
    input.select();
  });
}
