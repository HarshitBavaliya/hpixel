import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import type { ViewNode } from "./ast.js";
import { loadModuleGraph, type CompiledBundle } from "./codegen.js";

class SsgNode {
  parentNode: SsgElement | SsgFragment | null = null;
  childNodes: SsgNode[] = [];
}

class SsgText extends SsgNode {
  constructor(public nodeValue: string) {
    super();
  }
  toHtml(): string {
    return escapeHtml(this.nodeValue);
  }
}

class SsgComment extends SsgNode {
  constructor(public data: string) {
    super();
  }
  toHtml(): string {
    return "";
  }
}

class SsgFragment extends SsgNode {
  isFragment = true;
  appendChild(child: SsgNode): SsgNode {
    if (child instanceof SsgFragment && child.isFragment) {
      for (const c of [...child.childNodes]) this.appendChild(c);
      child.childNodes = [];
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  removeChild(child: SsgNode): SsgNode {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  insertBefore(newNode: SsgNode, refNode: SsgNode | null): SsgNode {
    if (!refNode) return this.appendChild(newNode);
    if (newNode === refNode) return newNode;
    if (newNode instanceof SsgFragment && newNode.isFragment) {
      const items = [...newNode.childNodes];
      newNode.childNodes = [];
      for (const item of items) item.parentNode = this;
      const refIdx = this.childNodes.indexOf(refNode);
      if (refIdx === -1) return this.appendChild(newNode);
      this.childNodes.splice(refIdx, 0, ...items);
      return newNode;
    }
    if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
    const refIdx = this.childNodes.indexOf(refNode);
    if (refIdx === -1) return this.appendChild(newNode);
    newNode.parentNode = this;
    this.childNodes.splice(refIdx, 0, newNode);
    return newNode;
  }
}

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

class SsgElement extends SsgFragment {
  override isFragment = false;
  attrs = new Map<string, string>();
  className = "";
  id = "";
  value = "";
  checked = false;
  textContent = "";
  inlineStyle = new Map<string, string>();
  classList = {
    toggle: (cls: string, force?: boolean) => {
      const current = new Set(this.className.split(/\s+/).filter(Boolean));
      const next = force === undefined ? !current.has(cls) : force;
      if (next) current.add(cls);
      else current.delete(cls);
      this.className = Array.from(current).join(" ");
      return next;
    },
  };
  style = {
    setProperty: (k: string, v: string) => {
      this.inlineStyle.set(k, v);
    },
    removeProperty: (k: string) => {
      this.inlineStyle.delete(k);
    },
  };

  constructor(public tagName: string) {
    super();
  }
  setAttribute(name: string, val: string): void {
    this.attrs.set(name, val);
    if (name === "class") this.className = val;
    if (name === "id") this.id = val;
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  removeAttribute(name: string): void {
    this.attrs.delete(name);
    if (name === "class") this.className = "";
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  set innerHTML(val: string) {
    if (val === "") {
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
    }
  }
  toHtml(): string {
    const tag = this.tagName.toLowerCase();
    const attrs = new Map(this.attrs);
    if (this.className && !attrs.has("class")) attrs.set("class", this.className);
    if (this.id && !attrs.has("id")) attrs.set("id", this.id);
    if (this.inlineStyle.size > 0 && !attrs.has("style")) {
      attrs.set(
        "style",
        Array.from(this.inlineStyle.entries())
          .map(([k, v]) => `${k}: ${v}`)
          .join("; ")
      );
    }

    const attrStr = Array.from(attrs.entries())
      .map(([k, v]) => (v === "" ? ` ${k}` : ` ${k}="${escapeAttr(v)}"`))
      .join("");

    if (VOID_TAGS.has(tag)) {
      return `<${tag}${attrStr} />`;
    }
    if (tag === "style" && this.textContent) {
      return `<style${attrStr}>${this.textContent}</style>`;
    }
    const inner = this.childNodes
      .map((c) => (c instanceof SsgText || c instanceof SsgComment || c instanceof SsgElement ? c.toHtml() : ""))
      .join("");
    return `<${tag}${attrStr}>${inner}</${tag}>`;
  }
}

export function discoverStaticRoutes(entryFilePath: string): string[] {
  const modules = loadModuleGraph(path.resolve(entryFilePath));
  const routes = new Set<string>(["/"]);

  function scan(nodes: ViewNode[]): void {
    for (const n of nodes) {
      if (n.kind === "router") {
        for (const r of n.routes) {
          if (r.path && !r.path.includes(":")) {
            routes.add(r.path);
          }
          scan(r.children);
        }
      } else if (n.kind === "element") {
        scan(n.children);
      } else if (n.kind === "if") {
        for (const b of n.branches) scan(b.children);
      } else if (n.kind === "for") {
        scan(n.children);
      } else if (n.kind === "await") {
        if (n.pending) scan(n.pending);
        if (n.thenBody) scan(n.thenBody);
        if (n.errorBody) scan(n.errorBody);
      }
    }
  }

  for (const mod of modules) {
    for (const comp of mod.program.components) {
      if (comp.view) scan(comp.view);
    }
  }
  return Array.from(routes);
}

export function prerenderRoute(bundle: CompiledBundle, routePath: string): string {
  const head = new SsgElement("head");
  const appEl = new SsgElement("div");
  appEl.id = "app";

  const document = {
    head,
    createElement: (tag: string) => new SsgElement(tag),
    createTextNode: (text: string) => new SsgText(text),
    createComment: (text: string) => new SsgComment(text),
    createDocumentFragment: () => new SsgFragment(),
    getElementById: (id: string) => (id === "app" ? appEl : null),
    querySelector: (sel: string) => (sel === "#app" ? appEl : null),
  };

  const windowObj = {
    location: { pathname: routePath },
    history: { pushState() {} },
    addEventListener() {},
  };

  const executableJs = bundle.ssgJs.replace(/\bexport\s+(?=(?:function|const|let|var|\{))/g, "");
  vm.runInNewContext(executableJs, {
    document,
    window: windowObj,
    console,
    Promise,
    globalThis: {},
  });

  const headStyles = head.childNodes
    .map((n) => (n instanceof SsgElement ? n.toHtml() : ""))
    .join("\n  ");

  const bodyHtml = appEl.childNodes
    .map((n) => (n instanceof SsgText || n instanceof SsgComment || n instanceof SsgElement ? n.toHtml() : ""))
    .join("");

  const depth = routePath === "/" ? 0 : routePath.split("/").filter(Boolean).length;
  const relPrefix = depth === 0 ? "./" : "../".repeat(depth);

  let html = bundle.html;
  if (headStyles) {
    html = html.replace("</head>", `  ${headStyles}\n</head>`);
  }
  html = html.replace(`<div id="app"></div>`, `<div id="app">${bodyHtml}</div>`);
  html = html.replace(`src="./app.js"`, `src="${relPrefix}app.js"`);
  return html;
}

export function writeSsgOutput(
  outDir: string,
  bundle: CompiledBundle,
  routes: string[]
): string[] {
  const written: string[] = [];
  for (const r of routes) {
    const clean = r.replace(/^\/+|\/+$/g, "");
    const targetDir = clean ? path.join(outDir, clean) : outDir;
    fs.mkdirSync(targetDir, { recursive: true });
    const htmlPath = path.join(targetDir, "index.html");
    const rendered = prerenderRoute(bundle, r);
    fs.writeFileSync(htmlPath, rendered, "utf8");
    written.push(htmlPath);
  }
  return written;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, "&quot;");
}
