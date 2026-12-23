import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function startPlaygroundServer(port = 4173): http.Server {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const pkgRoot = path.resolve(thisDir, "..");
  const playgroundHtml = path.join(pkgRoot, "playground", "index.html");
  const distDir = path.join(pkgRoot, "dist");

  const server = http.createServer((req, res) => {
    const urlPath = (req.url ?? "/").split("?")[0] ?? "/";

    if (urlPath === "/" || urlPath === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fs.readFileSync(playgroundHtml, "utf8"));
      return;
    }

    if (urlPath.startsWith("/compiler/") && urlPath.endsWith(".js")) {
      const rel = urlPath.slice("/compiler/".length);
      const target = path.resolve(distDir, rel);
      if (!target.startsWith(distDir) || !fs.existsSync(target)) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not Found");
        return;
      }
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
      res.end(fs.readFileSync(target, "utf8"));
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(`[hpixel] Interactive Browser Playground running at http://127.0.0.1:${port}`);
  });

  return server;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

export function startWebsiteServer(port = 4174): http.Server {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const pkgRoot = path.resolve(thisDir, "..");
  const websiteDir = path.join(pkgRoot, "website");

  const server = http.createServer((req, res) => {
    const rawPath = (req.url ?? "/").split("?")[0] ?? "/";
    const rel = rawPath === "/" ? "index.html" : rawPath.replace(/^\/+/, "");
    const target = path.resolve(websiteDir, rel);

    if (!target.startsWith(websiteDir) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }

    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream" });
    res.end(fs.readFileSync(target));
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(`[hpixel] Website portal running at http://127.0.0.1:${port}`);
  });

  return server;
}
