import fs from "node:fs";
import path from "node:path";

export interface GjBridgeOptions {
  appName: string;
  distDir: string;
  port?: number;
}

/**
 * Generates a GujaratiLang v6.0.0 quick-check bridge script (`server.gj`)
 * using `hpixel_serve`, `hpixel_watch_check`, `hpixel_ws_broadcast`, and `file_vancho`.
 */
export function generateGujaratiBridgeScript(options: GjBridgeOptions): string {
  const port = options.port ?? 8080;
  const relDist = options.distDir.replace(/\\/g, "/");

  return `// Auto-generated HPixel <-> GujaratiLang v6.0.0 Bridge Check
// Run with: D:\\gujaratilang\\build\\gujarati.exe server.gj

aavo
  chhapo "=== HPixel + GujaratiLang v6.0.0 Fullstack Bridge ===";
  chhapo "App: ${options.appName}";

  watch_info = hpixel_watch_check("${relDist}/index.html", -1);
  meta = hpixel_parse_meta("App.hp");
  srv = hpixel_serve(0, "${relDist}", {
    "app_name": "${options.appName}",
    "once": 1
  });
  ws_res = hpixel_ws_broadcast("${options.appName}", "bridge_ready");

  chhapo "Target port for live server: ${port}";
  chhapo "Component meta:";
  chhapo meta["component"];
  chhapo "index.html exists:";
  chhapo watch_info["exists"];
  chhapo "index.html bytes:";
  chhapo watch_info["size"];
  chhapo "hpixel_serve requests served (SPA + RPC + AI SSE):";
  chhapo srv["requests_served"];
  chhapo "RFC 6455 /ws/hpixel broadcast ok:";
  chhapo ws_res["ws_ok"];
aavjo
`;
}

/**
 * Generates a persistent GujaratiLang v6.0.0 fullstack SPA + RPC + WebSocket + AI SSE server (`server-live.gj`).
 */
export function generateGujaratiLiveServerScript(
  appName: string,
  port = 8080,
  maxRequests = 10000
): string {
  return `// Persistent GujaratiLang v6.0.0 Fullstack Server for ${appName}
// Start with: D:\\gujaratilang\\build\\gujarati.exe server-live.gj
// Serves static SPA, /api/health, /api/rpc/*, /ws/hpixel, and /api/ai/stream

aavo
  chhapo "Starting GujaratiLang v6.0.0 HPixel Server for ${appName} on http://127.0.0.1:${port}";
  srv = hpixel_serve(${port}, ".", {
    "app_name": "${appName}",
    "once": 0,
    "max_requests": ${maxRequests}
  });
  chhapo "GujaratiLang HPixel server stopped. Requests served:";
  chhapo srv["requests_served"];
aavjo
`;
}

/**
 * Generates the ES6 GujaratiLang v6.0.0 client SDK (`gj-rpc.js`) with
 * `health()`, `saveState()`, `loadState()`, `subscribeStore()`, and `streamChat()`.
 */
export function generateGujaratiRpcClient(baseUrl = "http://127.0.0.1:8080"): string {
  return `// Auto-generated HPixel <-> GujaratiLang v6.0.0 RPC & AI Streaming Client
export function createGjClient(baseUrl = ${JSON.stringify(baseUrl)}) {
  const cleanBase = baseUrl.replace(/\\/+$/, "");

  return {
    async health() {
      const res = await fetch(\`\${cleanBase}/api/health\`);
      if (!res.ok) throw new Error(\`GujaratiLang health check failed: \${res.status}\`);
      return res.json();
    },

    async saveState(username, statePayload = {}) {
      const res = await fetch(\`\${cleanBase}/api/state/set\`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, ...statePayload }),
      });
      if (!res.ok) throw new Error(\`GujaratiLang save failed: \${res.status}\`);
      return res.json();
    },

    async loadState(username) {
      const res = await fetch(\`\${cleanBase}/api/progress/load?username=\${encodeURIComponent(username)}\`);
      if (!res.ok) throw new Error(\`GujaratiLang load failed: \${res.status}\`);
      return res.json();
    },

    subscribeStore(storeName, onDelta, onError) {
      if (typeof WebSocket === "undefined") {
        throw new Error("WebSocket is not available in this environment");
      }
      const wsUrl = cleanBase.replace(/^http/, "ws") + "/ws/hpixel?store=" + encodeURIComponent(storeName);
      const ws = new WebSocket(wsUrl);
      ws.addEventListener("message", (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data));
          onDelta(parsed);
        } catch {
          onDelta({ raw: ev.data });
        }
      });
      if (onError) {
        ws.addEventListener("error", onError);
      }
      return () => {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      };
    },

    async streamChat(prompt, onToken) {
      const url = \`\${cleanBase}/api/ai/stream?prompt=\${encodeURIComponent(prompt)}\`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(\`GujaratiLang AI stream failed: \${res.status}\`);
      if (!res.body || typeof res.body.getReader !== "function") {
        const text = await res.text();
        if (onToken) onToken(text);
        return text;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let fullText = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split(/\\r?\\n\\r?\\n/);
        buffer = events.pop() || "";

        for (const evt of events) {
          for (const line of evt.split(/\\r?\\n/)) {
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;
            try {
              const obj = JSON.parse(payload);
              const tok = obj.token ?? obj.delta ?? obj.text ?? "";
              if (tok) {
                fullText += tok;
                if (onToken) onToken(tok);
              }
            } catch {
              fullText += payload;
              if (onToken) onToken(payload);
            }
          }
        }
      }
      return fullText;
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
