import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { analyzeProgram } from "./analyzer.js";
import type { Diagnostic, Program } from "./ast.js";
import { formatHpixelSource } from "./formatter.js";
import { LexerError } from "./lexer.js";
import { parse, ParseError } from "./parser.js";

export interface LspPosition {
  line: number;
  character: number;
}

export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

export interface LspDiagnostic {
  range: LspRange;
  severity: number;
  code: string;
  source: string;
  message: string;
}

interface SymbolEntry {
  name: string;
  kind: "component" | "store" | "state" | "derived" | "resource" | "fn" | "prop" | "import";
  detail: string;
  line: number; // 0-based
  col: number; // 0-based
  targetUri?: string;
}

const KEYWORD_COMPLETIONS = [
  "component",
  "island",
  "type",
  "interface",
  "store",
  "state",
  "derived",
  "resource",
  "effect",
  "onMount",
  "onDestroy",
  "fn",
  "style",
  "view",
  "router",
  "route",
  "fallback",
  "await",
  "pending",
  "then",
  "error",
  "if",
  "else",
  "for",
  "slot",
  "import",
  "Link",
  "$navigate",
  "$route",
];

const EVENT_COMPLETIONS = [
  "click",
  "input",
  "change",
  "submit",
  "keydown",
  "keyup",
  "focus",
  "blur",
  "mouseenter",
  "mouseleave",
];

const BIND_COMPLETIONS = ["value", "checked"];
const TRANSITION_COMPLETIONS = ["fade", "slide"];

export class LspSession {
  private readonly docs = new Map<string, string>();
  private readonly notifyFn: (method: string, params: unknown) => void;

  constructor(notifyFn: (method: string, params: unknown) => void = () => {}) {
    this.notifyFn = notifyFn;
  }

  getDiagnostics(uri: string, text: string): LspDiagnostic[] {
    const filePath = uriToPath(uri);
    try {
      const prog = parse(text, filePath);
      const diags = analyzeProgram(prog);
      return diags.map((d) => toLspDiag(d));
    } catch (err) {
      if (err instanceof LexerError || err instanceof ParseError) {
        return [
          {
            range: {
              start: { line: Math.max(0, err.line - 1), character: Math.max(0, err.col - 1) },
              end: { line: Math.max(0, err.line - 1), character: Math.max(0, err.col) },
            },
            severity: 1,
            code: "HP000",
            source: "hpixel",
            message: err.message,
          },
        ];
      }
      return [
        {
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
          severity: 1,
          code: "HP000",
          source: "hpixel",
          message: err instanceof Error ? err.message : String(err),
        },
      ];
    }
  }

  handleMessage(msg: {
    id?: number | string;
    method?: string;
    params?: Record<string, unknown>;
  }): unknown {
    const method = msg.method;
    const params = msg.params ?? {};

    if (method === "initialize") {
      return {
        capabilities: {
          textDocumentSync: 1,
          completionProvider: { triggerCharacters: [".", ":", "("] },
          hoverProvider: true,
          definitionProvider: true,
          documentFormattingProvider: true,
        },
        serverInfo: { name: "hpixel-lsp", version: "0.1.0" },
      };
    }

    if (method === "shutdown") {
      return null;
    }

    if (method === "textDocument/didOpen") {
      const td = params.textDocument as { uri: string; text: string } | undefined;
      if (td) {
        this.docs.set(td.uri, td.text);
        this.publishDiagnostics(td.uri, td.text);
      }
      return undefined;
    }

    if (method === "textDocument/didChange") {
      const td = params.textDocument as { uri: string } | undefined;
      const changes = params.contentChanges as { text: string }[] | undefined;
      if (td && changes && changes[0]) {
        this.docs.set(td.uri, changes[0].text);
        this.publishDiagnostics(td.uri, changes[0].text);
      }
      return undefined;
    }

    if (method === "textDocument/didClose") {
      const td = params.textDocument as { uri: string } | undefined;
      if (td) this.docs.delete(td.uri);
      return undefined;
    }

    if (method === "textDocument/completion") {
      const td = params.textDocument as { uri: string } | undefined;
      const pos = params.position as LspPosition | undefined;
      if (!td || !pos) return [];
      const text = this.docs.get(td.uri) ?? "";
      return this.complete(td.uri, text, pos);
    }

    if (method === "textDocument/hover") {
      const td = params.textDocument as { uri: string } | undefined;
      const pos = params.position as LspPosition | undefined;
      if (!td || !pos) return null;
      const text = this.docs.get(td.uri) ?? "";
      return this.hover(td.uri, text, pos);
    }

    if (method === "textDocument/definition") {
      const td = params.textDocument as { uri: string } | undefined;
      const pos = params.position as LspPosition | undefined;
      if (!td || !pos) return null;
      const text = this.docs.get(td.uri) ?? "";
      return this.definition(td.uri, text, pos);
    }

    if (method === "textDocument/formatting") {
      const td = params.textDocument as { uri: string } | undefined;
      if (!td) return [];
      const text = this.docs.get(td.uri) ?? "";
      const formatted = formatHpixelSource(text);
      const lineCount = text.split("\n").length;
      return [
        {
          range: {
            start: { line: 0, character: 0 },
            end: { line: lineCount, character: 0 },
          },
          newText: formatted,
        },
      ];
    }

    return null;
  }

  private publishDiagnostics(uri: string, text: string): void {
    const diagnostics = this.getDiagnostics(uri, text);
    this.notifyFn("textDocument/publishDiagnostics", { uri, diagnostics });
  }

  private complete(uri: string, text: string, pos: LspPosition) {
    const lines = text.split("\n");
    const lineText = lines[pos.line] ?? "";
    const prefix = lineText.slice(0, pos.character);

    if (prefix.endsWith("on:") || /\bon:[a-zA-Z-]*$/.test(prefix)) {
      return EVENT_COMPLETIONS.map((label) => ({ label, kind: 23, detail: "HPixel event" }));
    }
    if (prefix.endsWith("bind:") || /\bbind:[a-zA-Z-]*$/.test(prefix)) {
      return BIND_COMPLETIONS.map((label) => ({ label, kind: 10, detail: "HPixel two-way binding" }));
    }
    if (prefix.endsWith("transition:") || /\btransition:[a-zA-Z-]*$/.test(prefix)) {
      return TRANSITION_COMPLETIONS.map((label) => ({ label, kind: 20, detail: "HPixel transition" }));
    }

    const items = KEYWORD_COMPLETIONS.map((label) => ({
      label,
      kind: 14,
      detail: "HPixel keyword",
    }));

    const syms = extractSymbols(uri, text);
    for (const s of syms) {
      items.push({
        label: s.name,
        kind: s.kind === "fn" ? 3 : s.kind === "component" || s.kind === "store" ? 7 : 6,
        detail: s.detail,
      });
    }
    return items;
  }

  private hover(uri: string, text: string, pos: LspPosition) {
    const word = wordAtPosition(text, pos);
    if (!word) return null;
    const sym = extractSymbols(uri, text).find((s) => s.name === word);
    if (!sym) return null;
    return {
      contents: {
        kind: "markdown",
        value: `\`\`\`hpixel\n${sym.detail}\n\`\`\``,
      },
    };
  }

  private definition(uri: string, text: string, pos: LspPosition) {
    const word = wordAtPosition(text, pos);
    if (!word) return null;
    const sym = extractSymbols(uri, text).find((s) => s.name === word);
    if (!sym) return null;
    if (sym.targetUri) {
      return {
        uri: sym.targetUri,
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 0 },
        },
      };
    }
    return {
      uri,
      range: {
        start: { line: sym.line, character: sym.col },
        end: { line: sym.line, character: sym.col + sym.name.length },
      },
    };
  }
}

function extractSymbols(uri: string, text: string): SymbolEntry[] {
  const filePath = uriToPath(uri);
  let prog: Program;
  try {
    prog = parse(text, filePath);
  } catch {
    return [];
  }
  const out: SymbolEntry[] = [];
  for (const imp of prog.imports) {
    const targetPath = path.resolve(path.dirname(filePath), imp.source);
    out.push({
      name: imp.name,
      kind: "import",
      detail: `import ${imp.name} from "${imp.source}"`,
      line: imp.span.line - 1,
      col: imp.span.col - 1,
      targetUri: pathToFileURL(targetPath).href,
    });
  }
  for (const st of prog.stores) {
    out.push({
      name: st.name,
      kind: "store",
      detail: `store ${st.name}`,
      line: st.span.line - 1,
      col: st.span.col - 1,
    });
    for (const s of st.states) {
      out.push({
        name: s.name,
        kind: "state",
        detail: `state ${s.name} = ${s.initExpr}`,
        line: s.span.line - 1,
        col: s.span.col - 1,
      });
    }
  }
  for (const comp of prog.components) {
    const paramList = comp.props
      .map((p) => {
        const t = p.typeAnnotation ? `: ${p.typeAnnotation}` : "";
        return p.defaultExpr ? `${p.name}${t} = ${p.defaultExpr}` : `${p.name}${t}`;
      })
      .join(", ");
    out.push({
      name: comp.name,
      kind: "component",
      detail: `component ${comp.name}(${paramList})`,
      line: comp.span.line - 1,
      col: comp.span.col - 1,
    });
    for (const p of comp.props) {
      const t = p.typeAnnotation ? `: ${p.typeAnnotation}` : "";
      out.push({
        name: p.name,
        kind: "prop",
        detail: p.defaultExpr ? `prop ${p.name}${t} = ${p.defaultExpr}` : `prop ${p.name}${t}`,
        line: p.span.line - 1,
        col: p.span.col - 1,
      });
    }
    for (const s of comp.states) {
      const t = s.typeAnnotation ? `: ${s.typeAnnotation}` : "";
      out.push({
        name: s.name,
        kind: "state",
        detail: `state ${s.name}${t} = ${s.initExpr}`,
        line: s.span.line - 1,
        col: s.span.col - 1,
      });
    }
    for (const d of comp.deriveds) {
      const t = d.typeAnnotation ? `: ${d.typeAnnotation}` : "";
      out.push({
        name: d.name,
        kind: "derived",
        detail: `derived ${d.name}${t} = ${d.expr}`,
        line: d.span.line - 1,
        col: d.span.col - 1,
      });
    }
    for (const r of comp.resources) {
      out.push({
        name: r.name,
        kind: "resource",
        detail: `resource ${r.name} = ${r.fetcherExpr}`,
        line: r.span.line - 1,
        col: r.span.col - 1,
      });
    }
    for (const fn of comp.functions) {
      const fParams = fn.params
        .map((pn, idx) => (fn.paramTypes[idx] ? `${pn}: ${fn.paramTypes[idx]}` : pn))
        .join(", ");
      const ret = fn.returnType ? `: ${fn.returnType}` : "";
      out.push({
        name: fn.name,
        kind: "fn",
        detail: `fn ${fn.name}(${fParams})${ret}`,
        line: fn.span.line - 1,
        col: fn.span.col - 1,
      });
    }
  }
  return out;
}

function wordAtPosition(text: string, pos: LspPosition): string | null {
  const line = text.split("\n")[pos.line];
  if (!line) return null;
  let start = pos.character;
  let end = pos.character;
  while (start > 0 && /[a-zA-Z0-9_$]/.test(line[start - 1]!)) start--;
  while (end < line.length && /[a-zA-Z0-9_$]/.test(line[end]!)) end++;
  const word = line.slice(start, end);
  return word || null;
}

function toLspDiag(d: Diagnostic): LspDiagnostic {
  const line = Math.max(0, d.line - 1);
  const col = Math.max(0, d.col - 1);
  return {
    range: { start: { line, character: col }, end: { line, character: col + 1 } },
    severity: d.severity === "error" ? 1 : 2,
    code: d.code,
    source: "hpixel",
    message: d.message,
  };
}

function uriToPath(uri: string): string {
  if (uri.startsWith("file://")) {
    try {
      return fileURLToPath(uri);
    } catch {
      return uri;
    }
  }
  return uri;
}

function sendLspMessage(payload: unknown): void {
  const json = JSON.stringify(payload);
  const byteLen = Buffer.byteLength(json, "utf8");
  process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
}

export function startLspStdioServer(): void {
  const session = new LspSession((method, params) => {
    sendLspMessage({ jsonrpc: "2.0", method, params });
  });

  let buffer = Buffer.alloc(0);

  process.stdin.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;
      const headerText = buffer.slice(0, headerEnd).toString("utf8");
      const match = /Content-Length:\s*(\d+)/i.exec(headerText);
      if (!match) {
        buffer = buffer.slice(headerEnd + 4);
        continue;
      }
      const len = Number(match[1]);
      const bodyStart = headerEnd + 4;
      if (buffer.length < bodyStart + len) break;

      const bodyStr = buffer.slice(bodyStart, bodyStart + len).toString("utf8");
      buffer = buffer.slice(bodyStart + len);

      try {
        const msg = JSON.parse(bodyStr) as {
          id?: number | string;
          method?: string;
          params?: Record<string, unknown>;
        };
        if (msg.method === "exit") {
          process.exit(0);
        }
        const result = session.handleMessage(msg);
        if (msg.id !== undefined) {
          sendLspMessage({ jsonrpc: "2.0", id: msg.id, result: result ?? null });
        }
      } catch (err) {
        console.error("[hpixel-lsp error]", err);
      }
    }
  });
}
