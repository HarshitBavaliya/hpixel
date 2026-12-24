import fs from "node:fs";
import path from "node:path";
import type { Diagnostic } from "./ast.js";
import { analyzeProgram } from "./analyzer.js";
import {
  compileLoadedModules,
  compileSingleModule,
  type CompiledBundle,
  type CompiledSingleModule,
  type CompileOptions,
  type LoadedModule,
  type SingleModuleOptions,
} from "./compiler-core.js";
import { parse } from "./parser.js";

export {
  compileSingleModule,
  type CompiledBundle,
  type CompiledSingleModule,
  type CompileOptions,
  type SingleModuleOptions,
};

export function checkProject(entryFilePath: string): Diagnostic[] {
  const modules = loadModuleGraph(path.resolve(entryFilePath));
  const diagnostics: Diagnostic[] = [];
  for (const mod of modules) {
    diagnostics.push(...analyzeProgram(mod.program));
  }
  return diagnostics;
}

export function compileProject(
  entryFilePath: string,
  options: CompileOptions = {}
): CompiledBundle {
  const absEntry = path.resolve(entryFilePath);
  const modules = loadModuleGraph(absEntry);
  return compileLoadedModules(modules, absEntry, options);
}

export function loadModuleGraph(entryFile: string): LoadedModule[] {
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: LoadedModule[] = [];
  const entryDir = path.dirname(path.resolve(entryFile));

  function visit(filePath: string): void {
    const abs = path.resolve(filePath);
    if (visited.has(abs)) return;
    if (visiting.has(abs)) {
      throw new Error(`Circular import detected involving '${abs}'`);
    }
    if (!fs.existsSync(abs)) {
      throw new Error(`File not found: '${abs}'`);
    }

    visiting.add(abs);
    const source = fs.readFileSync(abs, "utf8");
    const program = parse(source, abs);

    for (const imp of program.imports) {
      if (imp.kind !== "hp") continue;
      const target = path.resolve(path.dirname(abs), imp.source);
      visit(target);
    }

    visiting.delete(abs);
    visited.add(abs);
    const relName = path.relative(entryDir, abs).replace(/\\/g, "/") || path.basename(abs);
    ordered.push({ file: abs, relName, source, program });
  }

  visit(entryFile);
  return ordered;
}
