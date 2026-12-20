// Cây thư mục ở thanh bên (nạp từng cấp khi mở)
import { api } from "./api";
import { fileBadge } from "./badge";
import { icon } from "./icons";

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
  /** Đang hiện thư mục chứa file (chưa mở thư mục nào), chưa được "ghim" làm thư mục làm việc */
  private implicit = false;
  private token = 0;

  constructor(
    private el: HTMLElement,
    private onOpenFile: (path: string) => void,
    private onEmptyClick: () => void,
    private onPin: (path: string) => void,
  ) {
    this.render();
  }

  get rootPath() {
    return this.root?.path ?? null;
  }

  get isImplicit() {
    return this.implicit;
  }

  /** implicit = chỉ là thư mục chứa file đang mở, không phải thư mục người dùng đã mở. */
  async setRoot(path: string | null, implicit = false) {
    const token = ++this.token;
    if (!path) {
      this.root = null;
      this.implicit = false;
      this.render();
      return;
    }
    const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
    const root: Node = { name, path, isDir: true, open: true };
    await this.load(root);
    if (token !== this.token) return; // đã có lệnh setRoot mới hơn
    this.root = root;
    this.implicit = implicit;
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
    if (this.implicit) {
      const note = document.createElement("div");
      note.className = "implicit";
      const text = document.createElement("span");
      text.textContent = "Thư mục của file đang mở";
      const pin = document.createElement("a");
      pin.textContent = "Mở làm thư mục";
      pin.title = "Giữ thư mục này ở thanh bên kể cả khi chuyển sang file khác";
      const path = this.root.path;
      pin.onclick = () => this.onPin(path);
      note.append(text, pin);
      frag.append(note);
    }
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
      const chev = icon("chevron", 12, 2.5);
      chev.classList.add("chev");
      if (node.open) chev.classList.add("open");
      row.append(chev, icon(node.open ? "folderOpen" : "folder", 15, 1.8));
    } else {
      // chừa chỗ bằng mũi tên để nhãn file thẳng hàng với icon thư mục
      const pad = document.createElement("span");
      pad.className = "chev";
      row.append(pad, fileBadge(node.name));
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
