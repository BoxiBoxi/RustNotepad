// Nhãn màu nhỏ theo đuôi file (RS, MD, {}…) như trong mockup

const COLORS: Record<string, string> = {
  rs: "#e5631c", md: "#4b8fe0", markdown: "#4b8fe0",
  json: "#c9a227", toml: "#c9a227", yaml: "#c9a227", yml: "#c9a227", ini: "#c9a227", xml: "#c9a227",
  js: "#d4a514", mjs: "#d4a514", jsx: "#d4a514", ts: "#3178c6", tsx: "#3178c6",
  py: "#3a76a8", go: "#00a7d0", java: "#b07219", kt: "#a97bff", swift: "#f05138",
  c: "#5c6bc0", h: "#5c6bc0", cpp: "#5c6bc0", hpp: "#5c6bc0", cs: "#68217a",
  php: "#777bb4", rb: "#cc342d", sh: "#4eaa25", zsh: "#4eaa25",
  html: "#e34c26", css: "#7b5cc4", scss: "#c6538c", vue: "#41b883", svelte: "#ff3e00",
  sql: "#d9822b", csv: "#3fa36b", tsv: "#3fa36b",
};
const LABELS: Record<string, string> = { json: "{}", toml: "{}", yaml: "{}", yml: "{}", markdown: "MD" };

export function fileBadge(name: string): HTMLElement {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  const el = document.createElement("span");
  el.className = "badge";
  el.style.background = COLORS[ext] ?? "#6f7a86";
  el.textContent = LABELS[ext] ?? (ext ? ext.slice(0, 3).toUpperCase() : "TXT");
  return el;
}
