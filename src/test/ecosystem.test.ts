import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { compileVirtualProject } from "../browser-compiler.js";
import { compileProject } from "../codegen.js";
import { formatHpixelSource } from "../formatter.js";
import { generateGujaratiBridgeScript, generateGujaratiRpcClient } from "../gj-bridge.js";
import { LspSession } from "../lsp.js";
import { discoverStaticRoutes, prerenderRoute } from "../ssg.js";

test("formatter normalizes indentation, preserves comments, and is idempotent", () => {
  const messy = `// Top comment
component App(){
state count = 0
view{
div.box {
// keep comment
p { "{count}" }
}
}
}
`;
  const formatted = formatHpixelSource(messy);
  assert.ok(formatted.includes("// Top comment"));
  assert.ok(formatted.includes("  state count = 0"));
  assert.ok(formatted.includes("  view {"));
  assert.ok(formatted.includes("      // keep comment"));
  assert.equal(formatHpixelSource(formatted), formatted);
});

test("LspSession provides diagnostics, completions, hover, definition, and formatting", () => {
  const published: { uri: string; diagnostics: unknown[] }[] = [];
  const session = new LspSession((method, params) => {
    if (method === "textDocument/publishDiagnostics") {
      published.push(params as { uri: string; diagnostics: unknown[] });
    }
  });

  const uri = "file:///D:/hpixel/Test.hp";
  const src = `component App() {
  state count = 0
  fn inc() { count += 1 }
  view {
    button(on:click = inc()) { "{count}" }
  }
}`;

  const init = session.handleMessage({ method: "initialize", params: {} }) as {
    capabilities: Record<string, unknown>;
  };
  assert.ok(init.capabilities.documentFormattingProvider);

  session.handleMessage({
    method: "textDocument/didOpen",
    params: { textDocument: { uri, text: src } },
  });
  assert.equal(published.length, 1);
  assert.equal(published[0]!.diagnostics.length, 0);

  // Directive completion
  const eventCompletions = session.handleMessage({
    method: "textDocument/completion",
    params: { textDocument: { uri }, position: { line: 4, character: 14 } },
  }) as { label: string }[];
  assert.ok(eventCompletions.some((c) => c.label === "click"));

  // Hover on `count`
  const hover = session.handleMessage({
    method: "textDocument/hover",
    params: { textDocument: { uri }, position: { line: 4, character: 33 } },
  }) as { contents: { value: string } } | null;
  assert.ok(hover && hover.contents.value.includes("state count = 0"));

  // Go to definition on `inc`
  const def = session.handleMessage({
    method: "textDocument/definition",
    params: { textDocument: { uri }, position: { line: 4, character: 23 } },
  }) as { range: { start: { line: number } } } | null;
  assert.equal(def?.range.start.line, 2);

  // Formatting edit
  const edits = session.handleMessage({
    method: "textDocument/formatting",
    params: { textDocument: { uri } },
  }) as { newText: string }[];
  assert.equal(edits.length, 1);
  assert.ok(edits[0]!.newText.includes("component App()"));
});

test("browser-compiler compiles virtual multi-file HPixel projects without Node fs", () => {
  const bundle = compileVirtualProject(
    {
      "Badge.hp": `component Badge(text = "Ok") { view { span { "{text}" } } }`,
      "App.hp": `import Badge from "./Badge.hp"\ncomponent App() { view { Badge(text = "Browser!") } }`,
    },
    "App.hp"
  );
  assert.equal(bundle.entryComponent, "App");
  assert.ok(bundle.js.includes("function Badge("));
  assert.ok(bundle.js.includes("function App("));
});

test("ssg discovers static routes and prerenders HTML + scoped styles for site/App.hp", () => {
  const entry = path.resolve(process.cwd(), "site/App.hp");
  const routes = discoverStaticRoutes(entry);
  assert.deepEqual(routes, ["/", "/docs", "/architecture"]);

  const bundle = compileProject(entry);
  const homeHtml = prerenderRoute(bundle, "/");
  assert.ok(homeHtml.includes("Smart Frontend Language with Brace Syntax"));
  assert.ok(homeHtml.includes("data-hp-style"));
  assert.ok(homeHtml.includes(`<script type="module" src="./app.js"></script>`));

  const docsHtml = prerenderRoute(bundle, "/docs");
  assert.ok(docsHtml.includes("CLI Commands"));
  assert.ok(docsHtml.includes(`<script type="module" src="../app.js"></script>`));
});

test("gj-bridge generates live GujaratiLang server script and RPC client", () => {
  const gj = generateGujaratiBridgeScript({ appName: "Site", distDir: ".", port: 8080 });
  assert.ok(gj.includes("hpixel_serve"));
  assert.ok(gj.includes("hpixel_ws_broadcast"));
  assert.ok(gj.includes("hpixel_parse_meta"));
  const rpc = generateGujaratiRpcClient("http://127.0.0.1:8080");
  assert.ok(rpc.includes("createGjClient"));
  assert.ok(rpc.includes("/api/state/set"));
  assert.ok(rpc.includes("streamChat"));
  assert.ok(rpc.includes("subscribeStore"));
  assert.ok(rpc.includes("/ws/hpixel"));
});
