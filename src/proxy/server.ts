// The local Anthropic<->OpenAI translation proxy server.
// Reads its upstream target from the proxy state file (~/.csswitch-cs/proxy.state.json).

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

import { PROXY_PORT, CONFIG_DIR } from "../types.ts";
import { readProxyState } from "../proxy-manager.ts";
import { translateRequest } from "./translate-request.ts";
import { translateResponse } from "./translate-response.ts";
import { translateStream } from "./translate-stream.ts";
import { appendFileSync, mkdirSync } from "node:fs";

const PROXY_LOG = `${CONFIG_DIR}/proxy.log`;

/** Append a timestamped line to the proxy log. */
function logReq(msg: string): void {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  console.error(line.trimEnd());
  try {
    mkdirSync(CONFIG_DIR, { recursive: true });
    appendFileSync(PROXY_LOG, line);
  } catch {}
}

let serverInstance: ReturnType<typeof Bun.serve> | null = null;

/** Build an Anthropic-style error response body. */
function errorBody(_status: number, message: string): Any {
  return {
    type: "error",
    error: {
      type: "invalid_request_error",
      message,
    },
  };
}

export function startProxyServer(): void {
  serverInstance = Bun.serve({
    port: PROXY_PORT,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);

      // health check
      if (url.pathname === "/healthz") {
        return new Response("ok", { status: 200 });
      }

      // graceful shutdown endpoint
      if (url.pathname === "/__shutdown" && req.method === "POST") {
        setTimeout(() => process.exit(0), 100);
        return new Response("shutting down", { status: 200 });
      }

      // The main route: POST /v1/messages (Anthropic protocol)
      if (url.pathname === "/v1/messages" && req.method === "POST") {
        return handleMessages(req);
      }

      // GET /v1/models -> return static list from proxy state (OPERON_MODELS).
      // cscience normally skips this when OPERON_MODELS is set, but handle it anyway.
      if (url.pathname === "/v1/models" && req.method === "GET") {
        return handleModels();
      }

      return new Response(JSON.stringify(errorBody(404, `not found: ${url.pathname}`)), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  process.on("SIGTERM", () => {
    serverInstance?.stop(true);
    process.exit(0);
  });
  process.on("SIGINT", () => {
    serverInstance?.stop(true);
    process.exit(0);
  });

  console.error(`[csswitch-proxy] listening on http://127.0.0.1:${PROXY_PORT}`);
}

async function handleMessages(req: Request): Promise<Response> {
  const state = readProxyState();
  if (!state) {
    return jsonError(503, "proxy has no upstream configured (no proxy.state.json)");
  }

  let body: Any;
  try {
    body = await req.json();
  } catch {
    return jsonError(400, "invalid JSON body");
  }

  const translated = translateRequest(body, state.upstreamUrl, state.upstreamKey, {
    stripTools: state.stripTools ?? false,
    maxTokensCap: state.maxTokensCap ?? 0,
  });
  const isStream = !!body.stream;
  const requestModel = body.model ?? "unknown";
  const hasTools = Array.isArray(body.tools) && body.tools.length;
  logReq(`-> /v1/messages  model=${requestModel}  stream=${isStream}  tools=${hasTools ? body.tools.length : 0}  msgs=${body.messages?.length ?? 0}  max_tokens=${body.max_tokens ?? "?"}`);

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(translated.url, {
      method: "POST",
      headers: translated.headers,
      body: JSON.stringify(translated.body),
    });
  } catch (e) {
    logReq(`!! upstream fetch failed: ${(e as Error).message}`);
    return jsonError(502, `upstream fetch failed: ${(e as Error).message}`);
  }

  if (!upstreamRes.ok) {
    // pass upstream error through, re-wrapped as Anthropic error
    const text = await upstreamRes.text().catch(() => "");
    logReq(`<- upstream error ${upstreamRes.status}: ${text.slice(0, 200)}`);
    return new Response(
      JSON.stringify(errorBody(upstreamRes.status, `upstream error: ${text.slice(0, 500)}`)),
      { status: upstreamRes.status, headers: { "Content-Type": "application/json" } },
    );
  }

  logReq(`<- upstream ${upstreamRes.status}  stream=${isStream}`);

  if (isStream) {
    // streaming: translate SSE
    if (!upstreamRes.body) {
      return jsonError(502, "upstream returned no stream body");
    }
    const translatedStream = translateStream(upstreamRes.body, requestModel);
    return new Response(translatedStream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
      },
    });
  }

  // non-streaming: translate JSON response
  const oai = await upstreamRes.json();
  const anthropicRes = translateResponse(oai, requestModel);
  return new Response(JSON.stringify(anthropicRes), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function handleModels(): Response {
  const state = readProxyState();
  const modelsStr = state?.models ?? "";
  const data: Any[] = [];
  if (modelsStr) {
    if (modelsStr.startsWith("[")) {
      // JSON form
      try {
        const arr = JSON.parse(modelsStr);
        for (const m of arr) {
          data.push({ id: m.id, display_name: m.name ?? m.id, type: "model" });
        }
      } catch {}
    } else {
      // id:DisplayName pairs
      for (const pair of modelsStr.split(",")) {
        const [id, name] = pair.split(":");
        if (id?.trim()) data.push({ id: id.trim(), display_name: (name ?? id).trim(), type: "model" });
      }
    }
  }
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify(errorBody(status, message)), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
