import { StreamWatch } from "./StreamWatch";
import type { AgentRunner, RunnerEvent, ToolCallRequest, TurnLimits, TurnOverflow, TurnUsage } from "./types";
import { codeOfAnswer, codeOfStatus, isFailureCode } from "./wire/failureCode";

export interface HttpRunnerOptions {
  url: string;
  headers?: () => Record<string, string>;
  /** Swap the transport — tests, a framework's own HTTP client, a custom fetch with credentials. */
  fetcher?: typeof fetch;
}

interface TurnAnswer {
  text?: string;
  toolCalls?: ToolCallRequest[];
  stop?: "end" | "toolUse" | "length";
  cutBy?: "filter";
  usage?: TurnUsage;
  limits?: TurnLimits;
  kept?: string;
}

const eventTypes = new Set(["text", "toolCall", "done", "error"]);

// The standard lets a line end in CRLF or a lone CR as well.
const frameEnd = /\r\n\r\n|\n\n|\r\r/;

const parseFrame = (frame: string): RunnerEvent | null => {
  const data = frame
    .split(/\r\n?|\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");
  if (!data) return null;
  const event = JSON.parse(data) as RunnerEvent;
  if (!eventTypes.has((event as { type?: string }).type ?? "")) return null;
  if (event.type !== "error" || event.code === undefined || isFailureCode(event.code)) return event;
  const { code: _unbounded, ...bounded } = event;
  return bounded;
};

const lineLost = (message: string): RunnerEvent => ({ type: "error", message, code: "connectionLost" });

//? A browser tells of a line that went by a `TypeError`; any other error is the transport's own and says what it is.
const isLineLost = (error: unknown): error is TypeError => error instanceof TypeError;

/**
 * A manual reader loop rather than for-await: ReadableStream async iteration is still missing from browsers the
 * chat runs in. Breaking out early cancels the stream so the connection is released.
 */
async function* streamedEvents(body: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<RunnerEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const watch = new StreamWatch();
  let buffer = "";
  let ended = false;
  try {
    while (true) {
      const read = await watch.bounded(reader.read());
      if (read === StreamWatch.silent) {
        ended = true;
        yield lineLost("The turn stream went silent.");
        return;
      }
      const { done, value } = read;
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      watch.heard(chunk, buffer);
      buffer += chunk;
      for (let end = frameEnd.exec(buffer); end; end = frameEnd.exec(buffer)) {
        const frame = buffer.slice(0, end.index);
        buffer = buffer.slice(end.index + end[0].length);
        const event = parseFrame(frame);
        if (!event) continue;
        yield event;
        if (event.type === "done" || event.type === "error") {
          ended = true;
          return;
        }
      }
    }
  } catch (error) {
    ended = true;
    if (signal.aborted) return;
    const message = error instanceof Error ? error.message : String(error);
    yield isLineLost(error) ? lineLost(message) : { type: "error", message };
    return;
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  if (!ended) yield lineLost("The turn stream ended without a done event.");
}

/** Only a flat record of scalars is forwarded: what a coded message interpolates, never a nested payload. */
const interpolations = (value: unknown): Record<string, string | number> | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string | number] => typeof entry[1] === "string" || typeof entry[1] === "number",
  );
  return entries.length ? Object.fromEntries(entries) : undefined;
};

const overflowOf = (value: unknown): TurnOverflow | undefined => {
  if (!value) return undefined;
  if (typeof value !== "object") return {};
  const { limit, requested } = value as { limit?: unknown; requested?: unknown };
  return {
    ...(typeof limit === "number" ? { limit } : {}),
    ...(typeof requested === "number" ? { requested } : {}),
  };
};

/**
 * The server's own message travels verbatim — it was written for whoever is reading the chat, and a prefix in
 * front of it both reads as two sentences and hides a coded message from the host that would have resolved it.
 * The status stands in only when the body says nothing.
 */
const turnError = async (response: Response): Promise<RunnerEvent> => {
  const byStatus = codeOfStatus(response.status);
  const fallback = { type: "error", message: `Agent turn failed: ${response.status}`, code: byStatus } as const;
  try {
    const body = (await response.json()) as { message?: unknown; error?: unknown; data?: unknown; overflow?: unknown };
    const message = typeof body.message === "string" ? body.message : typeof body.error === "string" ? body.error : "";
    if (!message) return { ...fallback, code: codeOfAnswer(response.status, body) };
    const data = interpolations(body.data);
    const overflow = overflowOf(body.overflow);
    return {
      type: "error",
      message,
      code: codeOfAnswer(response.status, body),
      ...(data ? { data } : {}),
      ...(overflow ? { overflow } : {}),
    };
  } catch {
    return fallback;
  }
};

/**
 * The default runner: one stateless POST per assistant turn, negotiated via `accept`. A server that streams
 * answers `text/event-stream` — one `RunnerEvent` JSON per SSE `data:` line, ending with `done` — and one that
 * does not answers the single JSON `TurnAnswer`; both ride the same endpoint and the same request JSON.
 *
 * The wire is documented in WIRE.md so any backend can serve it.
 */
export const httpRunner = ({ url, headers, fetcher }: HttpRunnerOptions): AgentRunner => ({
  async *run(request) {
    const init: RequestInit = {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "text/event-stream, application/json",
        ...(headers?.() ?? {}),
      },
      body: JSON.stringify({
        messages: request.messages,
        tools: request.tools,
        context: request.context,
        ...(request.instructions ? { instructions: request.instructions } : {}),
      }),
      signal: request.signal,
    };
    let response: Response;
    try {
      response = await (fetcher ?? fetch)(url, init);
    } catch (error) {
      if (request.signal.aborted || !isLineLost(error)) throw error;
      yield lineLost(error.message);
      return;
    }
    if (!response.ok) {
      yield await turnError(response);
      return;
    }
    if (response.headers.get("content-type")?.includes("text/event-stream") && response.body) {
      yield* streamedEvents(response.body, request.signal);
      return;
    }
    const turn = (await response.json()) as TurnAnswer;
    if (turn.text) yield { type: "text", delta: turn.text };
    for (const { id, name, args, argsError } of turn.toolCalls ?? [])
      yield { type: "toolCall", id, name, args, ...(argsError ? { argsError } : {}) };
    yield {
      type: "done",
      stop: turn.stop ?? (turn.toolCalls?.length ? "toolUse" : "end"),
      ...(turn.cutBy ? { cutBy: turn.cutBy } : {}),
      ...(turn.usage ? { usage: turn.usage } : {}),
      ...(turn.limits ? { limits: turn.limits } : {}),
      ...(turn.kept ? { kept: turn.kept } : {}),
    };
  },
});
