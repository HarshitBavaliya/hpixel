import fs from "node:fs";
import path from "node:path";

export interface GjBridgeOptions {
  appName: string;
  distDir: string;
  port?: number;
  liveWaitMs?: number;
}

/**
 * Generates a quick-check GujaratiLang (`.gj`) bridge script
 * verified against GujaratiLang v5.6.0 built-ins.
 */
export function generateGujaratiBridgeScript(options: GjBridgeOptions): string {
  const port = options.port ?? 8080;
  const liveWaitMs = options.liveWaitMs ?? 25;
  const relDist = options.distDir.replace(/\\/g, "/");

  return `// Auto-generated HPixel <-> GujaratiLang Bridge Check
// Run with: D:\\gujaratilang\\build\\gujarati.exe server.gj

aavo
  chhapo "=== HPixel + GujaratiLang Fullstack Bridge ===";
  chhapo "App: ${options.appName}";

  server = web_server_scaffold(${port}, "127.0.0.1");
  router = web_router_create();
  health = web_api_endpoint(router, "GET", "/api/health", "handle_health");
  rpc_ep = web_api_endpoint(router, "GET", "/api/leaderboard", "handle_leaderboard");
  static_cfg = web_static_serve(router, "/", "${relDist}");

  html_preview = file_vancho("${relDist}/index.html");
  live_res = http_live_serve_once(0, "{\\"service\\":\\"hpixel-gujaratilang\\",\\"app\\":\\"${options.appName}\\",\\"status\\":\\"ok\\"}", ${liveWaitMs});

  chhapo "Server status: " + server["status"] + " on http://" + server["host"] + ":${port}";
  chhapo "Static dir: " + static_cfg["directory"];
  chhapo "HTML bytes:";
  chhapo lambai(html_preview);
  chhapo "Registered routes: " + health["method"] + " " + health["path"] + ", " + rpc_ep["method"] + " " + rpc_ep["path"];
  chhapo "Live RPC socket bound:";
  chhapo live_res["bound"];
aavjo
`;
}

/**
 * Generates a persistent multi-route + WebSocket GujaratiLang backend server (`server-live.gj`)
 * backed by `ub_serve_multi` with JSON disk persistence.
 */
export function generateGujaratiLiveServerScript(
  appName: string,
  port = 8080,
  maxRequests = 10000,
  timeoutMs = 3600000
): string {
  return `// Persistent GujaratiLang Multi-Route API + WebSocket Backend for ${appName}
// Start with: D:\\gujaratilang\\build\\gujarati.exe server-live.gj

aavo
  chhapo "Starting persistent GujaratiLang backend for ${appName} on http://127.0.0.1:${port}";
  chhapo "Endpoints: /api/health, /api/progress/save, /api/progress/load, /api/leaderboard, /ws/coop";
  srv = ub_serve_multi(${port}, {
    "max_requests": ${maxRequests},
    "timeout_ms": ${timeoutMs},
    "async": 0,
    "db_path": "hpixel-db.json"
  });
  chhapo "GujaratiLang server stopped. Requests served:";
  chhapo srv["served"];
aavjo
`;
}

export function generateGujaratiRpcClient(baseUrl = "http://127.0.0.1:8080"): string {
  return `// Auto-generated HPixel <-> GujaratiLang RPC Client
export function createGjClient(baseUrl = ${JSON.stringify(baseUrl)}) {
  return {
    async health() {
      const res = await fetch(\`\${baseUrl}/api/health\`);
      if (!res.ok) throw new Error(\`GujaratiLang health check failed: \${res.status}\`);
      return res.json();
    },
    async saveState(username, statePayload) {
      const res = await fetch(\`\${baseUrl}/api/progress/save\`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, ...statePayload }),
      });
      if (!res.ok) throw new Error(\`GujaratiLang save failed: \${res.status}\`);
      return res.json();
    },
    async loadState(username) {
      const res = await fetch(\`\${baseUrl}/api/progress/load?username=\${encodeURIComponent(username)}\`);
      if (!res.ok) throw new Error(\`GujaratiLang load failed: \${res.status}\`);
      return res.json();
    },
    async getLeaderboard() {
      const res = await fetch(\`\${baseUrl}/api/leaderboard\`);
      if (!res.ok) throw new Error(\`GujaratiLang leaderboard failed: \${res.status}\`);
      return res.json();
    }
  };
}
`;
}

export function writeGujaratiBridge(
  outDir: string,
  appName: string,
  port = 8080
): string {
  const bridgePath = path.join(outDir, "server.gj");
  fs.writeFileSync(
    bridgePath,
    generateGujaratiBridgeScript({ appName, distDir: ".", port }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(outDir, "server-live.gj"),
    generateGujaratiLiveServerScript(appName, port),
    "utf8"
  );
  fs.writeFileSync(
    path.join(outDir, "gj-rpc.js"),
    generateGujaratiRpcClient(`http://127.0.0.1:${port}`),
    "utf8"
  );
  return bridgePath;
}
