const path = require("path");
const fs = require("fs");
const cp = require("child_process");
const vscode = require("vscode");

let lspProc = null;
let buffer = Buffer.alloc(0);
let nextId = 1;
const pending = new Map();
let diagnosticCollection = null;

function sendLsp(method, params, expectResponse = true) {
  if (!lspProc || !lspProc.stdin.writable) return Promise.resolve(null);
  const id = expectResponse ? nextId++ : undefined;
  const payload = id !== undefined
    ? { jsonrpc: "2.0", id, method, params }
    : { jsonrpc: "2.0", method, params };
  const json = JSON.stringify(payload);
  const frame = `Content-Length: ${Buffer.byteLength(json, "utf8")}\r\n\r\n${json}`;
  lspProc.stdin.write(frame);
  if (!expectResponse) return Promise.resolve(null);
  return new Promise((resolve) => pending.set(id, resolve));
}

function findCliPath(context) {
  const folders = vscode.workspace.workspaceFolders || [];
  for (const f of folders) {
    const candidate = path.join(f.uri.fsPath, "dist", "cli.js");
    if (fs.existsSync(candidate)) return candidate;
  }
  const serverBundled = path.join(context.extensionPath, "server", "cli.js");
  if (fs.existsSync(serverBundled)) return serverBundled;
  const repoBundled = path.resolve(context.extensionPath, "..", "..", "dist", "cli.js");
  if (fs.existsSync(repoBundled)) return repoBundled;
  return null;
}

function activate(context) {
  diagnosticCollection = vscode.languages.createDiagnosticCollection("hpixel");
  context.subscriptions.push(diagnosticCollection);

  const cliPath = findCliPath(context);
  if (cliPath) {
    lspProc = cp.spawn(process.execPath, [cliPath, "lsp"], { stdio: ["pipe", "pipe", "pipe"] });
    lspProc.stdout.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (true) {
        const idx = buffer.indexOf("\r\n\r\n");
        if (idx === -1) break;
        const header = buffer.slice(0, idx).toString("utf8");
        const m = /Content-Length:\s*(\d+)/i.exec(header);
        if (!m) { buffer = buffer.slice(idx + 4); continue; }
        const len = Number(m[1]);
        const start = idx + 4;
        if (buffer.length < start + len) break;
        const msg = JSON.parse(buffer.slice(start, start + len).toString("utf8"));
        buffer = buffer.slice(start + len);

        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg.result);
          pending.delete(msg.id);
        } else if (msg.method === "textDocument/publishDiagnostics" && msg.params) {
          const uri = vscode.Uri.parse(msg.params.uri);
          const diags = (msg.params.diagnostics || []).map((d) => {
            const range = new vscode.Range(
              d.range.start.line,
              d.range.start.character,
              d.range.end.line,
              d.range.end.character
            );
            const sev = d.severity === 1
              ? vscode.DiagnosticSeverity.Error
              : vscode.DiagnosticSeverity.Warning;
            return new vscode.Diagnostic(range, `[${d.code}] ${d.message}`, sev);
          });
          diagnosticCollection.set(uri, diags);
        }
      }
    });
    sendLsp("initialize", { processId: process.pid, rootUri: null, capabilities: {} });
  }

  for (const doc of vscode.workspace.textDocuments) {
    if (doc.languageId === "hpixel") {
      sendLsp("textDocument/didOpen", {
        textDocument: { uri: doc.uri.toString(), languageId: "hpixel", version: doc.version, text: doc.getText() },
      }, false);
    }
  }

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((doc) => {
      if (doc.languageId === "hpixel") {
        sendLsp("textDocument/didOpen", {
          textDocument: { uri: doc.uri.toString(), languageId: "hpixel", version: doc.version, text: doc.getText() },
        }, false);
      }
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.languageId === "hpixel") {
        sendLsp("textDocument/didChange", {
          textDocument: { uri: e.document.uri.toString(), version: e.document.version },
          contentChanges: [{ text: e.document.getText() }],
        }, false);
      }
    }),
    vscode.languages.registerCompletionItemProvider("hpixel", {
      async provideCompletionItems(doc, pos) {
        const res = await sendLsp("textDocument/completion", {
          textDocument: { uri: doc.uri.toString() },
          position: { line: pos.line, character: pos.character },
        });
        return (res || []).map((item) => new vscode.CompletionItem(item.label));
      },
    }, ".", ":", "("),
    vscode.languages.registerHoverProvider("hpixel", {
      async provideHover(doc, pos) {
        const res = await sendLsp("textDocument/hover", {
          textDocument: { uri: doc.uri.toString() },
          position: { line: pos.line, character: pos.character },
        });
        return res && res.contents ? new vscode.Hover(res.contents.value) : null;
      },
    }),
    vscode.languages.registerDefinitionProvider("hpixel", {
      async provideDefinition(doc, pos) {
        const res = await sendLsp("textDocument/definition", {
          textDocument: { uri: doc.uri.toString() },
          position: { line: pos.line, character: pos.character },
        });
        if (!res) return null;
        return new vscode.Location(
          vscode.Uri.parse(res.uri),
          new vscode.Range(res.range.start.line, res.range.start.character, res.range.end.line, res.range.end.character)
        );
      },
    }),
    vscode.languages.registerDocumentFormattingEditProvider("hpixel", {
      async provideDocumentFormattingEdits(doc) {
        const res = await sendLsp("textDocument/formatting", {
          textDocument: { uri: doc.uri.toString() },
        });
        return (res || []).map((edit) =>
          vscode.TextEdit.replace(
            new vscode.Range(edit.range.start.line, edit.range.start.character, edit.range.end.line, edit.range.end.character),
            edit.newText
          )
        );
      },
    })
  );
}

function deactivate() {
  if (lspProc) lspProc.kill();
}

module.exports = { activate, deactivate };
