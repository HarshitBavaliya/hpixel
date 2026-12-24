#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { checkProject, compileProject } from "./codegen.js";
import { startDevServer } from "./dev-server.js";
import { formatHpixelSource } from "./formatter.js";
import { writeGujaratiBridge } from "./gj-bridge.js";
import { startLspStdioServer } from "./lsp.js";
import { startPlaygroundServer, startWebsiteServer } from "./playground-server.js";
import { discoverStaticRoutes, writeSsgOutput } from "./ssg.js";

const VERSION = "0.1.1";

function printHelp(): void {
  console.log(`HPixel v${VERSION} — Fine-grained reactive frontend language

Usage:
  hpixel build <entry.hp> [--out <dir>] [--ssg] [--islands] [--routes /,/docs] [--gj]
  hpixel dev <entry.hp> [--port <3000>]              Start live-reload dev server
  hpixel check <entry.hp>                            Run static & accessibility diagnostics
  hpixel fmt <file_or_dir> [--check]                 Format .hp source files
  hpixel lsp                                         Start Language Server (stdio)
  hpixel playground [--port <4173>]                  Launch browser-compiled playground
  hpixel website [--port <4174>]                     Serve the full HPixel website portal
  hpixel create <dir> [--template <name>]            Scaffold project (counter | router | fullstack-gj)
  hpixel init [dir]                                  Create a starter App.hp
  hpixel --version                                   Show version
  hpixel --help                                      Show this help
`);
}

function collectHpFiles(targetPath: string): string[] {
  const abs = path.resolve(targetPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Path not found: '${abs}'`);
  }
  const stat = fs.statSync(abs);
  if (stat.isFile()) return [abs];
  const out: string[] = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(abs, entry.name);
    if (entry.isDirectory()) out.push(...collectHpFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".hp")) out.push(full);
  }
  return out;
}

function getTemplateFiles(template: string): Record<string, string> {
  if (template === "router") {
    return {
      "Store.hp": `store AppStore {
  state user = "Harshit"
  state visits = 1

  fn trackVisit() {
    visits += 1
  }
}
`,
      "App.hp": `import AppStore from "./Store.hp"

component App() {
  style {
    .shell { max-width: 720px; margin: 40px auto; padding: 24px; font-family: system-ui, sans-serif; }
    nav { display: flex; gap: 12px; margin-bottom: 20px; }
    .nav-link { padding: 8px 14px; border-radius: 8px; background: #e2e8f0; color: #0f172a; text-decoration: none; font-weight: 600; }
    .panel { padding: 20px; border-radius: 12px; background: #0f172a; color: #f8fafc; }
  }

  view {
    div.shell {
      nav {
        Link.nav-link(to = "/") { "Home" }
        Link.nav-link(to = "/profile/42") { "Profile #42" }
        Link.nav-link(to = "/missing") { "404 Test" }
      }

      div.panel(transition:fade = 180) {
        router {
          route "/" {
            h1 { "Welcome, {AppStore.user}" }
            p { "Visits tracked in global store: {AppStore.visits}" }
            input(type = "text", bind:value = AppStore.user)
          }
          route "/profile/:id" (params) {
            h1 { "User Profile #{params.id}" }
            p { "Signed in as {AppStore.user}" }
          }
          fallback {
            h2 { "404 — Page not found" }
            Link(to = "/") { "Back Home" }
          }
        }
      }
    }
  }
}
`,
    };
  }

  const starterApp = `component App(title = "Welcome to HPixel") {
  state count = 0
  derived doubled = count * 2

  style {
    .shell {
      max-width: 520px;
      margin: 48px auto;
      padding: 28px;
      border-radius: 16px;
      background: #0f172a;
      color: #f8fafc;
      box-shadow: 0 20px 40px rgba(15, 23, 42, 0.25);
    }
    .btn {
      padding: 10px 18px;
      border-radius: 10px;
      border: none;
      background: #6366f1;
      color: white;
      font-weight: 600;
      cursor: pointer;
    }
    .btn:hover { background: #4f46e5; }
  }

  view {
    div.shell(transition:fade = 200) {
      h1 { "{title}" }
      p { "Count: {count} (2x = {doubled})" }
      button.btn(on:click = count += 1) { "Click me" }
    }
  }
}
`;

  if (template === "fullstack-gj") {
    return {
      "App.hp": starterApp,
      "README.md": `# HPixel + GujaratiLang Project

Build frontend + generate GujaratiLang bridge:

\`\`\`powershell
hpixel build App.hp --out dist --gj
cd dist
D:\\gujaratilang\\build\\gujarati.exe server.gj
\`\`\`
`,
    };
  }

  return { "App.hp": starterApp };
}

function main(): void {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "--help" || cmd === "-h") {
    printHelp();
    return;
  }

  if (cmd === "--version" || cmd === "-v") {
    console.log(`hpixel v${VERSION}`);
    return;
  }

  if (cmd === "lsp") {
    startLspStdioServer();
    return;
  }

  if (cmd === "playground") {
    const portIdx = args.indexOf("--port");
    const port = portIdx !== -1 && args[portIdx + 1] ? Number(args[portIdx + 1]) : 4173;
    startPlaygroundServer(Number.isFinite(port) ? port : 4173);
    return;
  }

  if (cmd === "website") {
    const portIdx = args.indexOf("--port");
    const port = portIdx !== -1 && args[portIdx + 1] ? Number(args[portIdx + 1]) : 4174;
    startWebsiteServer(Number.isFinite(port) ? port : 4174);
    return;
  }

  if (cmd === "fmt") {
    const target = args[1] ?? ".";
    const checkOnly = args.includes("--check");
    const files = collectHpFiles(target);
    let dirty = 0;

    for (const f of files) {
      const orig = fs.readFileSync(f, "utf8");
      const formatted = formatHpixelSource(orig);
      if (orig !== formatted) {
        dirty++;
        if (checkOnly) {
          console.log(`Needs formatting: ${f}`);
        } else {
          fs.writeFileSync(f, formatted, "utf8");
          console.log(`Formatted: ${f}`);
        }
      }
    }
    if (checkOnly && dirty > 0) process.exit(1);
    if (!checkOnly && dirty === 0) console.log(`All ${files.length} file(s) already formatted.`);
    return;
  }

  if (cmd === "check") {
    const entry = args[1];
    if (!entry) {
      console.error("Usage: hpixel check <entry.hp>");
      process.exit(1);
    }
    const diagnostics = checkProject(entry);
    if (diagnostics.length === 0) {
      console.log(`No issues found in ${entry}.`);
      return;
    }
    let errorCount = 0;
    for (const d of diagnostics) {
      if (d.severity === "error") errorCount++;
      const tag = d.severity === "error" ? "ERROR" : "WARN";
      console.log(`${d.file}:${d.line}:${d.col} ${tag} [${d.code}] ${d.message}`);
    }
    if (errorCount > 0) process.exit(1);
    return;
  }

  if (cmd === "build") {
    const entry = args[1];
    if (!entry) {
      console.error("Usage: hpixel build <entry.hp> [--out <dir>] [--ssg] [--routes /,/docs] [--gj]");
      process.exit(1);
    }
    const outIdx = args.indexOf("--out");
    const outDir = path.resolve(outIdx !== -1 && args[outIdx + 1] ? args[outIdx + 1]! : "dist");
    const withGj = args.includes("--gj");
    const withSsg = args.includes("--ssg");
    const withIslands = args.includes("--islands");
    const routesIdx = args.indexOf("--routes");

    const bundle = compileProject(entry, { islands: withIslands });
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "app.js"), bundle.js, "utf8");
    fs.writeFileSync(path.join(outDir, "app.js.map"), JSON.stringify(bundle.sourceMap), "utf8");
    fs.writeFileSync(path.join(outDir, "styles.css"), bundle.css, "utf8");

    // Copy any relative local JS/MJS helper modules imported by .hp files
    for (const extImp of bundle.externalJsImports) {
      if (extImp.source.startsWith("./") || extImp.source.startsWith("../")) {
        const srcFile = path.resolve(path.dirname(extImp.fromFile), extImp.source);
        const destFile = path.resolve(outDir, extImp.source);
        if (fs.existsSync(srcFile) && destFile.startsWith(outDir)) {
          fs.mkdirSync(path.dirname(destFile), { recursive: true });
          fs.copyFileSync(srcFile, destFile);
        }
      }
    }

    if (withSsg) {
      const routes =
        routesIdx !== -1 && args[routesIdx + 1]
          ? args[routesIdx + 1]!.split(",").map((s) => s.trim()).filter(Boolean)
          : discoverStaticRoutes(entry);
      const written = writeSsgOutput(outDir, bundle, routes);
      console.log(`Built ${bundle.entryComponent} (SSG ${written.length} route(s)) -> ${outDir}`);
    } else {
      fs.writeFileSync(path.join(outDir, "index.html"), bundle.html, "utf8");
      console.log(`Built ${bundle.entryComponent} -> ${outDir}`);
    }

    for (const warn of bundle.diagnostics.filter((d) => d.severity === "warning")) {
      console.warn(
        `[warn] ${warn.file}:${warn.line}:${warn.col} [${warn.code}] ${warn.message}`
      );
    }
    if (withGj) {
      const gjPath = writeGujaratiBridge(outDir, bundle.entryComponent);
      console.log(`Generated GujaratiLang live RPC bridge -> ${gjPath}`);
    }
    return;
  }

  if (cmd === "dev") {
    const entry = args[1];
    if (!entry) {
      console.error("Usage: hpixel dev <entry.hp> [--port <3000>]");
      process.exit(1);
    }
    const portIdx = args.indexOf("--port");
    const port = portIdx !== -1 && args[portIdx + 1] ? Number(args[portIdx + 1]) : 3000;
    startDevServer({ entryFile: entry, port: Number.isFinite(port) ? port : 3000 });
    return;
  }

  if (cmd === "create" || cmd === "init") {
    const targetDir = path.resolve(args[1] && !args[1].startsWith("--") ? args[1] : ".");
    const tplIdx = args.indexOf("--template");
    const template = tplIdx !== -1 && args[tplIdx + 1] ? args[tplIdx + 1]! : "counter";
    if (!["counter", "router", "fullstack-gj"].includes(template)) {
      console.error(`Unknown template '${template}'. Choose: counter, router, fullstack-gj`);
      process.exit(1);
    }

    fs.mkdirSync(targetDir, { recursive: true });
    const appPath = path.join(targetDir, "App.hp");
    if (fs.existsSync(appPath)) {
      console.error(`App.hp already exists in ${targetDir}`);
      process.exit(1);
    }

    const files = getTemplateFiles(template);
    for (const [rel, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(targetDir, rel), content, "utf8");
    }
    console.log(`Created HPixel (${template}) project in ${targetDir}`);
    return;
  }

  console.error(`Unknown command '${cmd}'. Run 'hpixel --help' for usage.`);
  process.exit(1);
}

main();
