import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { analyzeProgram } from "../analyzer.js";
import { compileProject } from "../codegen.js";
import { hashComponentScope, scopeCss } from "../css-scoper.js";
import { generateGujaratiBridgeScript, generateGujaratiLiveServerScript, generateGujaratiRpcClient } from "../gj-bridge.js";
import { parse, parseInterpolatedText } from "../parser.js";
import { rewriteJsCode } from "../signal-rewriter.js";
import { hpixelPlugin } from "../vite-plugin.js";

test("parseInterpolatedText splits literals and expressions", () => {
  const parts = parseInterpolatedText("Hello {name}, 2x = {count * 2}!");
  assert.deepEqual(parts, [
    { kind: "literal", value: "Hello " },
    { kind: "expr", expr: "name" },
    { kind: "literal", value: ", 2x = " },
    { kind: "expr", expr: "count * 2" },
    { kind: "literal", value: "!" },
  ]);
});

test("parser handles component, state, derived, fn, style, and view control flow", () => {
  const src = `
    component Demo(title = "Hi") {
      state count = 0
      derived doubled = count * 2
      fn inc() { count += 1 }
      style { .box { color: red; } }
      view {
        div.box#main(data-test = count) {
          h1 { "{title}: {doubled}" }
          button(on:click = inc()) { "Go" }
          if (count > 0) {
            p { "Positive" }
          } else {
            p { "Zero" }
          }
          for (item, i in ["a", "b"]) {
            span { "{i}-{item}" }
          }
        }
      }
    }
  `;
  const prog = parse(src, "Demo.hp");
  assert.equal(prog.components.length, 1);
  const comp = prog.components[0]!;
  assert.equal(comp.name, "Demo");
  assert.equal(comp.props[0]?.name, "title");
  assert.equal(comp.states[0]?.name, "count");
  assert.equal(comp.deriveds[0]?.name, "doubled");
  assert.equal(comp.functions[0]?.name, "inc");
  assert.equal(comp.styles.length, 1);
  assert.equal(comp.view?.length, 1);
});

test("css-scoper scopes selectors, pseudo-classes, and media queries without scoping keyframes", () => {
  const scopeId = hashComponentScope("App.hp", "Counter");
  const raw = `
    .btn:hover, a > span { color: white; }
    @media (max-width: 600px) {
      .card { padding: 8px; }
    }
    @keyframes pulse {
      0% { opacity: 0; }
      100% { opacity: 1; }
    }
  `;
  const scoped = scopeCss(raw, scopeId);
  assert.ok(scoped.includes(`.btn[data-${scopeId}]:hover`));
  assert.ok(scoped.includes(`a[data-${scopeId}] > span[data-${scopeId}]`));
  assert.ok(scoped.includes(`.card[data-${scopeId}]`));
  assert.ok(scoped.includes(`0% { opacity: 0; }`));
});

test("signal-rewriter rewrites reads, assignments, compound ops, and respects shadowing", () => {
  const ctx = {
    states: new Set(["count", "name"]),
    deriveds: new Set(["doubled"]),
    props: new Set(["step"]),
    shadowed: new Set<string>(),
  };
  assert.equal(rewriteJsCode("count + doubled + step", ctx), "count.get() + doubled.get() + __prop_step()");
  assert.equal(rewriteJsCode("count = 10", ctx), "count.set(10)");
  assert.equal(rewriteJsCode("count += step", ctx), "count.update(__v => __v + (__prop_step()))");
  assert.equal(rewriteJsCode("count++", ctx), "count.update(__v => __v + 1)");
  assert.equal(rewriteJsCode("obj.count", ctx), "obj.count");
  assert.equal(rewriteJsCode("const count = 5; return count;", ctx), "const count = 5; return count;");
});

test("analyzer catches bind errors and accessibility/unused warnings", () => {
  const prog = parse(
    `
    component Bad() {
      state unused = 1
      derived x = 2
      view {
        div(on:click = x) {
          img(src = "a.png")
          input(bind:value = x)
        }
      }
    }
    `,
    "Bad.hp"
  );
  const diags = analyzeProgram(prog);
  const codes = new Set(diags.map((d) => d.code));
  assert.ok(codes.has("HP005")); // bind:value targeting derived instead of state
  assert.ok(codes.has("HP101")); // img missing alt
  assert.ok(codes.has("HP102")); // div with on:click missing role
  assert.ok(codes.has("HP201")); // unused state
});

test("compileProject resolves multi-file imports cleanly", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hpixel-test-"));
  try {
    fs.writeFileSync(
      path.join(tmpDir, "Tag.hp"),
      `component Tag(text = "ok") { view { span { "{text}" } } }`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmpDir, "App.hp"),
      `import Tag from "./Tag.hp"\ncomponent App() { state msg = "hi"\n view { Tag(text = msg) } }`,
      "utf8"
    );
    const bundle = compileProject(path.join(tmpDir, "App.hp"));
    assert.equal(bundle.entryComponent, "App");
    assert.ok(bundle.js.includes("function Tag("));
    assert.ok(bundle.js.includes("function App("));
    assert.ok(bundle.html.includes(`<div id="app"></div>`));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("generateGujaratiBridgeScript outputs valid GujaratiLang bridge script", () => {
  const script = generateGujaratiBridgeScript({ appName: "App", distDir: ".", port: 8080 });
  assert.ok(script.includes("aavo"));
  assert.ok(script.includes("hpixel_serve(0"));
  assert.ok(script.includes("hpixel_ws_broadcast"));
  assert.ok(script.includes("aavjo"));
});

test("compileProject emits v3 VLQ source maps and supports stores, router, await, and transitions", () => {
  const entry = path.resolve(process.cwd(), "examples/showcase-app/App.hp");
  const bundle = compileProject(entry);
  assert.equal(bundle.sourceMap.version, 3);
  assert.ok(bundle.sourceMap.sources.includes("Store.hp"));
  assert.ok(bundle.sourceMap.sources.includes("App.hp"));
  assert.ok(bundle.sourceMap.mappings.includes(";"));
  assert.ok(bundle.js.includes("const AppStore = (() =>"));
  assert.ok(bundle.js.includes("__router("));
  assert.ok(bundle.js.includes("__await("));
  assert.ok(bundle.js.includes("__transition("));
});

test("vite plugin resolves virtual runtime and transforms .hp modules", () => {
  const plugin = hpixelPlugin();
  assert.equal(plugin.resolveId?.("hpixel/runtime"), "\0hpixel/runtime");
  const rt = plugin.load?.("\0hpixel/runtime");
  assert.ok(rt && rt.includes("export function $state"));

  const out = plugin.transform?.(
    `component Hello(name = "World") { view { h1 { "Hi {name}" } } }`,
    "/src/Hello.hp"
  );
  assert.ok(out && out.code.includes('from "hpixel/runtime"'));
  assert.ok(out && out.code.includes("export { Hello };"));
  assert.ok(out && out.code.includes("import.meta.hot"));
});

test("analyzer enforces gradual static types on state, props, fn returns, and component calls", () => {
  const prog = parse(
    `
    component Badge(count: number = 1) {
      view { span { "{count}" } }
    }
    component App() {
      state total: number = "bad"
      fn compute(n: number): number {
        total = "wrong"
        return "nope"
      }
      view {
        Badge(count = "not-a-number")
        button(on:click = compute(1)) { "{total}" }
      }
    }
    `,
    "Typed.hp"
  );
  const diags = analyzeProgram(prog);
  const codes = diags.map((d) => d.code);
  assert.ok(codes.includes("HP301")); // state total: number = "bad"
  assert.ok(codes.includes("HP302")); // total = "wrong"
  assert.ok(codes.includes("HP303")); // return "nope" in : number
  assert.ok(codes.includes("HP304")); // Badge(count = "not-a-number")
});

test("parser and codegen support keyed for loops (by keyExpr) and persistent GujaratiLang server", () => {
  const src = `
    component App() {
      state rows = [{ id: 1, name: "A" }]
      view {
        ul {
          for (row, idx in rows by row.id) {
            li { "{idx}-{row.name}" }
          }
        }
      }
    }
  `;
  const prog = parse(src, "Keyed.hp");
  const forNode = (prog.components[0]!.view![0] as { children: unknown[] }).children[0] as { keyExpr: string };
  assert.equal(forNode.keyExpr, "row.id");

  const liveGj = generateGujaratiLiveServerScript("App", 8080);
  assert.ok(liveGj.includes("hpixel_serve(8080"));
  const rpc = generateGujaratiRpcClient("http://127.0.0.1:8080");
  assert.ok(rpc.includes("/api/state/set"));
  assert.ok(rpc.includes("/api/ai/stream"));
  assert.ok(rpc.includes("subscribeStore"));
  assert.ok(rpc.includes("streamChat"));
});

test("supports JS/NPM imports, interface/object types, call arg checks, and member typo checks", () => {
  const prog = parse(
    `
    import dayjs from "dayjs"
    import { format as fmtDate } from "./utils.js"
    import * as Icons from "lucide"

    interface Task {
      id: number
      title: string
    }

    component App() {
      state badTask: Task = { id: "wrong", title: 123 }
      state tasks: Task[] = [{ id: 1, title: "Valid" }]

      fn addNote(label: string) {
        return label
      }

      view {
        div {
          p { "{fmtDate(dayjs())}" }
          Icons.Check()
          button(on:click = addNote(99)) { "Bad Call" }
          for (t in tasks by t.id) {
            span { "{t.titl}" }
          }
        }
      }
    }
    `,
    "InteropTyped.hp"
  );

  assert.equal(prog.imports.length, 3);
  assert.equal(prog.imports[0]!.kind, "js");
  assert.equal(prog.imports[1]!.named[0]?.local, "fmtDate");
  assert.equal(prog.imports[2]!.namespaceName, "Icons");

  const diags = analyzeProgram(prog);
  const codes = diags.map((d) => d.code);
  assert.ok(codes.includes("HP301")); // badTask field mismatches
  assert.ok(codes.includes("HP305")); // addNote(99) expects string
  assert.ok(codes.includes("HP306")); // t.titl does not exist on Task

  const viteOut = hpixelPlugin().transform?.(
    `import dayjs from "dayjs"\nimport { fmt as formatTime } from "./time.js"\ncomponent Clock() { view { p { "{formatTime(dayjs())}" } } }`,
    "/src/Clock.hp"
  );
  assert.ok(viteOut && viteOut.code.includes('import dayjs from "dayjs";'));
  assert.ok(viteOut && viteOut.code.includes('import { fmt as formatTime } from "./time.js";'));
});
