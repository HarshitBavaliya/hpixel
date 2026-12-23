import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const distDir = path.join(root, "dist");
const outDir = path.join(root, "website", "compiler");

const browserFiles = [
  "ast.js",
  "lexer.js",
  "parser.js",
  "analyzer.js",
  "css-scoper.js",
  "signal-rewriter.js",
  "runtime.js",
  "sourcemap.js",
  "formatter.js",
  "compiler-core.js",
  "browser-compiler.js",
];

fs.mkdirSync(outDir, { recursive: true });
for (const file of browserFiles) {
  const src = path.join(distDir, file);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing built compiler file: ${src}. Run 'pnpm run build' first.`);
  }
  fs.copyFileSync(src, path.join(outDir, file));
}

console.log(`Synced ${browserFiles.length} browser compiler modules -> website/compiler/`);
