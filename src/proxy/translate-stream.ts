// Translate an OpenAI streaming SSE response into an Anthropic streaming SSE response.
// This is a state machine that consumes OpenAI `chat.completion.chunk` events
// and emits the Anthropic event sequence:
//   message_start -> (content_block_start/delta/stop)* -> message_delta -> message_stop

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

interface StreamState {
  messageStarted: boolean;
  textBlockOpen: boolean;
  currentBlockIndex: number;
  nextBlockIndex: number;
  /** OpenAI tool_call index -> Anthropic block metadata. */
  toolBlocks: Map<number, { anthropicIndex: number; started: boolean }>;
  pendingFinishReason: string | null;
  inputTokens: number;
  outputTokens: number;
  requestModel: string;
  messageId: string;
  finalized: boolean;
}

function newState(requestModel: string): StreamState {
  return {
    messageStarted: false,
    textBlockOpen: false,
    currentBlockIndex: -1,
    nextBlockIndex: 0,
    toolBlocks: new Map(),
    pendingFinishReason: null,
    inputTokens: 0,
    outputTokens: 0,
    requestModel,
    messageId: `msg_${crypto.randomUUID()}`,
    finalized: false,
  };
}

/** Format one Anthropic SSE event. */
function sse(event: string, data: Any): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Emit message_start. */
function emitMessageStart(s: StreamState): string {
  s.messageStarted = true;
  return sse("message_start", {
    type: "message_start",
    message: {
      id: s.messageId,
      type: "message",
      role: "assistant",
      model: s.requestModel,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    },
  });
}

/** Open a text content block. */
function openTextBlock(s: StreamState): string {
  s.currentBlockIndex = s.nextBlockIndex++;
  s.textBlockOpen = true;
  return sse("content_block_start", {
    type: "content_block_start",
    index: s.currentBlockIndex,
    content_block: { type: "text", text: "" },
  });
}

/** Close the currently open text block (if any). */
function closeTextBlock(s: StreamState): string {
  if (!s.textBlockOpen) return "";
  const out = sse("content_block_stop", {
    type: "content_block_stop",
    index: s.currentBlockIndex,
  });
  s.textBlockOpen = false;
  return out;
}

/** Close a tool block by index. */
function closeBlock(_s: StreamState, index: number): string {
  return sse("content_block_stop", {
    type: "content_block_stop",
    index,
  });
}

/** Map OpenAI finish_reason -> Anthropic stop_reason. */
function mapStopReasonSafe(fr: string | null): string {
  switch (fr) {
    case "stop": return "end_turn";
    case "length": return "max_tokens";
    case "tool_calls":
    case "function_call": return "tool_use";
    case "content_filter": return "end_turn";
    default: return "end_turn";
  }
}

/** Finalize: close all open blocks, emit message_delta + message_stop. */
function finalize(s: StreamState): string {
  if (s.finalized) return "";
  s.finalized = true;
  let out = "";
  if (s.textBlockOpen) out += closeTextBlock(s);
  for (const [, entry] of s.toolBlocks) {
    out += closeBlock(s, entry.anthropicIndex);
  }
  out += sse("message_delta", {
    type: "message_delta",
    delta: {
      stop_reason: mapStopReasonSafe(s.pendingFinishReason),
      stop_sequence: null,
    },
    usage: { output_tokens: s.outputTokens },
  });
  out += sse("message_stop", { type: "message_stop" });
  return out;
}

/**
 * Process one OpenAI chunk JSON. Returns Anthropic SSE events to emit.
 * Returns null when the stream is logically finished (after message_stop).
 */
export function processChunk(s: StreamState, chunk: Any): string | null {
  let out = "";

  // Ensure message_start is sent first
  if (!s.messageStarted) out += emitMessageStart(s);

  // Some gateways send a final chunk with usage but empty choices
  const choices = chunk?.choices;
  const choice = Array.isArray(choices) && choices.length ? choices[0] : null;
  const usage = chunk?.usage;

  // Track usage whenever present (often only in the final chunk)
  if (usage) {
    if (typeof usage.prompt_tokens === "number") s.inputTokens = usage.prompt_tokens;
    if (typeof usage.completion_tokens === "number") s.outputTokens = usage.completion_tokens;
  }

  if (choice) {
    const delta = choice.delta ?? {};

    // --- text content ---
    if (typeof delta.content === "string" && delta.content.length) {
      if (!s.textBlockOpen) out += openTextBlock(s);
      out += sse("content_block_delta", {
        type: "content_block_delta",
        index: s.currentBlockIndex,
        delta: { type: "text_delta", text: delta.content },
      });
    }

    // --- reasoning_content -> treat as text (reasoning models put output here) ---
    // Without this, reasoning models (deepseek-r1, etc.) produce empty responses.
    if (typeof delta.reasoning_content === "string" && delta.reasoning_content.length) {
      if (!s.textBlockOpen) out += openTextBlock(s);
      out += sse("content_block_delta", {
        type: "content_block_delta",
        index: s.currentBlockIndex,
        delta: { type: "text_delta", text: delta.reasoning_content },
      });
    }

    // --- refusal (content_filter) -> treat as text ---
    if (typeof delta.refusal === "string" && delta.refusal.length) {
      if (!s.textBlockOpen) out += openTextBlock(s);
      out += sse("content_block_delta", {
        type: "content_block_delta",
        index: s.currentBlockIndex,
        delta: { type: "text_delta", text: delta.refusal },
      });
    }

    // --- tool calls ---
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const oaiIndex: number = tc.index ?? 0;
        let entry = s.toolBlocks.get(oaiIndex);
        if (!entry) {
          // new tool call: close text block first
          if (s.textBlockOpen) out += closeTextBlock(s);
          const anthropicIndex = s.nextBlockIndex++;
          entry = { anthropicIndex, started: false };
          s.toolBlocks.set(oaiIndex, entry);
        }
        if (!entry.started) {
          entry.started = true;
          out += sse("content_block_start", {
            type: "content_block_start",
            index: entry.anthropicIndex,
            content_block: {
              type: "tool_use",
              id: tc.id ?? `call_${crypto.randomUUID()}`,
              name: tc.function?.name ?? "unknown",
              input: {},
            },
          });
        }
        // arguments fragment -> input_json_delta
        const frag = tc.function?.arguments;
        if (typeof frag === "string" && frag.length) {
          out += sse("content_block_delta", {
            type: "content_block_delta",
            index: entry.anthropicIndex,
            delta: { type: "input_json_delta", partial_json: frag },
          });
        }
      }
    }

    // --- finish reason ---
    if (choice.finish_reason) {
      s.pendingFinishReason = choice.finish_reason;
    }
  }

  // If we have a finish_reason AND usage has arrived (or stream is ending), finalize.
  // OpenAI with include_usage sends: [..., {choices:[{finish_reason}],usage:undefined},
  //   {choices:[], usage:{...}}, "[DONE]"]
  // But some gateways send usage in the same chunk as finish_reason.
  if (s.pendingFinishReason !== null && (!choice || usage)) {
    out += finalize(s);
    return out;
  }

  return out;
}

/**
 * Consume an OpenAI SSE stream (ReadableStream of bytes) and produce an
 * Anthropic SSE stream. Returns a ReadableStream.
 *
 * `requestModel` is echoed back in message_start.
 */
export function translateStream(
  upstream: ReadableStream<Uint8Array>,
  requestModel: string,
): ReadableStream<Uint8Array> {
  const s = newState(requestModel);
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  // Buffer for partial SSE lines from upstream
  let buffer = "";

  return new ReadableStream({
    async start(controller) {
      const reader = upstream.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          // Split on double-newline SSE boundaries
          let idx: number;
          while ((idx = buffer.indexOf("\n\n")) !== -1) {
            const rawEvent = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            const line = rawEvent.trim();
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (payload === "[DONE]") {
              // finalize if not already
              if (!s.finalized) {
                if (!s.messageStarted) controller.enqueue(encoder.encode(emitMessageStart(s)));
                const f = finalize(s);
                if (f) controller.enqueue(encoder.encode(f));
              }
              controller.close();
              return;
            }
            try {
              const chunk = JSON.parse(payload);
              const out = processChunk(s, chunk);
              if (out) controller.enqueue(encoder.encode(out));
            } catch {
              // skip malformed
            }
          }
        }
        // stream ended without [DONE]
        if (!s.finalized) {
          if (!s.messageStarted) controller.enqueue(encoder.encode(emitMessageStart(s)));
          const f = finalize(s);
          if (f) controller.enqueue(encoder.encode(f));
        }
        controller.close();
      } catch (e) {
        controller.error(e);
      } finally {
        try { reader.releaseLock(); } catch {}
      }
    },
  });
}
