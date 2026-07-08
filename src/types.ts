// Shared types for csswitch

/** Wire protocol spoken by the upstream endpoint. */
export type Protocol = "anthropic" | "openai";

/** A saved endpoint configuration. */
export interface Profile {
  /** Human-readable label. */
  name: string;
  /** Upstream wire protocol. anthropic = direct passthrough; openai = route through the local translation proxy. */
  protocol: Protocol;
  /** API key / bearer token sent to the upstream. */
  apiKey: string;
  /** Upstream base URL (no trailing slash). For anthropic: used directly. For openai: the real upstream the proxy forwards to. */
  baseUrl: string;
  /** OPERON_MODELS value: comma-separated `id:DisplayName` pairs, or a JSON array string. */
  models?: string;
  /** cscience daemon port (default 8233). */
  port?: number;
  /** Extra notes shown in the UI. */
  notes?: string;
  /** Max output tokens cap for the proxy. When set, overrides the default clamp (8192). 0 = no clamp. */
  maxTokens?: number;
  /** Strip tools/tool_choice from requests (for models without function-calling support). */
  stripTools?: boolean;
  /** Sort order for UI display. Lower = higher in the list. Auto-assigned on first load. */
  order?: number;
}

export interface Config {
  version: 1;
  /** Key of the currently active profile, or null if none. */
  active: string | null;
  profiles: Record<string, Profile>;
  /** Last-known cscience daemon port (for status display). */
  lastPort?: number;
}

export const DEFAULT_PORT = 8233;
/** Local translation proxy listen port. */
export const PROXY_PORT = 5273;
/** Web dashboard listen port. */
export const UI_PORT = 5274;
/** Local proxy origin cscience points at when using an openai profile. */
export const PROXY_BASE_URL = `http://127.0.0.1:${PROXY_PORT}`;

export const CONFIG_DIR = `${process.env.HOME}/.csswitch-cs`;
export const CONFIG_FILE = `${CONFIG_DIR}/profiles.json`;
export const CSCIENCE_CONFIG_DIR = `${process.env.HOME}/.claude-science`;
export const CSCIENCE_BYOK_ENV = `${CSCIENCE_CONFIG_DIR}/byok.env`;
