// Detect available models from an upstream endpoint, with smart filtering
// and recommendation flags for cscience compatibility.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

import type { Protocol } from "./types.ts";

export interface DetectedModel {
  id: string;
  name: string;
  /** Estimated context window in tokens (0 = unknown). */
  contextWindow: number;
  /** Whether this model is recommended for cscience (supports function calling, large enough context). */
  recommended: boolean;
  /** Reason for recommendation status. */
  reason?: string;
}

export interface DetectResult {
  ok: boolean;
  models: DetectedModel[];
  error?: string;
  protocol: Protocol;
  url: string;
}

/** Keywords indicating function-calling support (recommended). */
const FC_POSITIVE = [
  "functioncall", "function-call", "fc-",
  "pro", "seed", "kimi", "gpt", "claude", "deepseek-v4",
  "glm-4", "glm-5", "qwen3", "doubao-seed", "doubao-pro",
  "opus", "sonnet", "haiku", "o1", "o3", "o4",
];

/** Keywords indicating models NOT suitable for cscience agent loop. */
const FC_NEGATIVE = [
  "lite", "mini", "flash",  // often stripped-down, may lack tool support
  "mistral-7b", "r1",        // r1 = reasoning-only, no function calling
  "wan", "ui-tars",          // specialized (video/UI), not chat
  "character", "browsing",   // specialized variants
  "embedding", "vision-only",
  "4k", "8k",               // very small context (unless also "pro")
];

/** Models known to support large output tokens (>16k), used for max_tokens clamp decisions. */
export const LARGE_OUTPUT = ["claude", "gpt-5", "gpt-4o", "o1", "o3", "opus", "sonnet"];

/**
 * Fetch the model list from an upstream endpoint.
 * - openai: GET {base}/models with Authorization: Bearer
 * - anthropic: GET {base}/v1/models with x-api-key + Authorization (dual auth for ARK)
 */
export async function detectModels(
  baseUrl: string,
  apiKey: string,
  protocol: Protocol,
): Promise<DetectResult> {
  const url = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;

  try {
    let reqUrl: string;
    let headers: Record<string, string>;

    if (protocol === "openai") {
      reqUrl = `${url}/models`;
      headers = { "Authorization": `Bearer ${apiKey}` };
    } else {
      // anthropic: send both auth headers so it works across providers (ARK needs Bearer).
      reqUrl = `${url}/v1/models`;
      headers = {
        "x-api-key": apiKey,
        "Authorization": `Bearer ${apiKey}`,
        "anthropic-version": "2023-06-01",
      };
    }

    const res = await fetch(reqUrl, {
      headers,
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        models: [],
        error: `HTTP ${res.status}: ${text.slice(0, 200)}`,
        protocol,
        url: reqUrl,
      };
    }

    const data: Any = await res.json();
    const rawModels: Any[] = data?.data ?? data?.models ?? [];
    if (!Array.isArray(rawModels) || rawModels.length === 0) {
      return {
        ok: false,
        models: [],
        error: "endpoint returned no models",
        protocol,
        url: reqUrl,
      };
    }

    const models: DetectedModel[] = rawModels
      .map((m: Any) => {
        const id = m.id ?? m.name ?? m.model ?? "";
        const name = m.name ?? m.display_name ?? m.id ?? "";
        const ctx = estimateContextWindow(id, m);
        const { recommended, reason } = assessModel(id, name);
        return { id, name, contextWindow: ctx, recommended, reason };
      })
      .filter((m: DetectedModel) => m.id)
      // skip obviously non-chat models
      .filter((m: DetectedModel) => !isNonChatModel(m.id, m.name));

    return { ok: true, models, protocol, url: reqUrl };
  } catch (e) {
    return {
      ok: false,
      models: [],
      error: (e as Error).message,
      protocol,
      url,
    };
  }
}

/** Assess whether a model is recommended for cscience's agent loop. */
function assessModel(id: string, name: string): { recommended: boolean; reason?: string } {
  const s = `${id} ${name}`.toLowerCase();

  // Check negatives first (more specific)
  for (const neg of FC_NEGATIVE) {
    if (s.includes(neg)) {
      // "pro" models can have "4k" in name but still be good -- check if also positive
      const hasPositive = FC_POSITIVE.some((p) => s.includes(p));
      if (!hasPositive) {
        return { recommended: false, reason: "可能不支持工具调用或上下文过小" };
      }
    }
  }

  // Check positives
  for (const pos of FC_POSITIVE) {
    if (s.includes(pos)) {
      return { recommended: true, reason: "支持工具调用,适合 cscience" };
    }
  }

  // Unknown: not recommended by default, user can manually select
  return { recommended: false, reason: "未确认是否支持工具调用" };
}

/** Estimate context window from model ID/name (e.g. "128k" -> 128000). */
function estimateContextWindow(id: string, meta: Any): number {
  // Check explicit fields first
  if (typeof meta.context_length === "number") return meta.context_length;
  if (typeof meta.max_input_tokens === "number") return meta.max_input_tokens;
  if (meta.context_window && typeof meta.context_window === "number") return meta.context_window;

  // Parse from name: look for patterns like "128k", "32k", "200k"
  const s = `${id} ${meta.name ?? ""}`.toLowerCase();
  const match = s.match(/(\d+)k/);
  if (match) {
    return parseInt(match[1], 10) * 1000;
  }

  // Known defaults
  if (s.includes("claude")) return 200000;
  if (s.includes("gpt-5") || s.includes("gpt-4o")) return 128000;
  if (s.includes("o1") || s.includes("o3")) return 200000;
  if (s.includes("deepseek")) return 64000;

  return 0; // unknown
}

/** Heuristic: filter out obviously non-chat models (embedding, image, video, audio, tts). */
function isNonChatModel(id: string, name: string): boolean {
  const s = `${id} ${name}`.toLowerCase();
  return [
    "embed", "image", "video", "audio", "tts", "speech",
    "whisper", "moderation", "dall-e", "stable-diffusion",
    "seedream", "seedance", "seed3d", "hitem3d", "hyper3d",
  ].some((kw) => s.includes(kw));
}
