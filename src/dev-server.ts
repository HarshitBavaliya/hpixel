import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { compileProject, type CompiledBundle } from "./codegen.js";

export interface DevServerOptions {
  entryFile: string;
  port: number;
}

export function startDevServer(options: DevServerOptions): http.Server {
  const absEntry = path.resolve(options.entryFile);
  const watchDir = path.dirname(absEntry);
  const clients = new Set<http.ServerResponse>();

  let currentBundle: CompiledBundle | null = null;
  let lastError: string | null = null;

  function rebuild(): void {
    try {
      const start = performance.now();
      const bundle = compileProject(absEntry);
      currentBundle = bundle;
      lastError = null;
      const ms = (performance.now() - start).toFixed(1);
      console.log(
        `[hpixel] Built ${path.basename(absEntry)} (${bundle.entryComponent}) in ${ms}ms`
      );
      for (const warn of bundle.diagnostics.filter((d) => d.severity === "warning")) {
        console.warn(
          `[hpixel warn] ${warn.file}:${warn.line}:${warn.col} [${warn.code}] ${warn.message}`
        );
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      console.error(`[hpixel error]\n${lastError}`);
    }
    for (const res of clients) {
      res.write(`data: reload\n\n`);
    }
  }

  rebuild();

  let debounceTimer: NodeJS.Timeout | null = null;
  const watcher = fs.watch(watchDir, { recursive: true }, (_event, filename) => {
    if (!filename || !filename.endsWith(".hp")) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(rebuild, 80);
  });

  const server = http.createServer((req, res) => {
    const urlPath = (req.url ?? "/").split("?")[0];

    if (urlPath === "/__hpixel_events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write("retry: 1000\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }

    if (lastError) {
      res.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderErrorOverlay(lastError));
      return;
    }

    if (!currentBundle) {
      res.writeHead(503, { "Content-Type": "text/plain" });
      res.end("Building...");
      return;
    }

    if (urlPath === "/" || urlPath === "/index.html") {
      const liveReloadScript = `<script>new EventSource("/__hpixel_events").onmessage = () => location.reload();</script>`;
      const injectedHtml = currentBundle.html.replace("</body>", `  ${liveReloadScript}\n</body>`);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(injectedHtml);
      return;
    }

    if (urlPath === "/app.js") {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
      res.end(currentBundle.js);
      return;
    }

    if (urlPath === "/styles.css") {
      res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
      res.end(currentBundle.css);
      return;
    }

    if (urlPath === "/app.js.map") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(currentBundle.sourceMap));
      return;
    }

    // SPA fallback for client-side router paths without a file extension
    if (urlPath && !path.extname(urlPath)) {
      const liveReloadScript = `<script>new EventSource("/__hpixel_events").onmessage = () => location.reload();</script>`;
      const injectedHtml = currentBundle.html.replace("</body>", `  ${liveReloadScript}\n</body>`);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(injectedHtml);
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
  });

  server.on("close", () => {
    watcher.close();
    for (const res of clients) res.end();
    clients.clear();
  });

  server.listen(options.port, "127.0.0.1", () => {
    console.log(`[hpixel] Dev server listening on http://127.0.0.1:${options.port}`);
  });

  return server;
}

function renderErrorOverlay(message: string): string {
  const escaped = message
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>HPixel Compile Error</title></head>
<body style="margin:0;background:#0f172a;color:#f8fafc;font-family:ui-monospace,monospace;padding:32px;">
  <h2 style="color:#f87171;margin-top:0;">HPixel Compile Error</h2>
  <pre style="background:#1e293b;padding:20px;border-radius:10px;overflow:auto;line-height:1.5;">${escaped}</pre>
  <script>new EventSource("/__hpixel_events").onmessage = () => location.reload();</script>
</body>
</html>`;
}
