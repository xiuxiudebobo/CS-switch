import { type Profile, CSCIENCE_BYOK_ENV, PROXY_BASE_URL, DEFAULT_PORT } from "./types.ts";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";

/** Locate the cscience binary. Checks ~/.bun/bin/cscience then PATH. */
export function findCscience(): string {
  const home = process.env.HOME ?? "";
  const local = `${home}/.bun/bin/cscience`;
  if (existsSync(local)) return local;
  // Fall back to `cscience` on PATH
  return "cscience";
}

/** Run a cscience subcommand and return its stdout (trimmed). */
function cscienceRun(args: string[], timeoutMs = 15000): string {
  const bin = findCscience();
  try {
    const out = execFileSync(bin, args, {
      timeout: timeoutMs,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });
    return out.trim();
  } catch (e) {
    // cscience status always exits 0; other commands may fail
    const err = e as NodeJS.ErrnoException;
    throw new Error(`cscience ${args.join(" ")} failed: ${err.message}`);
  }
}

export interface DaemonStatus {
  running: boolean;
  pid?: number;
  port?: number;
  version?: string;
  started_at?: string;
}

/** Query cscience daemon status. Always returns (exits 0 per cscience docs). */
export function getStatus(): DaemonStatus {
  try {
    const out = cscienceRun(["status"]);
    const j = JSON.parse(out);
    return {
      running: !!j.running,
      pid: j.pid,
      port: j.port,
      version: j.version,
      started_at: j.started_at,
    };
  } catch {
    return { running: false };
  }
}

/** Cached status result to avoid spawning cscience on every poll. TTL = 3 seconds. */
let statusCache: { data: DaemonStatus; ts: number } | null = null;
const STATUS_CACHE_TTL = 3000;

/** Returns cached status if fresh (< 3s old), otherwise queries fresh. */
export function getStatusCached(): DaemonStatus {
  const now = Date.now();
  if (statusCache && now - statusCache.ts < STATUS_CACHE_TTL) {
    return statusCache.data;
  }
  const data = getStatus();
  statusCache = { data, ts: now };
  return data;
}

/** Stop the daemon. Idempotent and safe to call when nothing is running. */
export function stopDaemon(): void {
  try {
    cscienceRun(["stop"], 10000);
  } catch {
    // best-effort
  }
}

/**
 * Force-kill any process holding the given port (for zombie daemon recovery).
 * Uses lsof to find the PID, then kills it.
 */
export function forceKillPort(port: number): boolean {
  try {
    const out = execFileSync("lsof", ["-ti", `:${port}`, "-sTCP:LISTEN"], {
      timeout: 3000, encoding: "utf8",
    }).trim();
    if (!out) return false;
    for (const pidStr of out.split("\n")) {
      const pid = parseInt(pidStr.trim(), 10);
      if (pid > 0) {
        try { process.kill(pid, "SIGKILL"); } catch {}
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Check if a port is actively listening (regardless of cscience status command). */
export function isPortListening(port: number): boolean {
  try {
    const out = execFileSync("lsof", ["-ti", `:${port}`, "-sTCP:LISTEN"], {
      timeout: 2000, encoding: "utf8",
    });
    return out.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * Start the daemon in the background.
 * We use `nohup ... &` via a shell spawn instead of `--detached`, because the
 * `--detached` flag has a "Script not found serve" issue in some cscience builds.
 */
export function startDaemon(port: number): void {
  const bin = findCscience();
  const child = spawn(
    "nohup",
    [bin, "serve", "--port", String(port), "--no-browser"],
    {
      stdio: "ignore",
      detached: true,
      // nohup writes to a log file; redirect to /dev/null since cscience has its own logs
      env: { ...process.env },
    },
  );
  child.unref();
}

/** Wait for daemon to report running, polling up to ~30s (cscience warms 24 MCP connectors).
 *  If the port is stuck (zombie process), force-kill and retry once. */
export async function waitForDaemon(port: number, timeoutMs = 30000): Promise<DaemonStatus> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const s = getStatus();
    if (s.running) return s;
    await Bun.sleep(500);
  }
  // Timeout: check if port is listening but status says not running (zombie)
  if (isPortListening(port)) {
    // Force kill the zombie and let the caller restart
    forceKillPort(port);
    await Bun.sleep(1000);
  }
  throw new Error(`daemon did not come up on port ${port} within ${timeoutMs}ms`);
}

/** Generate the byok.env file content for a profile. */
export function renderByokEnv(profile: Profile, useProxy: boolean): string {
  const baseUrl = useProxy ? PROXY_BASE_URL : profile.baseUrl;
  const lines = [
    "# Claude Science BYOK Configuration",
    "# Managed by csswitch. Edit via: csswitch edit",
    `# Active profile: ${profile.name} (${profile.protocol})`,
    "",
    "# --- Required ---",
    `ANTHROPIC_API_KEY=${profile.apiKey}`,
    "",
    "# --- Optional ---",
    `ANTHROPIC_BASE_URL=${baseUrl}`,
  ];
  if (profile.models) lines.push(`OPERON_MODELS=${profile.models}`);
  lines.push(`PORT=${profile.port ?? DEFAULT_PORT}`);
  lines.push("NO_AUTO_UPDATE=1");
  lines.push("");
  return lines.join("\n");
}

/** Write the byok.env file for a profile. */
export function writeByokEnv(profile: Profile, useProxy: boolean): void {
  const dir = CSCIENCE_BYOK_ENV.replace(/\/byok\.env$/, "");
  mkdirSync(dir, { recursive: true });
  writeFileSync(CSCIENCE_BYOK_ENV, renderByokEnv(profile, useProxy), { mode: 0o600 });
}

/** Read the current byok.env and parse key values (for import-cscience). */
export function readByokEnv(): Record<string, string> {
  if (!existsSync(CSCIENCE_BYOK_ENV)) return {};
  const env: Record<string, string> = {};
  for (const line of readFileSync(CSCIENCE_BYOK_ENV, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq < 1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (v) env[k] = v;
  }
  return env;
}
