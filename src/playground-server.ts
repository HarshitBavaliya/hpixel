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
