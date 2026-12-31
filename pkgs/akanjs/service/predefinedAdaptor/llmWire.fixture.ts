import { createHash } from "node:crypto";

/** What the model behind a fake wire answers with, in the order it is asked. */
export interface WireStep {
  think?: string;
  /** Text the model writes ahead of its calls; blank text included, as models do. */
  text?: string;
  calls?: { id: string; name: string; args: string }[];
  stop?: string;
  /** What the model says in the field a chat-completions answer keeps for declining. */
  refusal?: string;
  /** Answers with this status in place of a turn. */
  refuse?: { status: number; message: string; headers?: Record<string, string> };
  /** Milliseconds of silence before each frame. */
  everyMs?: number;
  /** Fails after the text, in the stream itself, as a provider that runs out of capacity halfway does. */
  fails?: boolean;
}

export interface WireSeen {
  body: Record<string, unknown>;
  headers: Record<string, string>;
  status: number;
  /** Why the provider would refuse the request, by its own documentation; `null` for one it answers. */
  refused: string | null;
  usage: { read: number; written: number; fresh: number };
}

interface Frame {
  data: unknown;
}

interface Wire {
  path: string;
  /** Written from the provider's documentation, whose address and date stand beside each rule. */
  refusalOf(body: Record<string, unknown>, headers: Record<string, string>): string | null;
  framesOf(step: WireStep, body: Record<string, unknown>, usage: WireSeen["usage"]): Frame[];
  /** The answer to a request that asked for no stream, its text alone. */
  wholeOf(text: string): object;
  usageOf?(body: Record<string, unknown>): WireSeen["usage"];
}

const nothing = { read: 0, written: 0, fresh: 0 };

const rowsOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value : []);

interface ChatCall {
  id: string;
  function: { name: string; arguments: string };
  extra_content?: { google?: { thought_signature?: string } };
}

const callsOf = (message: Record<string, unknown>) => rowsOf(message.tool_calls) as unknown as ChatCall[];

//? https://developers.openai.com/api/docs/guides/function-calling (2026-12-25): every call is answered by a tool message
//? of its id before the next message of another role.
const unansweredCall = (messages: Record<string, unknown>[]): string | null => {
  let owed: string[] = [];
  for (const message of [...messages, { role: "end" }]) {
    if (message.role === "tool") {
      if (!owed.includes(String(message.tool_call_id))) return "a tool message must follow a message with its call";
      owed = owed.filter((id) => id !== message.tool_call_id);
      continue;
    }
    if (owed.length)
      return "an assistant message with 'tool_calls' must be followed by tool messages for each tool_call_id";
    owed = callsOf(message).map((call) => call.id);
  }
  return null;
};

const chatWhole = (text: string) => ({ choices: [{ message: { content: text }, finish_reason: "stop" }] });

const chatFrames = (step: WireStep, first: object, signed: (at: number) => object): Frame[] => {
  const delta = (value: object, finish_reason: string | null = null) => ({
    data: { choices: [{ index: 0, delta: value, finish_reason }] },
  });
  return [
    delta({ role: "assistant", content: null, ...first }),
    ...[...(step.text ?? "")].map((letter) => delta({ content: letter })),
    ...[...(step.refusal ?? "")].map((letter) => delta({ content: null, refusal: letter })),
    ...(step.calls ?? []).map(({ id, name, args }, index) =>
      delta({ tool_calls: [{ index, id, type: "function", function: { name, arguments: args }, ...signed(index) }] }),
    ),
    delta({}, step.stop ?? (step.calls?.length ? "tool_calls" : "stop")),
    { data: { choices: [], usage: { prompt_tokens: 100, completion_tokens: 10 } } },
  ];
};

const saidIn = (message: Record<string, unknown>) =>
  JSON.stringify([message.content || "", callsOf(message).map((call) => call.id)]);

const deepseek = (): Wire => {
  const thought = new Map<string, string>();
  return {
    path: "/chat/completions",
    wholeOf: chatWhole,
    refusalOf: (body) => {
      const messages = rowsOf(body.messages);
      const loose = unansweredCall(messages);
      if (loose) return loose;
      //? https://api-docs.deepseek.com/guides/thinking_mode (2026-12-25): thinking is on by default; for a request with
      //? `tools` the `reasoning_content` of every earlier turn must be passed back, else a 400.
      const thinks = (body.thinking as { type?: string } | undefined)?.type !== "disabled";
      if (!thinks || !rowsOf(body.tools).length) return null;
      const lacking = messages.some(({ reasoning_content: reasoning, ...message }) => {
        if (message.role !== "assistant") return false;
        return typeof reasoning !== "string" || reasoning !== (thought.get(saidIn(message)) ?? reasoning);
      });
      return lacking ? "The `reasoning_content` in the thinking mode must be passed back to the API." : null;
    },
    framesOf: (step, body) => {
      const thinks = (body.thinking as { type?: string } | undefined)?.type !== "disabled";
      const calls = (step.calls ?? []).map(({ id }) => id);
      if (thinks) thought.set(JSON.stringify([step.text ?? "", calls]), step.think ?? "");
      return chatFrames(step, thinks ? { reasoning_content: step.think ?? "" } : {}, () => ({}));
    },
  };
};

const gemini = (): Wire => {
  const signatures = new Map<string, string>();
  return {
    path: "/chat/completions",
    wholeOf: chatWhole,
    refusalOf: (body) => {
      const messages = rowsOf(body.messages);
      const loose = unansweredCall(messages);
      if (loose) return loose;
      //? https://docs.cloud.google.com/vertex-ai/generative-ai/docs/thought-signatures and
      //? https://aistudio.google.com/docs/thought-signatures (2026-12-25): the first call of each step of the current
      //? turn, which opens at the last user message, needs its signature or the documented stand-in.
      const turn = messages.slice(messages.findLastIndex((message) => message.role === "user") + 1);
      for (const message of turn) {
        const [first] = callsOf(message);
        if (!first) continue;
        const signature = first.extra_content?.google?.thought_signature;
        if (!signature) return `Function call is missing a thought_signature in functionCall parts: ${first.id}`;
        if (signature !== signatures.get(first.id) && signature !== "skip_thought_signature_validator")
          return "Thought signature is not valid.";
      }
      return null;
    },
    framesOf: (step) => {
      for (const { id } of step.calls ?? []) signatures.set(id, `signed-${id}`);
      return chatFrames(step, {}, (at) =>
        at ? {} : { extra_content: { google: { thought_signature: `signed-${step.calls?.[0]?.id}` } } },
      );
    },
  };
};

type Block = Record<string, unknown> & { type: string };
const blocksOf = (turn: Record<string, unknown> | undefined) => rowsOf(turn?.content) as Block[];

const unmarked = (value: unknown): string =>
  JSON.stringify(value, (key, held: unknown) => (key === "cache_control" ? undefined : held)) ?? "";
const hashOf = (value: unknown) => createHash("sha256").update(unmarked(value)).digest("hex");

const anthropic = (): Wire => {
  const cached = new Set<string>();
  const prefixOf = (body: Record<string, unknown>, turns: unknown[]) =>
    hashOf([body.system, rowsOf(body.tools).filter((tool) => !tool.defer_loading), turns]);
  const orderedBlocks = (body: Record<string, unknown>): Record<string, unknown>[] => [
    ...rowsOf(body.tools).filter((tool) => !tool.defer_loading),
    { system: body.system },
    ...rowsOf(body.messages).flatMap((turn) => blocksOf(turn).map((block) => ({ role: turn.role, ...block }))),
  ];
  return {
    path: "/messages",
    wholeOf: (text) => ({ content: [{ type: "text", text }], stop_reason: "end_turn" }),
    refusalOf: (body, headers) => {
      const turns = rowsOf(body.messages);
      const drops = headers["anthropic-beta"]?.includes("thinking-binding-controls-2026-08-01");
      //? https://platform.claude.com/docs/en/api/errors (2026-12-25), "Prefill not supported".
      if (turns.at(-1)?.role === "assistant")
        return "This model does not support assistant message prefill. The conversation must end with a user message.";
      let marks = rowsOf(body.tools).filter((tool) => tool.cache_control).length;
      for (const [at, turn] of turns.entries()) {
        const blocks = blocksOf(turn);
        const calls = blocksOf(turns[at - 1]).flatMap((block) => (block.type === "tool_use" ? [block.id] : []));
        const answers = blocks.flatMap((block) => (block.type === "tool_result" ? [block.tool_use_id] : []));
        if (answers.some((id) => !calls.includes(id))) return `messages.${at}: unexpected \`tool_use_id\``;
        if (turn.role === "user" && calls.some((id) => !answers.includes(id)))
          return `messages.${at}: \`tool_use\` ids were found without \`tool_result\` blocks immediately after`;
        for (const [own, block] of blocks.entries()) {
          //? Not in the reference; the sentence is the one its users report, https://github.com/anthropics/claude-code/issues.
          if (block.type === "text" && !String(block.text).trim())
            return "messages: text content blocks must contain non-whitespace text";
          if (block.cache_control) marks += 1;
          //? https://platform.claude.com/docs/en/build-with-claude/prompt-caching (2026-12-25), "What cannot be cached".
          if (block.cache_control && block.type === "thinking") return "thinking: cache_control is not permitted";
          //? https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks (2026-12-25): the
          //? system prompt, the tools and every message before a thinking block are what they were when it was written.
          if (block.type === "thinking" && !drops && block.signature !== prefixOf(body, turns.slice(0, at)))
            return `messages.${at}.content.${own}: Invalid \`signature\` in \`thinking\` block. The block is bound to a different conversation.`;
        }
      }
      return marks > 4 ? "A maximum of 4 blocks with cache_control may be provided." : null;
    },
    //? The same page on caching: written at a marked block alone, and found from one at most 20 blocks back.
    usageOf: (body) => {
      const blocks = orderedBlocks(body);
      const size = (from: number, to: number) =>
        blocks.slice(from, to).reduce((sum, block) => sum + unmarked(block).length, 0);
      const marked = blocks.flatMap((block, at) => (block.cache_control ? [at + 1] : []));
      let read = 0;
      for (const end of marked)
        for (let to = end; to > Math.max(read, end - 20); to -= 1)
          if (cached.has(hashOf(blocks.slice(0, to)))) read = to;
      const kept = Math.max(read, marked.at(-1) ?? 0);
      for (const end of marked) cached.add(hashOf(blocks.slice(0, end)));
      return { read: size(0, read), written: size(read, kept), fresh: size(kept, blocks.length) };
    },
    framesOf: (step, body, usage) => {
      const turns = rowsOf(body.messages);
      const last = blocksOf(turns.findLast((turn) => turn.role === "user"));
      //? https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons (2026-12-25), "Empty responses":
      //? text right behind the tool results ends the model's turn with nothing said.
      const taught = last.at(-2)?.type === "tool_result" && String(last.at(-1)?.text).startsWith("<turn-context");
      const said: WireStep = taught ? {} : step;
      const signature = prefixOf(body, turns);
      const blocks = [
        ...(said.think === undefined
          ? []
          : [
              {
                open: { type: "thinking", thinking: "", signature: "" },
                deltas: [
                  { type: "thinking_delta", thinking: said.think },
                  { type: "signature_delta", signature },
                ],
              },
            ]),
        ...(said.text
          ? [
              {
                open: { type: "text", text: "" },
                deltas: [...said.text].map((letter) => ({ type: "text_delta", text: letter })),
              },
            ]
          : []),
        ...(said.calls ?? []).map(({ id, name, args }) => ({
          open: { type: "tool_use", id, name, input: {} },
          deltas: [{ type: "input_json_delta", partial_json: args }],
        })),
      ];
      const counts = {
        input_tokens: usage.fresh,
        cache_read_input_tokens: usage.read,
        cache_creation_input_tokens: usage.written,
      };
      return [
        { data: { type: "message_start", message: { usage: { ...counts, output_tokens: 1 } } } },
        ...blocks.flatMap(({ open, deltas }, index) => [
          { data: { type: "content_block_start", index, content_block: open } },
          ...deltas.map((delta) => ({ data: { type: "content_block_delta", index, delta } })),
          { data: { type: "content_block_stop", index } },
        ]),
        {
          data: {
            type: "message_delta",
            delta: { stop_reason: taught ? "end_turn" : (step.stop ?? (step.calls?.length ? "tool_use" : "end_turn")) },
            usage: { output_tokens: 10 },
          },
        },
        { data: { type: "message_stop" } },
      ];
    },
  };
};

const wires = { deepseek, gemini, anthropic };
export type WireName = keyof typeof wires;

/** A provider in this process that refuses what the real one documents as refused, and otherwise plays `steps`. */
export const fakeProvider = (name: WireName, steps: WireStep[]) => {
  const wire = wires[name]();
  const seen: WireSeen[] = [];
  const left = [...steps];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (request) => {
      const body = (await request.json()) as Record<string, unknown>;
      const headers = Object.fromEntries(request.headers);
      const answer = (status: number, refused: string | null, usage = nothing) =>
        void seen.push({ body, headers, status, refused, usage });
      const error = (status: number, message: string, more?: Record<string, string>) =>
        Response.json({ error: { type: "invalid_request_error", message } }, { status, headers: more });
      const refusal = new URL(request.url).pathname.endsWith(wire.path)
        ? wire.refusalOf(body, headers)
        : "no such path";
      if (refusal) {
        answer(400, refusal);
        return error(400, refusal);
      }
      const step = left.shift();
      if (!step || step.refuse) {
        const { status, message, headers: more } = step?.refuse ?? { status: 400, message: "the script ran out" };
        answer(status, step ? null : message);
        return error(status, message, more);
      }
      const usage = wire.usageOf?.(body) ?? nothing;
      answer(200, null, usage);
      if (!body.stream) return Response.json(wire.wholeOf(step.text ?? ""));
      const whole = wire.framesOf(step, body, usage);
      const failure = { data: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } };
      const frames = step.fails ? [...whole.slice(0, -2), failure] : whole;
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start: async (controller) => {
          for (const { data } of frames) {
            if (step.everyMs) await Bun.sleep(step.everyMs);
            if (request.signal.aborted) return;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
          }
          controller.close();
        },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    },
  });
  return {
    host: `http://127.0.0.1:${server.port}/v1`,
    seen,
    refusals: () => seen.flatMap(({ refused }) => (refused ? [refused] : [])),
    [Symbol.asyncDispose]: async () => await server.stop(true),
  };
};
