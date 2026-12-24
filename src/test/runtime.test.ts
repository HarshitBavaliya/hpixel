import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { compileProject } from "../codegen.js";

class MockNode {
  parentNode: MockElement | MockFragment | null = null;
  childNodes: MockNode[] = [];
}

class MockText extends MockNode {
  constructor(public nodeValue: string) {
    super();
  }
}

class MockComment extends MockNode {
  constructor(public data: string) {
    super();
  }
}

class MockFragment extends MockNode {
  isFragment = true;
  appendChild(child: MockNode): MockNode {
    if (child instanceof MockFragment && child.isFragment) {
      for (const c of [...child.childNodes]) this.appendChild(c);
      child.childNodes = [];
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  removeChild(child: MockNode): MockNode {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  insertBefore(newNode: MockNode, refNode: MockNode | null): MockNode {
    if (!refNode) return this.appendChild(newNode);
    if (newNode === refNode) return newNode;
    if (newNode instanceof MockFragment && newNode.isFragment) {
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

class MockElement extends MockFragment {
  override isFragment = false;
  attrs = new Map<string, string>();
  listeners = new Map<string, ((e: unknown) => void)[]>();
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
      this.attrs.set("class", this.className);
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

  addEventListener(type: string, fn: (e: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: (e: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((f) => f !== fn)
    );
  }

  dispatch(type: string, event: unknown = {}): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) {
      fn(event);
    }
  }

  set innerHTML(val: string) {
    if (val === "") {
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
    }
  }

  collectText(): string {
    return this.childNodes
      .map((c) => {
        if (c instanceof MockText) return c.nodeValue;
        if (c instanceof MockElement) return c.collectText();
        return "";
      })
      .join("");
  }

  findAll(pred: (el: MockElement) => boolean): MockElement[] {
    const out: MockElement[] = [];
    if (pred(this)) out.push(this);
    for (const c of this.childNodes) {
      if (c instanceof MockElement) out.push(...c.findAll(pred));
    }
    return out;
  }
}

function createMockDom() {
  const head = new MockElement("head");
  const appEl = new MockElement("div");
  appEl.id = "app";
  const document = {
    head,
    createElement: (tag: string) => new MockElement(tag),
    createTextNode: (text: string) => new MockText(text),
    createComment: (text: string) => new MockComment(text),
    createDocumentFragment: () => new MockFragment(),
    getElementById: (id: string) => (id === "app" ? appEl : null),
    querySelector: (sel: string) => (sel === "#app" ? appEl : null),
    querySelectorAll: (sel: string) => {
      if (sel === "[data-hp-island]") {
        return appEl.findAll((el) => el.attrs.has("data-hp-island"));
      }
      return [];
    },
  };
  return { document, head, appEl };
}

test("compiled counter-app runs end-to-end with reactive signals, props, if/else, for, and bind:value", () => {
  const entry = path.resolve(process.cwd(), "examples/counter-app/App.hp");
  const bundle = compileProject(entry);

  // Strip ESM `export` keywords for simple VM evaluation in test
  const executableJs = bundle.js.replace(/\bexport\s+(?=(?:function|const|let|var|\{))/g, "");
  const { document, head, appEl } = createMockDom();

  const sandbox: Record<string, unknown> = {
    document,
    console,
    globalThis: {},
  };
  vm.runInNewContext(executableJs, sandbox);

  // Scoped styles injected into head
  assert.ok(head.childNodes.length >= 2);
  assert.ok(appEl.collectText().includes("Count: 0 (2x = 0)"));
  assert.ok(appEl.collectText().includes("Warming up"));
  assert.ok(appEl.collectText().includes("Reactive List (3)"));
  assert.ok(appEl.collectText().includes("1. Fine-grained signals"));

  // Click "+1" button 5 times
  const plusBtn = appEl.findAll((el) => el.tagName === "button" && el.collectText().includes("+1"))[0]!;
  for (let i = 0; i < 5; i++) {
    plusBtn.dispatch("click");
  }

  assert.ok(appEl.collectText().includes("Count: 5 (2x = 10)"));
  assert.ok(appEl.collectText().includes("Milestone!"));
  assert.ok(appEl.collectText().includes("You crossed 5 clicks"));
  assert.equal((sandbox.globalThis as { __hpixelLastCount?: number }).__hpixelLastCount, 5);

  // Two-way bind:value + Add item to reactive list
  const input = appEl.findAll((el) => el.tagName === "input")[0]!;
  input.value = "GujaratiLang Bridge";
  input.dispatch("input");

  const addBtn = appEl.findAll((el) => el.tagName === "button" && el.collectText() === "Add")[0]!;
  addBtn.dispatch("click");

  assert.ok(appEl.collectText().includes("4. GujaratiLang Bridge"));
  assert.ok(appEl.collectText().includes("Reactive List (4)"));
  assert.equal(input.value, "");
});

test("showcase-app executes global store, client router, Link navigation, and async await", async () => {
  const entry = path.resolve(process.cwd(), "examples/showcase-app/App.hp");
  const bundle = compileProject(entry);
  const executableJs = bundle.js.replace(/\bexport\s+(?=(?:function|const|let|var|\{))/g, "");
  const { document, appEl } = createMockDom();

  const windowObj = {
    location: { pathname: "/" },
    history: {
      pushState(_state: unknown, _title: string, url: string) {
        windowObj.location.pathname = url;
      },
    },
    addEventListener() {},
  };

  vm.runInNewContext(executableJs, {
    document,
    window: windowObj,
    console,
    Promise,
    globalThis: {},
  });

  // Initial route "/" + global store + pending await
  assert.ok(appEl.collectText().includes("Welcome, Harshit!"));
  assert.ok(appEl.collectText().includes("Global clicks: 0"));

  // Flush microtasks so Promise.resolve(...) resolves await block
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(appEl.collectText().includes("Role: Language Architect (Pro)"));

  // Update store via button click & bind:value
  const boostBtn = appEl.findAll((el) => el.tagName === "button" && el.collectText() === "Boost Store")[0]!;
  boostBtn.dispatch("click");
  assert.ok(appEl.collectText().includes("Global clicks: 1"));

  const nameInput = appEl.findAll((el) => el.tagName === "input")[0]!;
  nameInput.value = "HPixel";
  nameInput.dispatch("input");
  assert.ok(appEl.collectText().includes("Welcome, HPixel!"));

  // Click Link(to = "/users/42") -> dynamic route params + store persistence across routes
  const userLink = appEl.findAll((el) => el.tagName === "a" && el.collectText() === "User #42")[0]!;
  userLink.dispatch("click", { preventDefault() {} });
  assert.equal(windowObj.location.pathname, "/users/42");
  assert.ok(appEl.collectText().includes("Profile #42"));
  assert.ok(appEl.collectText().includes("Active user: HPixel"));

  // Click Link(to = "/unknown") -> fallback 404 route
  const notFoundLink = appEl.findAll((el) => el.tagName === "a" && el.collectText() === "404")[0]!;
  notFoundLink.dispatch("click", { preventDefault() {} });
  assert.ok(appEl.collectText().includes("404 — Route not found"));
});

test("keyed for loop (by item.id) preserves DOM element identity across reorder and updates", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hpixel-keyed-"));
  try {
    const entry = path.join(tmpDir, "App.hp");
    fs.writeFileSync(
      entry,
      `component App() {
        state rows: array = [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }]
        fn reverseRows() {
          rows = [...rows].reverse()
        }
        view {
          ul {
            for (row, idx in rows by row.id) {
              li { "{idx}:{row.label}" }
            }
          }
          button(on:click = reverseRows()) { "Flip" }
        }
      }`,
      "utf8"
    );
    const bundle = compileProject(entry);
    const executableJs = bundle.js.replace(/\bexport\s+(?=(?:function|const|let|var|\{))/g, "");
    const { document, appEl } = createMockDom();
    vm.runInNewContext(executableJs, { document, console, globalThis: {} });

    const initialLis = appEl.findAll((el) => el.tagName === "li");
    assert.equal(initialLis.length, 2);
    const firstLiBefore = initialLis[0]!;
    const secondLiBefore = initialLis[1]!;
    assert.equal(firstLiBefore.collectText(), "0:Alpha");
    assert.equal(secondLiBefore.collectText(), "1:Beta");

    const flipBtn = appEl.findAll((el) => el.tagName === "button")[0]!;
    flipBtn.dispatch("click");

    const afterLis = appEl.findAll((el) => el.tagName === "li");
    assert.equal(afterLis.length, 2);
    // Exact same DOM element instances preserved and reordered!
    assert.equal(afterLis[0], secondLiBefore);
    assert.equal(afterLis[1], firstLiBefore);
    assert.equal(afterLis[0]!.collectText(), "0:Beta");
    assert.equal(afterLis[1]!.collectText(), "1:Alpha");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("kanban-app exercises class:*, style:*, onMount, onDestroy, keyed columns, and global store", () => {
  const entry = path.resolve(process.cwd(), "examples/kanban-app/App.hp");
  const bundle = compileProject(entry);
  const executableJs = bundle.js.replace(/\bexport\s+(?=(?:function|const|let|var|\{))/g, "");
  const { document, appEl } = createMockDom();

  const sandbox: Record<string, unknown> = { document, console, globalThis: {} };
  vm.runInNewContext(executableJs, sandbox);

  const g = sandbox.globalThis as { __kanbanMounted?: boolean; __kanbanDestroyed?: boolean };
  assert.equal(g.__kanbanMounted, true);
  assert.ok(appEl.collectText().includes("HPixel Kanban (1/3 done)"));
  assert.ok(appEl.collectText().includes("Live"));

  // Check style:* applied on TaskCard and class:is-done toggled on done task
  const cards = appEl.findAll((el) => el.tagName === "article");
  assert.equal(cards.length, 3);
  const doneCard = cards.find((c) => c.collectText().includes("Design signal runtime"))!;
  assert.ok(doneCard.className.includes("is-done"));
  assert.equal(doneCard.inlineStyle.get("border-left-color"), "#10b981");

  // Add new task via bind:value + click
  const input = appEl.findAll((el) => el.tagName === "input")[0]!;
  input.value = "Write CI workflow";
  input.dispatch("input");
  const addBtn = appEl.findAll((el) => el.tagName === "button" && el.collectText() === "Add Task")[0]!;
  addBtn.dispatch("click");
  assert.ok(appEl.collectText().includes("HPixel Kanban (1/4 done)"));
  assert.ok(appEl.collectText().includes("Write CI workflow"));

  // Explicitly mount and unmount to verify onDestroy hook fires
  vm.runInNewContext("const __unmount = $mount(App, document.getElementById('app')); __unmount();", sandbox);
  assert.equal(g.__kanbanDestroyed, true);
});

test("island components prerender static shell and hydrate selectively via $hydrateIslands", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hpixel-island-"));
  try {
    const entry = path.join(tmpDir, "App.hp");
    fs.writeFileSync(
      entry,
      `
      island component Counter(step: number = 2) {
        state count: number = 0
        view {
          button(on:click = count += step) { "Island Count: {count}" }
        }
      }

      component App() {
        view {
          main {
            h1 { "Static Header" }
            Counter(step = 5)
          }
        }
      }
      `,
      "utf8"
    );
    const bundle = compileProject(entry, { islands: true });
    assert.deepEqual(bundle.islandComponents, ["Counter"]);
    assert.ok(bundle.js.includes("$hydrateIslands({ Counter })"));

    const { document, appEl } = createMockDom();
    // Simulate SSR HTML containing static header + island host with serialized props
    const staticMain = document.createElement("main");
    const staticH1 = document.createElement("h1");
    staticH1.appendChild(document.createTextNode("Static Header"));
    const islandHost = document.createElement("div");
    islandHost.setAttribute("data-hp-island", "Counter");
    islandHost.setAttribute("data-hp-props", JSON.stringify({ step: 5 }));
    staticMain.appendChild(staticH1);
    staticMain.appendChild(islandHost);
    appEl.appendChild(staticMain);

    const executableJs = bundle.js.replace(/\bexport\s+(?=(?:function|const|let|var|\{))/g, "");
    vm.runInNewContext(executableJs, { document, console, globalThis: {} });

    // Static header preserved untouched; island hydrated with step=5
    assert.ok(appEl.collectText().includes("Static Header"));
    assert.ok(appEl.collectText().includes("Island Count: 0"));
    const btn = islandHost.findAll((el) => el.tagName === "button")[0]!;
    btn.dispatch("click");
    assert.ok(appEl.collectText().includes("Island Count: 5"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
