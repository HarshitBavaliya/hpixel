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
 * verified against GujaratiLang v5.8.0+ built-ins (`hpixel_parse_meta`, `hpixel_serve`).
 */
export function generateGujaratiBridgeScript(options: GjBridgeOptions): string {
  const port = options.port ?? 8080;
  const liveWaitMs = options.liveWaitMs ?? 25;
  const relDist = options.distDir.replace(/\\/g, "/");

  return `// Auto-generated HPixel <-> GujaratiLang v6.0.0 Bridge Check
// Run with: gujarati server.gj

aavo
  chhapo "=== HPixel + GujaratiLang v6.0.0 Fullstack + AI Studio Bridge ===";
  chhapo "App: ${options.appName}";

  server = web_server_scaffold(${port}, "127.0.0.1");
  router = web_router_create();
  health = web_api_endpoint(router, "GET", "/api/health", "handle_health");
  rpc_ep = web_api_endpoint(router, "POST", "/api/rpc/action", "handle_rpc");
  ai_ep = web_api_endpoint(router, "GET", "/api/ai/stream", "handle_ai_stream");
  static_cfg = web_static_serve(router, "/", "${relDist}");

  meta = hpixel_parse_meta("component ${options.appName} { state ready = 1 }");
  html_preview = file_vancho("${relDist}/index.html");
  live_res = http_live_serve_once(0, "{\\"service\\":\\"hpixel-gujaratilang\\",\\"app\\":\\"${options.appName}\\",\\"version\\":\\"5.8.0\\",\\"status\\":\\"ok\\"}", ${liveWaitMs});

  chhapo "Server status: " + server["status"] + " on http://" + server["host"] + ":${port}";
  chhapo "Component: " + meta["component"];
  chhapo "Static dir: " + static_cfg["directory"];
  chhapo "HTML bytes:";
  chhapo lambai(html_preview);
  chhapo "Registered routes: " + health["method"] + " " + health["path"] + ", " + rpc_ep["method"] + " " + rpc_ep["path"] + ", " + ai_ep["path"];
  chhapo "Live RPC socket bound:";
  chhapo live_res["bound"];
aavjo
`;
}

/**
 * Generates a persistent SPA + JSON RPC + AI SSE GujaratiLang backend server (`server-live.gj`)
 * backed natively by GujaratiLang v5.8.0 `hpixel_serve`.
 */
export function generateGujaratiLiveServerScript(
  appName: string,
  port = 8080,
  maxRequests = 10000,
  timeoutMs = 3600000
): string {
  void timeoutMs;
  return `// Persistent GujaratiLang v5.8.0 HPixel SPA + RPC + AI SSE Server for ${appName}
// Start with: gujarati server-live.gj

aavo
  chhapo "Starting persistent GujaratiLang HPixel+AI backend for ${appName} on http://127.0.0.1:${port}";
  chhapo "Endpoints: / (SPA), /api/health, /api/state/set, /api/state/get, /api/rpc/:action, /api/ai/stream (SSE)";
  srv = hpixel_serve(${port}, ".", {
    "app_name": "${appName}",
    "once": 0,
    "max_requests": ${maxRequests}
  });
  chhapo "GujaratiLang server stopped. Requests served:";
  chhapo srv["requests_served"];
aavjo
`;
}

export function generateGujaratiRpcClient(baseUrl = "http://127.0.0.1:8080"): string {
  const wsBase = baseUrl.replace(/^http:/, "ws:").replace(/^https:/, "wss:");
  return `// Auto-generated HPixel v6.0.0 <-> GujaratiLang Reactive + WS + AI RPC Client
export function createGjClient(baseUrl = ${JSON.stringify(baseUrl)}) {
  return {
    async health() {
      const res = await fetch(\`\${baseUrl}/api/health\`);
      if (!res.ok) throw new Error(\`GujaratiLang health check failed: \${res.status}\`);
      return res.json();
    },
    async saveState(username, statePayload) {
      const res = await fetch(\`\${baseUrl}/api/state/set\`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: username, data: statePayload }),
      });
      if (!res.ok) throw new Error(\`GujaratiLang save failed: \${res.status}\`);
      return res.json();
    },
    async loadState(username) {
      const res = await fetch(\`\${baseUrl}/api/state/get?key=\${encodeURIComponent(username)}\`);
      if (!res.ok) throw new Error(\`GujaratiLang load failed: \${res.status}\`);
      return res.json();
    },
    async callRpc(action, payload) {
      const res = await fetch(\`\${baseUrl}/api/rpc/\${encodeURIComponent(action)}\`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload || {}),
      });
      if (!res.ok) throw new Error(\`GujaratiLang RPC failed: \${res.status}\`);
      return res.json();
    },
    async ragQuery(query) {
      return this.callRpc("rag_query", { query });
    },
    async streamChat(prompt, onToken) {
      const res = await fetch(\`\${baseUrl}/api/ai/stream?prompt=\${encodeURIComponent(prompt || "Namaste")}\`);
      if (!res.ok) throw new Error(\`GujaratiLang AI stream failed: \${res.status}\`);
      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let full = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          full += chunk;
          if (onToken) onToken(chunk);
        }
        return full;
      }
      const txt = await res.text();
      if (onToken) onToken(txt);
      return txt;
    },
    subscribeStore(storeName, onDelta, onError) {
      const wsUrl = \`${wsBase}/ws/hpixel?store=\${encodeURIComponent(storeName || "default")}\`;
      if (typeof WebSocket !== "undefined") {
        const ws = new WebSocket(wsUrl);
        ws.onmessage = (ev) => {
          try { onDelta(JSON.parse(String(ev.data))); } catch { onDelta({ raw: ev.data }); }
        };
        if (onError) ws.onerror = onError;
        return () => ws.close();
      }
      return () => {};
    },
    async getLeaderboard() {
      const res = await fetch(\`\${baseUrl}/api/rpc/leaderboard\`, { method: "POST", body: "{}" });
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
