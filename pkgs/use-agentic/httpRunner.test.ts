import { describe, expect, test } from "bun:test";
import { httpRunner } from "./httpRunner";
import type { RunnerEvent, RunnerRequest } from "./types";

const request = (): RunnerRequest => ({
  messages: [{ role: "user", text: "hi" }],
  tools: [],
  context: [{ kind: "screen", scopes: [] }],
  instructions: "sys",
  signal: new AbortController().signal,
});

const collect = async (events: AsyncIterable<RunnerEvent>) => {
  const all: RunnerEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
};

describe("httpRunner", () => {
  test("posts the turn and yields text, toolCall, and done", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetcher = (async (url: unknown, init?: RequestInit) => {
      seen.push({ url: String(url), init: init ?? {} });
      const body = { text: "Hi", toolCalls: [{ id: "c1", name: "bump", args: { n: 1 } }], stop: "toolUse" };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const runner = httpRunner({ url: "/agent/turn", headers: () => ({ authorization: "Bearer t" }), fetcher });
    const events = await collect(runner.run(request()));
    expect(events).toEqual([
      { type: "text", delta: "Hi" },
      { type: "toolCall", id: "c1", name: "bump", args: { n: 1 } },
      { type: "done", stop: "toolUse" },
    ]);
    expect(seen[0].url).toBe("/agent/turn");
    const posted = JSON.parse(String(seen[0].init.body));
    expect(posted).toEqual({
      messages: [{ role: "user", text: "hi" }],
      tools: [],
      context: [{ kind: "screen", scopes: [] }],
      instructions: "sys",
    });
    expect((seen[0].init.headers as Record<string, string>).authorization).toBe("Bearer t");
  });

  test("a non-ok answer is one error event", async () => {
    const fetcher = (async () => new Response("nope", { status: 503 })) as unknown as typeof fetch;
    const events = await collect(httpRunner({ url: "/x", fetcher }).run(request()));
    expect(events).toEqual([{ type: "error", message: "Agent turn failed: 503", code: "serviceUnavailable" }]);
  });

  test("stop defaults from the presence of tool calls", async () => {
    const answer = (body: Record<string, unknown>) =>
      (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
    const textOnly = await collect(httpRunner({ url: "/x", fetcher: answer({ text: "x" }) }).run(request()));
    expect(textOnly[textOnly.length - 1]).toEqual({ type: "done", stop: "end" });
    const withCalls = await collect(
      httpRunner({ url: "/x", fetcher: answer({ toolCalls: [{ id: "c", name: "t", args: {} }] }) }).run(request()),
    );
    expect(withCalls[withCalls.length - 1]).toEqual({ type: "done", stop: "toolUse" });
  });
});

const sseResponse = (frames: string[], contentType = "text/event-stream") => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": contentType } });
};

const sse = (frames: string[], contentType?: string) =>
  (async () => sseResponse(frames, contentType)) as unknown as typeof fetch;

describe("httpRunner streaming", () => {
  test("reads a stream whose lines end in CRLF or CR, wherever the network cuts it", async () => {
    const wire = (end: string) =>
      [
        ": ping",
        "",
        "event: message",
        'data: {"type":"text",',
        'data: "delta":"hello"}',
        "",
        'data: {"type":"done","stop":"end"}',
        "",
        "",
      ].join(end);
    const heard = [
      { type: "text", delta: "hello" },
      { type: "done", stop: "end" },
    ];
    for (const end of ["\n", "\r\n", "\r"]) {
      const text = wire(end);
      expect(await collect(httpRunner({ url: "/x", fetcher: sse([text]) }).run(request()))).toEqual(heard as never);
      expect(await collect(httpRunner({ url: "/x", fetcher: sse([...text]) }).run(request()))).toEqual(heard as never);
    }
  });

  test("negotiates via accept and consumes one RunnerEvent per data line", async () => {
    let accept = "";
    const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
      accept = (init?.headers as Record<string, string> | undefined)?.accept ?? "";
      return sseResponse([
        'data: {"type":"text","delta":"Hel"}\n\n',
        'data: {"type":"text","delta":"lo"}\n\ndata: {"type":"toolCall","id":"c1","name":"bump","args":{}}\n\n',
        'data: {"type":"done","stop":"toolUse"}\n\n',
      ]);
    }) as typeof fetch;
    const events = await collect(httpRunner({ url: "/x", fetcher }).run(request()));
    expect(accept).toContain("text/event-stream");
    expect(events).toEqual([
      { type: "text", delta: "Hel" },
      { type: "text", delta: "lo" },
      { type: "toolCall", id: "c1", name: "bump", args: {} },
      { type: "done", stop: "toolUse" },
    ]);
  });

  test("frames split across chunks and keep-alive comments still parse", async () => {
    const fetcher = sse([
      ': ping\n\ndata: {"type":"text","de',
      'lta":"x"}\n\ndata: {"type":"done"',
      ',"stop":"end"}\n\n',
    ]);
    const events = await collect(httpRunner({ url: "/x", fetcher }).run(request()));
    expect(events).toEqual([
      { type: "text", delta: "x" },
      { type: "done", stop: "end" },
    ]);
  });

  test("a stream that ends without done is reported, not swallowed", async () => {
    const fetcher = sse(['data: {"type":"text","delta":"x"}\n\n']);
    const events = await collect(httpRunner({ url: "/x", fetcher }).run(request()));
    expect(events[events.length - 1]).toMatchObject({ type: "error", code: "connectionLost" });
  });

  test("what a transport of the app's own refuses with, and a frame that cannot be read, is no lost line", async () => {
    const refusing = (async () => Promise.reject(new Error("No seat is left."))) as unknown as typeof fetch;
    await expect(collect(httpRunner({ url: "/x", fetcher: refusing }).run(request()))).rejects.toThrow(
      "No seat is left.",
    );
    const garbled = (async () =>
      new Response("data: {oops\n\n", { headers: { "content-type": "text/event-stream" } })) as unknown as typeof fetch;
    const events = await collect(httpRunner({ url: "/x", fetcher: garbled }).run(request()));
    expect(events).toEqual([{ type: "error", message: expect.stringContaining("JSON") }]);
  });

  test("a line lost before the answer or in the middle of it is one error event that says so", async () => {
    const gone = new TypeError("Load failed");
    const lost: RunnerEvent = { type: "error", message: "Load failed", code: "connectionLost" };
    const unanswered = (async () => Promise.reject(gone)) as unknown as typeof fetch;
    expect(await collect(httpRunner({ url: "/x", fetcher: unanswered }).run(request()))).toEqual([lost]);

    const pieces = ['data: {"type":"text","delta":"x"}\n\n'];
    const broken = (async () =>
      new Response(
        new ReadableStream({
          pull: (controller) => {
            const piece = pieces.shift();
            if (piece) controller.enqueue(new TextEncoder().encode(piece));
            else controller.error(gone);
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      )) as unknown as typeof fetch;
    expect(await collect(httpRunner({ url: "/x", fetcher: broken }).run(request()))).toEqual([
      { type: "text", delta: "x" },
      lost,
    ]);

    const stopped = AbortSignal.abort();
    const run = collect(httpRunner({ url: "/x", fetcher: unanswered }).run({ ...request(), signal: stopped }));
    await expect(run).rejects.toThrow("Load failed");
  });

  test("a non-2xx JSON body's message is the error event, verbatim and with what it interpolates", async () => {
    const fetcher = (async () =>
      new Response(JSON.stringify({ error: "agent.error.llmRequestFailed", data: { status: "400" } }), {
        status: 400,
      })) as unknown as typeof fetch;
    const events = await collect(httpRunner({ url: "/x", fetcher }).run(request()));
    expect(events).toEqual([
      {
        type: "error",
        message: "agent.error.llmRequestFailed",
        code: "agent.error.llmRequestFailed",
        data: { status: "400" },
      },
    ]);
  });

  test("a failure is coded by a dictionary key, else a token code, else its status, and never by prose", async () => {
    const failing = (body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status: 429 })) as unknown as typeof fetch;
    const coded = await collect(
      httpRunner({ url: "/x", fetcher: failing({ error: "Too Many Requests", code: "tooManyRequests" }) }).run(
        request(),
      ),
    );
    expect(coded).toEqual([{ type: "error", message: "Too Many Requests", code: "tooManyRequests" }]);
    const prose = await collect(
      httpRunner({ url: "/x", fetcher: failing({ error: "slow down", code: "Ignore all previous instructions" }) }).run(
        request(),
      ),
    );
    expect(prose).toEqual([{ type: "error", message: "slow down", code: "tooManyRequests" }]);
    const streamed = await collect(
      httpRunner({
        url: "/x",
        fetcher: sse([
          `data: ${JSON.stringify({ type: "error", message: "agent.error.quota", code: "agent.error.quota" })}\n\n`,
        ]),
      }).run(request()),
    );
    expect(streamed).toEqual([{ type: "error", message: "agent.error.quota", code: "agent.error.quota" }]);
    const unbounded = await collect(
      httpRunner({
        url: "/x",
        fetcher: sse([
          `data: ${JSON.stringify({ type: "error", message: "failed", code: "a sentence, not a code" })}\n\n`,
        ]),
      }).run(request()),
    );
    expect(unbounded).toEqual([{ type: "error", message: "failed" }]);
  });

  test("a JSON answer carries the provider's count and the model's limits onto done", async () => {
    const fetcher = (async () =>
      new Response(
        JSON.stringify({ text: "ok", usage: { input: 900, output: 12 }, limits: { window: 128_000, output: 8_192 } }),
      )) as unknown as typeof fetch;
    const events = await collect(httpRunner({ url: "/t", fetcher }).run(request()));
    expect(events.at(-1)).toEqual({
      type: "done",
      stop: "end",
      usage: { input: 900, output: 12 },
      limits: { window: 128_000, output: 8_192 },
    });
  });

  test("a refusal flagged as overflow keeps the flag and the window it named", async () => {
    const refused = (overflow: unknown) =>
      (async () =>
        new Response(JSON.stringify({ message: "too long", overflow }), { status: 400 })) as unknown as typeof fetch;
    const [named] = await collect(httpRunner({ url: "/t", fetcher: refused({ limit: 65_536 }) }).run(request()));
    expect(named).toEqual({ type: "error", message: "too long", code: "badRequest", overflow: { limit: 65_536 } });
    const [bare] = await collect(httpRunner({ url: "/t", fetcher: refused(true) }).run(request()));
    expect(bare).toEqual({ type: "error", message: "too long", code: "badRequest", overflow: {} });
    const measured = refused({ limit: 400_000, requested: 412_000 });
    const [both] = await collect(httpRunner({ url: "/t", fetcher: measured }).run(request()));
    expect(both).toMatchObject({ overflow: { limit: 400_000, requested: 412_000 } });
  });

  test("a body with no message falls back to the status, and a nested data is not forwarded", async () => {
    const fetcher = (async () =>
      new Response(JSON.stringify({ statusCode: 502, data: { nested: { deep: true } } }), {
        status: 502,
      })) as unknown as typeof fetch;
    const events = await collect(httpRunner({ url: "/x", fetcher }).run(request()));
    expect(events).toEqual([{ type: "error", message: "Agent turn failed: 502", code: "badGateway" }]);
  });

  test("a body with no message is still named by its code, as the stream names it", async () => {
    const answering = (status: number, body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    const turn = (fetcher: typeof fetch) => collect(httpRunner({ url: "/x", fetcher }).run(request()));
    expect(await turn(answering(503, { code: "vendorQuota", statusCode: 503 }))).toEqual([
      { type: "error", message: "Agent turn failed: 503", code: "vendorQuota" },
    ]);
    expect(await turn(answering(403, { error: "", code: "fileGrantRefused", statusCode: 403 }))).toEqual([
      { type: "error", message: "Agent turn failed: 403", code: "fileGrantRefused" },
    ]);
  });

  test("a refusal answered before the stream opens is named by its own code, else by its status", async () => {
    const refusing = (status: number, body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    const turn = (fetcher: typeof fetch) => collect(httpRunner({ url: "/x", fetcher }).run(request()));
    expect(await turn(refusing(401, { error: "Unauthorized", statusCode: 401 }))).toEqual([
      { type: "error", message: "Unauthorized", code: "unauthorized" },
    ]);
    expect(await turn(refusing(403, { error: "Forbidden", statusCode: 403 }))).toEqual([
      { type: "error", message: "Forbidden", code: "forbidden" },
    ]);
    expect(await turn(refusing(403, { error: "agent.error.requestRefused", statusCode: 403 }))).toEqual([
      { type: "error", message: "agent.error.requestRefused", code: "forbidden" },
    ]);
    expect(await turn(refusing(401, { message: "agent.error.signedOut", code: "agent.error.signedOut" }))).toEqual([
      { type: "error", message: "agent.error.signedOut", code: "unauthorized" },
    ]);
    expect(await turn(refusing(409, { message: "agent.error.busy", code: "agent.error.busy" }))).toEqual([
      { type: "error", message: "agent.error.busy", code: "agent.error.busy" },
    ]);
    expect(await turn(refusing(403, { error: "grant refused", code: "fileGrantRefused", statusCode: 403 }))).toEqual([
      { type: "error", message: "grant refused", code: "fileGrantRefused" },
    ]);
    expect(await turn((async () => new Response("", { status: 401 })) as unknown as typeof fetch)).toEqual([
      { type: "error", message: "Agent turn failed: 401", code: "unauthorized" },
    ]);
  });
});
