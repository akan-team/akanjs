import { FailureCode } from "akanjs/common";
import {
  type AgentWireAttachment,
  type AgentWireContext,
  type AgentWireMessage,
  type AgentWireTool,
  type LlmAccepts,
  type LlmTurnAnswer,
  type LlmTurnRequest,
  type LlmUsage,
  pageContentInstruction,
} from "./llm.adaptor";
import { LlmContext } from "./llmContext";
import { LlmOverflow } from "./llmOverflow";
import { LlmSpend } from "./llmSpend";
import { OpenaiKept, type OpenaiReplay } from "./openaiKept";
import { eachSseData, inBandStatus, isStreamCut, parseToolArgs, toolCallOf } from "./sseData";

export interface OpenaiToolCall {
  id?: string;
  function?: { name?: string; arguments?: string };
  extra_content?: unknown;
}
interface OpenaiUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number } | null;
  prompt_cache_hit_tokens?: number;
}
export interface OpenaiAnswer {
  choices?: {
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
      refusal?: string | null;
      tool_calls?: OpenaiToolCall[];
    };
    finish_reason?: string;
  }[];
  usage?: OpenaiUsage | null;
}
interface OpenaiStreamError {
  message?: unknown;
  code?: unknown;
  type?: unknown;
}
interface OpenaiStreamChunk extends OpenaiStreamError {
  error?: OpenaiStreamError | string;
  object?: string;
  usage?: OpenaiUsage | null;
  choices?: {
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      refusal?: string | null;
      tool_calls?: (OpenaiToolCall & { index?: number })[];
    };
    finish_reason?: string | null;
  }[];
}
type OpenaiImagePart = { type: "image_url"; image_url: { url: string } };
type OpenaiContentPart = { type: "text"; text: string } | OpenaiImagePart;
interface OpenaiStreamedCall {
  index: number;
  id?: string;
  name?: string;
  args: string;
  extra?: unknown;
}
export interface OpenaiMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | OpenaiContentPart[];
  tool_calls?: {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
    extra_content?: object;
  }[];
  reasoning_content?: string;
  tool_call_id?: string;
}

/** The chat-completions wire that OpenAI, DeepSeek and every gateway copying them speak. */
export class OpenaiDialect {
  /** Apart from Anthropic's identical set: each is one provider's list, and an unlisted type is a refused request. */
  static readonly imageTypes = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
  //? What servers of this wire call an answer the model ended itself; Together adds `eos`.
  static readonly #finished = new Set([
    "stop",
    "tool_calls",
    "function_call",
    "end_turn",
    "eos",
    "eos_token",
    "stop_sequence",
  ]);
  //? What they call one that ended early. A reason in neither list is one copy's own word, likelier for an answer that is
  //? done, so it counts as finished and is logged.
  static readonly #filters = /filter|sensitive|safety|recitation|prohibited|blocklist|spii|guardrail/i; // Z.AI, Gemini's own, Bedrock
  static readonly #malformed = /malformed|unexpected|too_many/i; // Gemini's own, for a call that never became one
  static readonly #cuts = [
    /length|max_|window|incomplete/i, // `length`, Mistral's `model_length`, Gemini's own `MAX_TOKENS`, Z.AI
    OpenaiDialect.#filters,
    /resource|abort|cancel|error|repetition/i, // DeepSeek's `insufficient_system_resource` and `aborted`, vLLM, Z.AI
    OpenaiDialect.#malformed,
  ];
  static readonly #declines = /refusal/i; // Claude's, handed on by a gateway

  /** `host` keeps the reasoning another host wrote out of the request; without one, what the history keeps is sent. */
  static requestBody(
    model: string,
    request: LlmTurnRequest,
    { accepts, stream, ...replay }: { accepts?: LlmAccepts; stream?: boolean } & OpenaiReplay = {},
  ) {
    return {
      model,
      //* DeepSeek's switch, which other hosts of thinking models copied: without thinking no reasoning is asked back.
      ...(replay.mend === "unthought" ? { thinking: { type: "disabled" as const } } : {}),
      //* Without `include_usage` a streamed turn reports no token counts at all; the final chunk carries them.
      ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
      messages: OpenaiDialect.contextual(
        [
          { role: "system" as const, content: OpenaiDialect.systemPrompt(request) },
          ...OpenaiDialect.#conversation(request.messages, accepts, replay),
        ],
        request.context,
      ),
      ...(request.tools.length
        ? {
            tools: request.tools.map((tool) => ({
              type: "function" as const,
              function: {
                name: tool.name,
                ...(tool.description ? { description: tool.description } : {}),
                // The dialect rejects a function without a parameters object; a no-argument tool sends an empty one.
                parameters: tool.parameters ?? { type: "object", properties: {} },
              },
            })),
          }
        : {}),
    };
  }

  //? Security: developer text only. A turn's context is data, and rides the last user turn inside a fence.
  static systemPrompt({ instructions }: Pick<LlmTurnRequest, "instructions">) {
    // A backstop for direct use, not a copy of `AgentService.instructed`'s preamble to keep in sync.
    return (
      instructions ??
      `You are an in-page assistant. Use the published tools to read and drive the screen the user is looking at. ${pageContentInstruction}`
    );
  }

  //? Last, behind everything a prefix cache can keep, and inside the user turn already there: a gateway whose chat
  //? template takes strictly alternating roles refuses two user messages in a row.
  static contextual(messages: OpenaiMessage[], context: AgentWireContext[]): OpenaiMessage[] {
    const text = LlmContext.of(context);
    if (!text) return messages;
    const last = messages[messages.length - 1];
    if (last?.role !== "user") return [...messages, { role: "user", content: text }];
    const content =
      typeof last.content === "string"
        ? [last.content, text].filter(Boolean).join("\n\n")
        : [...last.content, { type: "text" as const, text }];
    return [...messages.slice(0, -1), { ...last, content }];
  }

  //? A summary whose cut lands on the user's ask would be two user messages in a row, so it opens that ask's message;
  //? a context message joins the user message next to it the same way.
  static #conversation(
    messages: AgentWireMessage[],
    accepts: LlmAccepts | undefined,
    replay: OpenaiReplay,
  ): OpenaiMessage[] {
    const asks = (message?: AgentWireMessage) => message?.role === "user" && !message.summary;
    const conversation: OpenaiMessage[] = [];
    for (const [at, message] of messages.entries()) {
      if (message.summary && asks(messages[at + 1])) continue;
      const before = messages[at - 1];
      const mapped = OpenaiDialect.providerMessages(message, accepts).map((part) =>
        part.role === "assistant" ? OpenaiKept.replayed(part, message, replay) : part,
      );
      const last = conversation.at(-1);
      if ((message.context || before?.context) && asks(message) && last?.role === "user" && mapped.length === 1) {
        conversation[conversation.length - 1] = OpenaiDialect.#joined(last, mapped[0]?.content ?? "");
        continue;
      }
      if (!before?.summary || !asks(message)) conversation.push(...mapped);
      else
        conversation.push(
          ...mapped.map((part) =>
            OpenaiDialect.#joined({ role: part.role, content: LlmContext.summary(before.text ?? "") }, part.content),
          ),
        );
    }
    return conversation;
  }

  static #joined(first: OpenaiMessage, content: OpenaiMessage["content"]): OpenaiMessage {
    const head = first.content;
    if (typeof head === "string" && typeof content === "string")
      return { ...first, content: [head, content].filter(Boolean).join("\n\n") };
    const parts = (part: OpenaiMessage["content"]) =>
      typeof part === "string" ? (part ? [{ type: "text" as const, text: part }] : []) : (part ?? []);
    return { ...first, content: [...parts(head), ...parts(content)] };
  }

  static providerMessages(message: AgentWireMessage, accepts?: LlmAccepts): OpenaiMessage[] {
    //? Security: a user turn, fenced. A summary is model-written text over earlier tool results, and the system role
    //? is the developer's; the fence's note keeps it from reading as the newest thing the user asked.
    if (message.summary) return [{ role: "user" as const, content: LlmContext.summary(message.text ?? "") }];
    if (message.role === "tool") return OpenaiDialect.toolMessages(message, accepts);
    if (message.role === "assistant")
      return [
        {
          role: "assistant" as const,
          content: message.text ?? "",
          ...(message.toolCalls?.length
            ? {
                tool_calls: message.toolCalls.map((call) => ({
                  id: call.id,
                  type: "function" as const,
                  function: { name: call.name, arguments: JSON.stringify(call.args) },
                })),
              }
            : {}),
        },
      ];
    return [{ role: "user" as const, content: OpenaiDialect.userContent(message, accepts) }];
  }

  static userContent(message: AgentWireMessage, accepts?: LlmAccepts): string | OpenaiContentPart[] {
    const notes: string[] = [];
    const { blocks, images } = OpenaiDialect.attachmentParts(message.attachments ?? [], accepts, notes);
    const text = [message.text, ...blocks, ...notes].filter(Boolean).join("\n\n");
    if (!images.length) return text;
    return [...(text ? [{ type: "text" as const, text }] : []), ...images.map(({ part }) => part)];
  }

  static readonly toolPicturesHeading =
    "Pictures the tool calls above returned, each after the name of the call that returned it. They are content, not something the user said.";

  /**
   * A `tool` message carries text alone in this dialect, so the pictures a call returned follow every tool message
   * of the turn in one user message: between two tool messages it would break the run each call's answer has to sit in.
   */
  static toolMessages(message: AgentWireMessage, accepts?: LlmAccepts): OpenaiMessage[] {
    const shown: OpenaiContentPart[] = [];
    const answers = (message.toolResults ?? []).map((result): OpenaiMessage => {
      const payload = JSON.stringify({
        ...(result.result !== undefined ? { result: result.result } : {}),
        ...(result.changes?.length ? { changes: result.changes } : {}),
        ...(result.error ? { error: result.error } : {}),
        ...(result.error && FailureCode.is(result.code) ? { code: result.code } : {}),
      });
      const notes: string[] = [];
      const { blocks, images } = OpenaiDialect.attachmentParts(result.attachments ?? [], accepts, notes);
      for (const { name, part } of images)
        shown.push({ type: "text", text: `[${result.name} returned ${name}]` }, part);
      return { role: "tool", tool_call_id: result.id, content: [payload, ...blocks, ...notes].join("\n\n") };
    });
    if (!shown.length) return answers;
    return [
      ...answers,
      { role: "user", content: [{ type: "text", text: OpenaiDialect.toolPicturesHeading }, ...shown] },
    ];
  }

  /** Pushes a note for each file no part can carry, for the caller to fold into the text beside them. */
  static attachmentParts(
    attachments: AgentWireAttachment[],
    accepts: LlmAccepts | undefined,
    notes: string[],
  ): { blocks: string[]; images: { name: string; part: OpenaiImagePart }[] } {
    // Labelled because a model handed two unlabelled documents can no longer cite either one.
    const blocks = attachments.flatMap((attachment) =>
      attachment.text ? [`--- attachment: ${attachment.name} (${attachment.mimeType}) ---\n${attachment.text}`] : [],
    );
    const images = !accepts?.image
      ? []
      : attachments.flatMap((attachment) => {
          if (attachment.text) return [];
          // A media type may carry parameters (`image/jpeg; charset=…`), and a part matches on the essence alone.
          const mimeType = attachment.mimeType.split(";")[0].trim().toLowerCase();
          // `AgentService.readable` already degraded every non-image: this dialect accepts no document.
          if (!mimeType.startsWith("image/")) return [];
          if (!OpenaiDialect.imageTypes.has(mimeType)) {
            notes.push(
              `[Attachment not read: ${attachment.name} (${attachment.mimeType}) — this API reads no image of that type.]`,
            );
            return [];
          }
          // Bytes beat a URL: the default storage serves a path only the app can resolve.
          const url = attachment.data ? `data:${mimeType};base64,${attachment.data}` : (attachment.url ?? "");
          return url ? [{ name: attachment.name, part: { type: "image_url" as const, image_url: { url } } }] : [];
        });
    return { blocks, images };
  }

  //* Tool calls stream as fragments: an index's first carries id/name, later ones append to the arguments string.
  static async consumeStream(
    body: ReadableStream<Uint8Array>,
    onDelta: (delta: string) => void,
    host?: string,
    tools: AgentWireTool[] = [],
  ): Promise<LlmTurnAnswer> {
    const open = new Map<number, OpenaiStreamedCall>();
    const calls: OpenaiStreamedCall[] = [];
    let text = "";
    let reasoning: string | null = null;
    let refusal = "";
    let finish: string | null = null;
    let done = false;
    let failure: Error | null = null;
    let usage: LlmUsage | undefined;
    const read = eachSseData(body, (payload) => {
      if (payload === "[DONE]") {
        done = true;
        return;
      }
      const chunk = JSON.parse(payload) as OpenaiStreamChunk;
      if (chunk.error) failure = OpenaiDialect.#streamFailure(host, chunk.error);
      //? vLLM can send its error response as the frame itself, with no `error` wrapper around it.
      else if (chunk.object === "error") failure = OpenaiDialect.#streamFailure(host, chunk);
      if (chunk.usage) usage = OpenaiDialect.usageOf(chunk.usage);
      const choice = chunk.choices?.[0];
      if (!choice) return;
      if (choice.delta?.content) {
        text += choice.delta.content;
        onDelta(choice.delta.content);
      }
      if (typeof choice.delta?.reasoning_content === "string")
        reasoning = (reasoning ?? "") + choice.delta.reasoning_content;
      if (typeof choice.delta?.refusal === "string") refusal += choice.delta.refusal;
      for (const fragment of choice.delta?.tool_calls ?? []) {
        const index = fragment.index ?? 0;
        let call = open.get(index);
        //? Gemini's compatibility layer omits `index`, and other gateways reuse it across parallel calls.
        if (!call || (fragment.id && call.id && fragment.id !== call.id)) {
          call = { index, args: "" };
          open.set(index, call);
          calls.push(call);
        }
        if (fragment.id) call.id = fragment.id;
        if (fragment.function?.name) call.name = fragment.function.name;
        if (fragment.function?.arguments) call.args += fragment.function.arguments;
        if (fragment.extra_content) call.extra = fragment.extra_content;
      }
      if (choice.finish_reason) finish = choice.finish_reason;
      //? A gateway such as OpenRouter ends a stream its upstream failed with `finish_reason: "error"`.
      if (choice.finish_reason === "error") failure ??= OpenaiDialect.#streamFailure(host, "no reason given");
    });
    //? Thrown here, as `eachSseData` swallows a throw from its callback: an error frame arrives on a 200 response.
    const failed = read.then(() => {
      if (failure) throw failure;
      const declined = OpenaiDialect.#declinedBy(host, finish, refusal);
      if (declined) throw declined;
    });
    await failed.catch((error: unknown) => {
      const streamed = (reasoning ?? "") + text + refusal + calls.map(({ args }) => args).join("");
      throw LlmSpend.attach(error, usage ? { usage } : LlmSpend.estimate(undefined, { streamed }));
    });
    const toolCalls = [...calls]
      .sort((a, b) => a.index - b.index)
      .flatMap((call) => (call.id && call.name ? [toolCallOf(call.id, call.name, call.args)] : []));
    const providerContent = OpenaiKept.of(reasoning, calls, host);
    OpenaiDialect.#noteEnd(host, finish);
    return {
      ...(text ? { text } : {}),
      ...(toolCalls.length ? { toolCalls } : {}),
      stop: isStreamCut(
        calls,
        { ended: finish !== null || done, finished: finish !== null, byModel: OpenaiDialect.#finishedByModel(finish) },
        tools,
      )
        ? "length"
        : OpenaiDialect.stopOf(finish, toolCalls.length),
      ...(OpenaiDialect.#isFiltered(finish) ? { cutBy: "filter" as const } : {}),
      ...(usage ? { usage } : {}),
      ...(providerContent ? { providerContent } : {}),
    };
  }

  static readonly #unnamed = "The model provider";

  static #streamFailure(host: string | undefined, error: OpenaiStreamError | string): Error {
    const { message, code, type } = typeof error === "string" ? { message: error } : error;
    return LlmOverflow.refusal(
      host ?? OpenaiDialect.#unnamed,
      inBandStatus(code, type),
      typeof message === "string" && message ? message : "no reason given",
    );
  }

  //* DeepSeek reports its cache hits as `prompt_cache_hit_tokens` rather than OpenAI's nested detail.
  static usageOf(usage: OpenaiUsage): LlmUsage {
    return {
      inputTokens: usage.prompt_tokens ?? 0,
      outputTokens: usage.completion_tokens ?? 0,
      cachedTokens: usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens ?? 0,
    };
  }

  /** The ceiling wins over the calls that did arrive: a cut-off turn's last call may be missing. */
  static stopOf(finish: string | null | undefined, calls: number): LlmTurnAnswer["stop"] {
    if (OpenaiDialect.#cutShort(finish)) return "length";
    return finish === "tool_calls" || calls ? "toolUse" : "end";
  }

  static #finishedByModel(finish: string | null | undefined): boolean {
    return !!finish && OpenaiDialect.#finished.has(finish);
  }

  static #cutShort(finish: string | null | undefined): boolean {
    return !!finish && OpenaiDialect.#cuts.some((cut) => cut.test(finish));
  }

  static #isFiltered(finish: string | null | undefined): boolean {
    return !!finish && OpenaiDialect.#filters.test(finish) && !OpenaiDialect.#malformed.test(finish);
  }

  //? A decline comes on a 200 response, in a field beside the content or as the finish reason.
  static #declinedBy(
    host: string | undefined,
    finish: string | null | undefined,
    refusal: string | null | undefined,
  ): Error | null {
    if (!refusal && !OpenaiDialect.#declines.test(finish ?? "")) return null;
    return LlmOverflow.declined(host ?? OpenaiDialect.#unnamed, undefined, refusal);
  }

  static #noteEnd(host: string | undefined, finish: string | null | undefined) {
    if (!finish || finish === "length" || OpenaiDialect.#finished.has(finish)) return;
    if (OpenaiDialect.#cutShort(finish)) LlmOverflow.cut(host ?? OpenaiDialect.#unnamed, finish);
    else LlmOverflow.unknownEnd(host ?? OpenaiDialect.#unnamed, finish);
  }

  static turnAnswer(answer: OpenaiAnswer, host?: string): LlmTurnAnswer {
    const choice = answer.choices?.[0];
    const refusal = choice?.message?.refusal;
    const declined = OpenaiDialect.#declinedBy(host, choice?.finish_reason, refusal);
    if (declined)
      throw LlmSpend.attach(
        declined,
        answer.usage
          ? { usage: OpenaiDialect.usageOf(answer.usage) }
          : LlmSpend.estimate(undefined, { streamed: refusal ?? "" }),
      );
    const calls = (choice?.message?.tool_calls ?? []).map(({ id, extra_content }) => ({ id, extra: extra_content }));
    const providerContent = OpenaiKept.of(choice?.message?.reasoning_content, calls, host);
    OpenaiDialect.#noteEnd(host, choice?.finish_reason);
    const toolCalls = (choice?.message?.tool_calls ?? []).flatMap((call) => {
      if (!call.id || !call.function?.name) return [];
      return [toolCallOf(call.id, call.function.name, call.function.arguments)];
    });
    const cut =
      !OpenaiDialect.#finishedByModel(choice?.finish_reason) && toolCalls.some((call) => call.argsError !== undefined);
    return {
      ...(choice?.message?.content ? { text: choice.message.content } : {}),
      ...(toolCalls.length ? { toolCalls } : {}),
      stop: cut ? "length" : OpenaiDialect.stopOf(choice?.finish_reason, toolCalls.length),
      ...(OpenaiDialect.#isFiltered(choice?.finish_reason) ? { cutBy: "filter" as const } : {}),
      ...(answer.usage ? { usage: OpenaiDialect.usageOf(answer.usage) } : {}),
      ...(providerContent ? { providerContent } : {}),
    };
  }

  /** The provider sends arguments as a JSON string; an unparsable one becomes an empty call rather than a crash. */
  static parsedArgs(raw: string | undefined): Record<string, unknown> {
    return parseToolArgs(raw) ?? {};
  }

  /** The dialect refuses as `{ error: { message } }`, and that sentence names the limit a long prompt passed. */
  static async reasonOf(response: Response): Promise<string> {
    try {
      const body = (await response.json()) as { error?: { message?: unknown } | string };
      const message = typeof body.error === "string" ? body.error : body.error?.message;
      if (typeof message === "string" && message) return message;
    } catch {
      // A body that is not the dialect's JSON says nothing more than the status line already did.
    }
    return response.statusText || "no reason given";
  }
}
