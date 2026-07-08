// Translate an OpenAI /v1/chat/completions response into an Anthropic /v1/messages response.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export interface AnthropicResponse {
  id: string;
  type: "message";
  role: "assistant";
  model: string;
  content: Any[];
  stop_reason: string | null;
  stop_sequence: string | null;
  usage: { input_tokens: number; output_tokens: number };
}

/** Map OpenAI finish_reason -> Anthropic stop_reason. */
export function mapStopReason(finishReason: string | null | undefined): string {
  switch (finishReason) {
    case "stop": return "end_turn";
    case "length": return "max_tokens";
    case "tool_calls":
    case "function_call": return "tool_use";
    case "content_filter": return "end_turn"; // lossy; Anthropic has no peer
    default: return "end_turn";
  }
}

/** Generate an Anthropic-style message id. */
function makeMsgId(upstreamId?: string): string {
  const base = upstreamId ?? crypto.randomUUID();
  return `msg_${base}`.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
}

/**
 * Translate an OpenAI non-streaming chat completion into an Anthropic message.
 * `requestModel` is the model name the client originally requested (echoed back).
 */
export function translateResponse(
  oai: Any,
  requestModel: string,
): AnthropicResponse {
  const choice = oai?.choices?.[0];
  const message = choice?.message ?? {};
  const blocks: Any[] = [];

  // text content
  if (typeof message.content === "string" && message.content.length) {
    blocks.push({ type: "text", text: message.content });
  } else if (Array.isArray(message.content)) {
    for (const part of message.content) {
      if (part?.type === "text" && part.text) blocks.push({ type: "text", text: part.text });
    }
  }

  // reasoning_content -> surface as text (reasoning models like deepseek-r1)
  if (typeof message.reasoning_content === "string" && message.reasoning_content.length) {
    blocks.push({ type: "text", text: message.reasoning_content });
  }

  // refusal -> surface as text
  if (typeof message.refusal === "string" && message.refusal.length) {
    blocks.push({ type: "text", text: message.refusal });
  }

  // tool calls
  if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
    for (const tc of message.tool_calls) {
      let input: Any = {};
      try {
        input = JSON.parse(tc.function?.arguments ?? "{}");
      } catch {
        input = { _raw: tc.function?.arguments ?? "" };
      }
      blocks.push({
        type: "tool_use",
        id: tc.id ?? `call_${crypto.randomUUID()}`,
        name: tc.function?.name ?? "unknown",
        input,
      });
    }
  }

  // Only add an empty text block if there are NO blocks at all.
  // If we have tool_calls only, don't add empty text (cscience may misinterpret).
  if (blocks.length === 0) blocks.push({ type: "text", text: "" });

  const usage = oai?.usage ?? {};
  return {
    id: makeMsgId(oai?.id),
    type: "message",
    role: "assistant",
    model: requestModel,
    content: blocks,
    stop_reason: mapStopReason(choice?.finish_reason),
    stop_sequence: null,
    usage: {
      input_tokens: usage.prompt_tokens ?? 0,
      output_tokens: usage.completion_tokens ?? 0,
    },
  };
}
