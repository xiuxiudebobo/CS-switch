import {
  type Config,
  type Profile,
  type Protocol,
  CONFIG_DIR,
  CONFIG_FILE,
  DEFAULT_PORT,
} from "./types.ts";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

/** Seed profile: only the Anthropic official endpoint. Users add their own. */
function seedProfiles(): Record<string, Profile> {
  return {
    default: {
      name: "Anthropic 官方",
      protocol: "anthropic",
      apiKey: "",
      baseUrl: "https://api.anthropic.com",
      models:
        "claude-sonnet-4-20250514:Sonnet 4,claude-opus-4-20250918:Opus 4,claude-3-7-sonnet-20250219:Sonnet 3.7",
      port: DEFAULT_PORT,
      notes: "官方端点,需填入 API key (sk-ant-...)",
    },
  };
}

/** Load config from disk, creating a seeded default if absent. */
export function loadConfig(): Config {
  if (!existsSync(CONFIG_FILE)) {
    mkdirSync(CONFIG_DIR, { recursive: true });
    const seed: Config = {
      version: 1,
      active: "default",
      profiles: seedProfiles(),
      lastPort: DEFAULT_PORT,
    };
    saveConfig(seed);
    return seed;
  }
  const raw = readFileSync(CONFIG_FILE, "utf8");
  try {
    const cfg = JSON.parse(raw) as Config;
    if (cfg.version !== 1) throw new Error(`unsupported config version: ${cfg.version}`);
    return cfg;
  } catch (e) {
    throw new Error(`failed to parse ${CONFIG_FILE}: ${(e as Error).message}`);
  }
}

/** Persist config to disk atomically. */
export function saveConfig(cfg: Config): void {
  mkdirSync(CONFIG_DIR, { recursive: true });
  const tmp = `${CONFIG_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, CONFIG_FILE);
}

/** Get the active profile, or null. */
export function getActiveProfile(cfg: Config): { key: string; profile: Profile } | null {
  if (!cfg.active || !cfg.profiles[cfg.active]) return null;
  return { key: cfg.active, profile: cfg.profiles[cfg.active] };
}

/** Add or replace a profile by key. */
export function upsertProfile(cfg: Config, key: string, profile: Profile): Config {
  cfg.profiles[key] = profile;
  saveConfig(cfg);
  return cfg;
}

/** Remove a profile by key. Cannot remove the active one. */
export function removeProfile(cfg: Config, key: string): Config {
  if (cfg.active === key) throw new Error(`cannot remove the active profile '${key}'; switch first`);
  if (!cfg.profiles[key]) throw new Error(`no such profile: '${key}'`);
  delete cfg.profiles[key];
  saveConfig(cfg);
  return cfg;
}

/** Validate a profile's required fields. Throws on invalid. */
export function validateProfile(p: Profile): void {
  if (!p.name?.trim()) throw new Error("name is required");
  if (p.protocol !== "anthropic" && p.protocol !== "openai") {
    throw new Error(`protocol must be 'anthropic' or 'openai' (got '${p.protocol}')`);
  }
  if (!p.apiKey?.trim()) throw new Error("apiKey is required");
  if (!p.baseUrl?.trim()) throw new Error("baseUrl is required");
  // strip trailing slash for consistency
  if (p.baseUrl.endsWith("/")) p.baseUrl = p.baseUrl.slice(0, -1);
}

/** Build a profile from CLI add flags. */
export function buildProfile(opts: {
  name: string;
  protocol: Protocol;
  key: string;
  url: string;
  models?: string;
  port?: number;
  notes?: string;
}): Profile {
  return {
    name: opts.name,
    protocol: opts.protocol,
    apiKey: opts.key,
    baseUrl: opts.url.endsWith("/") ? opts.url.slice(0, -1) : opts.url,
    models: opts.models,
    port: opts.port ?? DEFAULT_PORT,
    notes: opts.notes,
  };
}
