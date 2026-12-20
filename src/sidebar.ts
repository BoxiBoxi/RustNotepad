// Cây thư mục ở thanh bên (nạp từng cấp khi mở)
import { api } from "./api";
import { fileBadge } from "./badge";

interface Node {
  name: string;
  path: string;
  isDir: boolean;
  open: boolean;
  children?: Node[];
}

export class FileTree {
  private root: Node | null = null;
  private active: string | null = null;

  constructor(
    private el: HTMLElement,
    private onOpenFile: (path: string) => void,
    private onEmptyClick: () => void,
  ) {
    this.render();
  }

  get rootPath() {
    return this.root?.path ?? null;
  }

  async setRoot(path: string | null) {
    if (!path) {
      this.root = null;
      this.render();
      return;
    }
    const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
    this.root = { name, path, isDir: true, open: true };
    await this.load(this.root);
    this.render();
  }

  setActive(path: string | null) {
    this.active = path;
    this.el.querySelectorAll<HTMLElement>(".row").forEach((r) => r.classList.toggle("on", r.dataset.path === path));
  }

  private async load(node: Node) {
    try {
      const entries = await api.readDir(node.path);
      node.children = entries.map((e) => ({ ...e, open: false }));
    } catch {
      node.children = [];
    }
  }

  private render() {
    if (!this.root) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.innerHTML = `Chưa mở thư mục.<br><a>Mở thư mục…</a>`;
      empty.querySelector("a")!.onclick = this.onEmptyClick;
      this.el.replaceChildren(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    this.renderNode(this.root, 0, frag);
    this.el.replaceChildren(frag);
  }

  private renderNode(node: Node, depth: number, out: DocumentFragment) {
    const row = document.createElement("div");
    row.className = "row" + (node.isDir ? " dir" : "") + (node.path === this.active ? " on" : "");
    row.dataset.path = node.path;
    row.style.paddingLeft = `${12 + depth * 14}px`;
    row.title = node.path;
    if (node.isDir) {
      const chev = document.createElement("span");
      chev.className = "chev";
      chev.textContent = node.open ? "▾" : "▸";
      row.append(chev);
    } else {
      row.append(fileBadge(node.name));
    }
    const label = document.createElement("span");
    label.className = "name";
    label.textContent = node.name;
    row.append(label);
    row.onclick = async () => {
      if (!node.isDir) return this.onOpenFile(node.path);
      node.open = !node.open;
      if (node.open && !node.children) await this.load(node);
      this.render();
    };
    out.append(row);
    if (node.isDir && node.open) node.children?.forEach((c) => this.renderNode(c, depth + 1, out));
  }
}
