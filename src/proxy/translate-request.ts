// Translate an Anthropic /v1/messages request into an OpenAI /v1/chat/completions request.
// Includes compatibility fixes for third-party models: clamp max_tokens, strip
// unsupported fields (thinking, cache_control), optionally strip tools.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

/** A single OpenAI message. */
interface OaiMessage {
  role: string;
  content?: string | Any[] | null;
  tool_calls?: Any[];
  tool_call_id?: string;
  name?: string;
}

export interface TranslateOptions {
  /** If true, strip tools/tool_choice entirely (model lacks function-calling support). */
  stripTools?: boolean;
  /** Max output tokens cap. If the request's max_tokens exceeds this, clamp it. 0 or undefined = use default 8192. */
  maxTokensCap?: number;
}

export interface TranslatedRequest {
  url: string; // full upstream URL
  body: Any; // OpenAI request body
  headers: Record<string, string>; // headers to send upstream
}

/** Default conservative max_tokens cap for unknown models. */
const DEFAULT_MAX_TOKENS_CAP = 8192;

/** Models known to support large output (>16k), skip the clamp. */
const LARGE_OUTPUT_MODELS = [
  "claude-sonnet", "claude-opus", "claude-haiku", // Claude
  "gpt-5", "gpt-4o", "o1", "o3", // OpenAI
];

/**
 * Translate an Anthropic Messages request into an OpenAI Chat Completions request.
 * `upstreamBase` is the OpenAI base URL (no trailing slash), `apiKey` the bearer token.
 */
export function translateRequest(
  anthropicBody: Any,
  upstreamBase: string,
  apiKey: string,
  options?: TranslateOptions,
): TranslatedRequest {
  const messages: OaiMessage[] = [];

  // --- system (top-level) -> system message at index 0 ---
  // Strip cache_control blocks, keep text only.
  if (anthropicBody.system != null) {
    const sysText = systemToText(anthropicBody.system);
    if (sysText) messages.push({ role: "system", content: sysText });
  }

  // --- messages (strip cache_control from content blocks) ---
  for (const msg of anthropicBody.messages ?? []) {
    translateMessage(msg, messages);
  }

  const model = anthropicBody.model ?? "unknown";

  // --- max_tokens: clamp to avoid 400 on small-output models ---
  const cap = options?.maxTokensCap ?? DEFAULT_MAX_TOKENS_CAP;
  let maxTokens = anthropicBody.max_tokens ?? cap;
  if (cap > 0 && maxTokens > cap && !isLargeOutputModel(model)) {
    maxTokens = cap;
  }

  const body: Any = {
    model,
    messages,
    max_tokens: maxTokens,
    n: 1, // Anthropic has no N-way sampling
  };

  // stream: also ask for usage so we get final token counts
  if (anthropicBody.stream) {
    body.stream = true;
    body.stream_options = { include_usage: true };
  }

  // temperature / top_p pass-through
  // NOTE: cscience forces temperature=1 when thinking is enabled; we pass it through.
  if (anthropicBody.temperature != null) body.temperature = anthropicBody.temperature;
  if (anthropicBody.top_p != null) body.top_p = anthropicBody.top_p;
  // top_k has no OpenAI equivalent -> drop

  // stop_sequences -> stop (cap 4)
  if (Array.isArray(anthropicBody.stop_sequences) && anthropicBody.stop_sequences.length) {
    body.stop = anthropicBody.stop_sequences.slice(0, 4);
  }

  // tools: only forward if model supports function calling (unless stripTools)
  const stripTools = options?.stripTools ?? false;
  if (!stripTools && Array.isArray(anthropicBody.tools) && anthropicBody.tools.length) {
    body.tools = anthropicBody.tools.map((t: Any) => ({
      type: "function",
      function: {
        name: t.name,
        // Strip cache_control from description if present (harmless but clean)
        description: typeof t.description === "string" ? t.description : "",
        // Strip cache_control and $schema from input_schema
        parameters: cleanSchema(t.input_schema) ?? { type: "object", properties: {} },
      },
    }));
  }

  // tool_choice: only forward if tools are present and not stripped
  if (!stripTools && anthropicBody.tool_choice != null && body.tools) {
    body.tool_choice = translateToolChoice(anthropicBody.tool_choice);
  }

  // metadata.user_id -> user
  if (anthropicBody.metadata?.user_id != null) {
    body.user = String(anthropicBody.metadata.user_id);
  }

  // EXPLICITLY DO NOT forward: thinking, top_k, anthropic-beta headers
  // These are Anthropic-only and will cause 400 on strict OpenAI endpoints.

  const url = upstreamBase.endsWith("/")
    ? `${upstreamBase}chat/completions`
    : `${upstreamBase}/chat/completions`;

  return {
    url,
    body,
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
  };
}

/** Check if a model is known to support large output (>16k tokens). */
function isLargeOutputModel(model: string): boolean {
  const m = model.toLowerCase();
  return LARGE_OUTPUT_MODELS.some((p) => m.includes(p));
}

/** Remove cache_control and $schema from a JSON schema object. */
function cleanSchema(schema: Any): Any {
  if (!schema || typeof schema !== "object") return schema;
  const cleaned: Any = { ...schema };
  delete cleaned.cache_control;
  delete cleaned.$schema;
  // Recursively clean properties
  if (cleaned.properties && typeof cleaned.properties === "object") {
    const props: Any = {};
    for (const [k, v] of Object.entries(cleaned.properties)) {
      props[k] = cleanSchema(v);
    }
    cleaned.properties = props;
  }
  return cleaned;
}

/** Flatten Anthropic system (string | block[]) to a single string, stripping cache_control. */
function systemToText(system: Any): string {
  if (typeof system === "string") return system;
  if (Array.isArray(system)) {
    return system
      .filter((b: Any) => b?.type === "text" || typeof b === "string")
      .map((b: Any) => (typeof b === "string" ? b : b.text ?? ""))
      .join("\n");
  }
  return "";
}

/** Translate a tool_choice value. */
function translateToolChoice(tc: Any): Any {
  if (typeof tc === "string") return tc; // "auto" / "none" pass-through
  if (tc?.type === "auto") return "auto";
  if (tc?.type === "any") return "required";
  if (tc?.type === "tool" && tc.name) {
    return { type: "function", function: { name: tc.name } };
  }
  return "auto"; // safe default
}

/**
 * Translate one Anthropic message into one or more OpenAI messages.
 * A user message mixing tool_result blocks and text must be split.
 * Strips cache_control from all content blocks.
 */
function translateMessage(msg: Any, out: OaiMessage[]): void {
  const role = msg.role;
  const content = msg.content;

  // string content is the simple case
  if (typeof content === "string") {
    out.push({ role, content });
    return;
  }

  if (!Array.isArray(content)) {
    out.push({ role, content: String(content ?? "") });
    return;
  }

  if (role === "assistant") {
    translateAssistantMessage(content, out);
    return;
  }

  // user (or other) message: split tool_result blocks from the rest
  const toolResults: Any[] = [];
  const otherParts: Any[] = [];
  for (const block of content) {
    if (block?.type === "tool_result") {
      toolResults.push(block);
    } else {
      otherParts.push(block);
    }
  }

  // emit tool messages first (preserving order), then the remaining user content
  for (const tr of toolResults) {
    out.push({
      role: "tool",
      tool_call_id: tr.tool_use_id,
      content: toolResultToText(tr),
    });
  }

  if (otherParts.length) {
    const parts = otherParts.map(translateContentBlock).filter((p) => p !== null);
    if (parts.length) {
      out.push({
        role,
        content: parts.length === 1 && parts[0].type === "text"
          ? (parts[0] as Any).text
          : parts,
      });
    }
  }
}

/** Translate an assistant message's content blocks. Strips thinking blocks. */
function translateAssistantMessage(blocks: Any[], out: OaiMessage[]): void {
  const textParts: string[] = [];
  const toolCalls: Any[] = [];
  for (const block of blocks) {
    if (block?.type === "text") {
      textParts.push(block.text ?? "");
    } else if (block?.type === "tool_use") {
      toolCalls.push({
        id: block.id,
        type: "function",
        function: {
          name: block.name,
          arguments: JSON.stringify(block.input ?? {}),
        },
      });
    }
    // "thinking" blocks are dropped (no OpenAI equivalent)
  }
  const msg: OaiMessage = {
    role: "assistant",
    content: textParts.length ? textParts.join("") : null,
  };
  if (toolCalls.length) msg.tool_calls = toolCalls;
  out.push(msg);
}

/** Translate a tool_result block to a string for the OpenAI tool message. */
function toolResultToText(tr: Any): string {
  if (typeof tr.content === "string") return tr.content;
  if (Array.isArray(tr.content)) {
    return tr.content
      .filter((b: Any) => b?.type === "text" || typeof b === "string")
      .map((b: Any) => (typeof b === "string" ? b : b.text ?? ""))
      .join("");
  }
  return "";
}

/** Translate a single content block to an OpenAI content part. Strips cache_control. */
function translateContentBlock(block: Any): Any | null {
  if (!block || typeof block !== "object") return null;
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text ?? "" };
    case "image": {
      const src = block.source;
      if (!src) return null;
      if (src.type === "base64") {
        return {
          type: "image_url",
          image_url: { url: `data:${src.media_type};base64,${src.data}` },
        };
      }
      if (src.type === "url") {
        return { type: "image_url", image_url: { url: src.url } };
      }
      return null;
    }
    // tool_use / tool_result should not reach here (handled elsewhere)
    default:
      return null;
  }
}
