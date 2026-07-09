// Web dashboard server for csswitch.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

import { loadConfig, getActiveProfile, upsertProfile, removeProfile, validateProfile, reorderProfiles } from "../config.ts";
import { getStatusCached, forceKillPort, stopDaemon, isPortListening } from "../cscience.ts";
import { switchTo } from "../switcher.ts";
import { isProxyAlive, stopProxy } from "../proxy-manager.ts";
import type { Profile } from "../types.ts";
import { DEFAULT_PORT } from "../types.ts";
import { execSync } from "node:child_process";
import { detectModels } from "../detect.ts";
// Embed static assets at build time (works in both dev and compiled binary).
// .html.txt avoids Bun's special HTMLBundle handling so the import yields a plain string.
import indexHtml from "./public/index.html.txt" with { type: "text" };
import styleCss from "./public/style.css" with { type: "text" };
import appJs from "./public/app.js" with { type: "text" };

/** Serve an embedded static asset by name. Always no-cache so new builds show immediately. */
function serveStatic(path: string): Response | null {
  const noCache = { "Cache-Control": "no-cache, no-store, must-revalidate" };
  if (path === "/" || path === "/index.html") {
    return new Response(indexHtml, { headers: { "Content-Type": "text/html; charset=utf-8", ...noCache } });
  }
  if (path === "/style.css") {
    return new Response(styleCss, { headers: { "Content-Type": "text/css; charset=utf-8", ...noCache } });
  }
  if (path === "/app.js") {
    return new Response(appJs, { headers: { "Content-Type": "application/javascript; charset=utf-8", ...noCache } });
  }
  return null;
}

export function startUiServer(port: number): void {
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;

      // --- API routes ---
      if (path === "/api/profiles" && req.method === "GET") {
        return jsonResponse(await apiGetProfiles());
      }
      if (path === "/api/status" && req.method === "GET") {
        return jsonResponse(await apiGetStatus());
      }
      if (path === "/api/switch" && req.method === "POST") {
        const body = await req.json() as { name: string; restart?: boolean };
        return jsonResponse(await apiSwitch(body.name, body.restart ?? true));
      }
      if (path === "/api/profiles" && req.method === "POST") {
        const body = await req.json() as { key: string; profile: Profile };
        return jsonResponse(apiAddProfile(body.key, body.profile));
      }
      if (path === "/api/detect-models" && req.method === "POST") {
        const body = await req.json() as { url: string; key: string; protocol: string };
        return jsonResponse(await apiDetectModels(body.url, body.key, body.protocol as any));
      }
      if (path === "/api/reorder" && req.method === "POST") {
        const body = await req.json() as { keys: string[] };
        return jsonResponse(apiReorder(body.keys));
      }
      if (path === "/api/restart" && req.method === "POST") {
        return jsonResponse(await apiRestart());
      }
      if (path === "/api/stop" && req.method === "POST") {
        return jsonResponse(apiStop());
      }
      if (path.startsWith("/api/profiles/") && req.method === "DELETE") {
        const key = decodeURIComponent(path.slice("/api/profiles/".length));
        return jsonResponse(apiDeleteProfile(key));
      }

      // --- static files (embedded at build time) ---
      const stat = serveStatic(path);
      if (stat) return stat;
      return new Response("not found", { status: 404 });
    },
  });

  console.log(`\n  csswitch dashboard → http://127.0.0.1:${port}\n`);
  // try to open the browser
  try {
    execSync(`open http://127.0.0.1:${port}`, { stdio: "ignore" });
  } catch {}

  process.on("SIGINT", () => { server.stop(true); process.exit(0); });
  process.on("SIGTERM", () => { server.stop(true); process.exit(0); });
}

function jsonResponse(data: Any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function apiGetProfiles() {
  const cfg = loadConfig();
  // Sort by order field for consistent UI display
  const entries = Object.entries(cfg.profiles)
    .sort(([, a], [, b]) => (a.order ?? 0) - (b.order ?? 0));
  const profiles = entries.map(([key, p]) => ({
    key,
    name: p.name,
    protocol: p.protocol,
    baseUrl: p.baseUrl,
    apiKey: p.apiKey, // full key for local detect operations
    apiKeyMasked: maskKey(p.apiKey),
    modelCount: p.models ? countModels(p.models) : 0,
    models: p.models,
    port: p.port ?? DEFAULT_PORT,
    notes: p.notes,
    maxTokens: p.maxTokens ?? 0,
    stripTools: p.stripTools ?? false,
    active: cfg.active === key,
  }));
  return { active: cfg.active, profiles };
}

async function apiGetStatus() {
  const cfg = loadConfig();
  const active = getActiveProfile(cfg);
  const status = getStatusCached();
  const proxyAlive = await isProxyAlive();
  return {
    activeProfile: active ? { key: active.key, name: active.profile.name, protocol: active.profile.protocol } : null,
    daemon: status,
    proxy: { running: proxyAlive },
  };
}

async function apiSwitch(name: string, restart: boolean) {
  const cfg = loadConfig();
  if (!cfg.profiles[name]) {
    return { ok: false, message: `no such profile: '${name}'` };
  }
  try {
    const result = await switchTo(cfg, name, { restart });
    return result;
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

function apiAddProfile(key: string, profile: Profile) {
  const cfg = loadConfig();
  try {
    // When editing an existing profile, allow empty apiKey = keep the original
    if (!profile.apiKey?.trim() && cfg.profiles[key]) {
      profile.apiKey = cfg.profiles[key].apiKey;
    }
    // Also preserve order if editing (don't reset order)
    if (cfg.profiles[key] && profile.order == null) {
      profile.order = cfg.profiles[key].order;
    }
    validateProfile(profile);
    upsertProfile(cfg, key, profile);
    return { ok: true, message: `saved profile '${key}'` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

function apiDeleteProfile(key: string) {
  const cfg = loadConfig();
  try {
    removeProfile(cfg, key);
    return { ok: true, message: `removed profile '${key}'` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

function apiReorder(keys: string[]) {
  const cfg = loadConfig();
  try {
    reorderProfiles(cfg, keys);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

/** Force restart: kill any zombie/running daemon, then re-switch to active profile. */
async function apiRestart() {
  const cfg = loadConfig();
  const active = getActiveProfile(cfg);
  if (!active) {
    return { ok: false, message: "no active profile to restart" };
  }
  const port = active.profile.port ?? DEFAULT_PORT;
  // Kill anything on the port (zombie or running daemon)
  forceKillPort(port);
  await Bun.sleep(1000);
  // Also try graceful stop
  stopDaemon();
  await Bun.sleep(500);
  // Re-switch (writes byok.env + starts proxy if needed + starts daemon)
  try {
    const result = await switchTo(cfg, active.key, { restart: true });
    return result;
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

/** Stop everything: daemon + proxy. */
function apiStop() {
  const cfg = loadConfig();
  const active = getActiveProfile(cfg);
  const port = active?.profile.port ?? DEFAULT_PORT;
  try {
    stopDaemon();
    if (isPortListening(port)) forceKillPort(port);
    stopProxy();
    return { ok: true, message: "stopped" };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

function maskKey(key: string): string {
  if (key.length <= 10) return "*".repeat(key.length);
  return key.slice(0, 5) + "..." + key.slice(-4);
}

async function apiDetectModels(url: string, key: string, protocol: string) {
  if (!url || !key) {
    return { ok: false, models: [], error: "url and key are required" };
  }
  const result = await detectModels(url, key, protocol as "anthropic" | "openai");
  return result;
}

function countModels(modelsStr: string): number {
  if (modelsStr.startsWith("[")) {
    try { return JSON.parse(modelsStr).length; } catch { return 0; }
  }
  return modelsStr.split(",").filter((s) => s.trim()).length;
}
