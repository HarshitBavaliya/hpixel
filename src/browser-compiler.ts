import { analyzeProgram } from "./analyzer.js";
import type { Diagnostic } from "./ast.js";
import { compileLoadedModules, type CompiledBundle, type CompileOptions, type LoadedModule } from "./compiler-core.js";
import { formatHpixelSource } from "./formatter.js";
import { parse } from "./parser.js";

export { formatHpixelSource };

/**
 * Pure browser/in-memory HPixel compiler (zero Node dependencies).
 * Compiles a virtual filesystem map of `.hp` files into runnable HTML/CSS/JS.
 */
export function compileVirtualProject(
  files: Record<string, string>,
  entryFile = "App.hp",
  options: CompileOptions = {}
): CompiledBundle {
  const normalized = new Map<string, string>();
  for (const [k, v] of Object.entries(files)) {
    normalized.set(normalizeVirtualPath(k), v);
  }

  const visited = new Set<string>();
  const visiting = new Set<string>();
  const modules: LoadedModule[] = [];

  function visit(vPath: string): void {
    const clean = normalizeVirtualPath(vPath);
    if (visited.has(clean)) return;
    if (visiting.has(clean)) {
      throw new Error(`Circular import detected involving '${clean}'`);
    }
    const source = normalized.get(clean);
    if (source === undefined) {
      throw new Error(`Virtual file not found: '${clean}'`);
    }
    visiting.add(clean);
    const program = parse(source, clean);
    const baseDir = clean.includes("/") ? clean.slice(0, clean.lastIndexOf("/")) : "";

    for (const imp of program.imports) {
      if (imp.kind !== "hp") continue;
      const target = resolveVirtualImport(baseDir, imp.source);
      visit(target);
    }

    visiting.delete(clean);
    visited.add(clean);
    modules.push({ file: clean, relName: clean, source, program });
  }

  const cleanEntry = normalizeVirtualPath(entryFile);
  visit(cleanEntry);
  return compileLoadedModules(modules, cleanEntry, options);
}

export function checkVirtualSource(source: string, file = "App.hp"): Diagnostic[] {
  const program = parse(source, file);
  return analyzeProgram(program);
}

function normalizeVirtualPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

function resolveVirtualImport(baseDir: string, rel: string): string {
  const combined = baseDir ? `${baseDir}/${rel}` : rel;
  const parts: string[] = [];
  for (const seg of combined.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}
