import { PROXY_PORT, type Profile, CONFIG_DIR } from "./types.ts";
import { existsSync, readFileSync, writeFileSync, mkdirSync, unlinkSync } from "node:fs";
import { spawn } from "node:child_process";

/** Path to a small state file recording the running proxy's upstream target. */
const PROXY_STATE = `${CONFIG_DIR}/proxy.state.json`;

export interface ProxyState {
  pid: number;
  port: number;
  upstreamUrl: string;
  upstreamKey: string;
  models?: string;
  stripTools?: boolean;
  maxTokensCap?: number;
  started_at: string;
}

/** Write the proxy state file so the spawned proxy child can read its target. */
export function writeProxyState(profile: Profile): ProxyState {
  const state: ProxyState = {
    pid: 0, // filled by the child after start
    port: PROXY_PORT,
    upstreamUrl: profile.baseUrl,
    upstreamKey: profile.apiKey,
    models: profile.models,
    stripTools: profile.stripTools ?? false,
    maxTokensCap: profile.maxTokens ?? 0,
    started_at: new Date().toISOString(),
  };
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(PROXY_STATE, JSON.stringify(state, null, 2), { mode: 0o600 });
  return state;
}

export function readProxyState(): ProxyState | null {
  if (!existsSync(PROXY_STATE)) return null;
  try {
    return JSON.parse(readFileSync(PROXY_STATE, "utf8")) as ProxyState;
  } catch {
    return null;
  }
}

/** Check if the proxy port is actually listening. */
export async function isProxyAlive(): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${PROXY_PORT}/healthz`, {
      signal: AbortSignal.timeout(1500),
    });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * Start the translation proxy as a detached child process.
 * The proxy reads its upstream target from the proxy state file.
 */
export function startProxy(profile: Profile): void {
  writeProxyState(profile);
  // The proxy is the same compiled binary, invoked with a hidden subcommand.
  const self = process.execPath;
  const child = spawn(self, ["__proxy"], {
    stdio: "ignore",
    detached: true,
    env: { ...process.env, CSSWITCH_PROXY_MODE: "1" },
  });
  child.unref();
}

/** Stop the proxy by killing whatever holds the proxy port. */
export async function stopProxy(): Promise<void> {
  if (!await isProxyAlive()) {
    try { unlinkSync(PROXY_STATE); } catch {}
    return;
  }
  try {
    await fetch(`http://127.0.0.1:${PROXY_PORT}/__shutdown`, {
      method: "POST",
      signal: AbortSignal.timeout(2000),
    });
  } catch {}
  // give it a moment
  await Bun.sleep(300);
  try { unlinkSync(PROXY_STATE); } catch {}
}
