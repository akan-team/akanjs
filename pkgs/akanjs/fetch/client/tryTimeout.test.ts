import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { SerializedSignal } from "akanjs/signal";

import { FetchClient } from "./fetchClient";
import { HttpClient } from "./httpClient";

const fast = { min: 1, jitter: 0 };

//* The clock is the test's, the line to the server a real one: time passes where a test says so, so a slow machine makes
//* no answer late.
describe("a try of a retried call that gets no answer", () => {
  let server: Bun.Server<undefined>;
  let answers: (() => Response | Promise<Response>)[] = [];
  const keys: (string | null)[] = [];
  let client: HttpClient;
  let network: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;
  const retry = { ...fast, tryTimeout: 30 };
  const held = () => new Promise<Response>(() => undefined);
  let release: (() => void)[] = [];
  const slow = () => new Promise<Response>((resolve) => release.push(() => resolve(Response.json("late"))));
  const json = { headers: { "content-type": "application/json" } };
  const stalled = () => {
    const body = Promise.withResolvers<ReadableStreamDefaultController>();
    release.push(async () => {
      const controller = await body.promise;
      controller.enqueue(new TextEncoder().encode('half"'));
      controller.close();
    });
    return new Response(
      new ReadableStream({
        start: (controller) => {
          controller.enqueue(new TextEncoder().encode('"first '));
          body.resolve(controller);
        },
      }),
      json,
    );
  };

  const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
  const asked = async (count: number) => {
    while (keys.length < count) await turn();
  };
  /** Waits for the head of the try under way, or for its end when none comes. */
  const headSettled = async () => void (await Promise.allSettled([network.mock.results.at(-1)?.value]));
  /** Lets the try under way reach its limit, and the wait before the next one pass. */
  const giveUp = async (tryTimeout = retry.tryTimeout) => {
    const tries = network.mock.calls.length;
    await pass(tryTimeout);
    await headSettled();
    for (; network.mock.calls.length === tries; await pass(1)) await turn();
  };
  /** Lets four limits of a try pass, then has the server answer. */
  const answerLate = async () => {
    await pass(4 * retry.tryTimeout);
    for (const answer of release.splice(0)) answer();
  };

  beforeEach(() => {
    keys.length = 0;
    release = [];
    server = Bun.serve({
      port: 0,
      idleTimeout: 0,
      fetch: (req) => {
        keys.push(req.headers.get("idempotency-key"));
        return (answers.shift() ?? (() => Response.json("here")))();
      },
    });
    client = new HttpClient(server.url.origin);
    network = spyOn(globalThis, "fetch");
    jest.useFakeTimers();
  });
  afterEach(async () => {
    jest.useRealTimers();
    network.mockRestore();
    answers = [];
    await server.stop(true);
  });

  test("is given up for the next one, within the one limit of the call", async () => {
    answers = [held, held];
    const plan = client.get<string>("/plan", { timeout: 60_000, retry });
    for (const count of [1, 2]) {
      await asked(count);
      await giveUp();
    }
    expect(await plan).toBe("here");
    expect(keys).toHaveLength(3);

    answers = [held, held, held, held];
    const spent = client.get("/plan", { timeout: 100, retry: { ...fast, tryTimeout: 60 } }).catch((error) => error);
    await asked(4);
    await giveUp(60);
    await asked(5);
    await pass(40);
    expect(await spent).toMatchObject({ error: "base.error.gatewayTimeout", statusCode: 408 });
    expect(keys).toHaveLength(5);
  });

  test("keeps an answer whose body is still on its way, read whole or as a stream", async () => {
    let body: ReadableStreamDefaultController | undefined;
    network.mockImplementation((async () => {
      const slowBody = new ReadableStream({
        start: (controller) => {
          body = controller;
        },
      });
      return new Response(slowBody, json);
    }) as unknown as typeof fetch);
    const send = async () => {
      for (const part of ['"slow', " ", "bo", 'dy"']) {
        await turn();
        body?.enqueue(new TextEncoder().encode(part));
        await turn();
        await pass(retry.tryTimeout - 1);
      }
      body?.close();
    };
    const report = client.get<string>("/report", { retry });
    await send();
    expect(await report).toBe("slow body");
    const stream = (await client.open("/stream", null, { retry })).text();
    await send();
    expect(await stream).toBe('"slow body"');
    expect(network).toHaveBeenCalledTimes(2);
  });

  test("is given up when its body stops on the way, where a stream and a write's answer are waited for", async () => {
    answers = [stalled];
    const plan = client.get<string>("/plan", { retry });
    await asked(1);
    await headSettled();
    await giveUp();
    expect(await plan).toBe("here");
    expect(keys).toHaveLength(2);

    release = [];
    answers = [stalled];
    const stream = await client.open("/stream", null, { retry });
    await answerLate();
    expect(await stream.json()).toBe("first half");
    answers = [stalled];
    const written = client.post<string>("/ack", {}, { retry });
    await asked(4);
    await headSettled();
    await answerLate();
    expect(await written).toBe("first half");
    expect(keys).toHaveLength(4);

    answers = [stalled];
    const spent = client.get("/plan", { timeout: 60 }).catch((error) => error);
    await asked(5);
    await headSettled();
    await pass(60);
    expect(await spent).toMatchObject({ error: "base.error.gatewayTimeout", statusCode: 408 });
  });

  test("opens a stream again when its head does not come", async () => {
    answers = [held];
    const opened = client.open("/stream", null, { retry });
    await asked(1);
    await giveUp();
    expect(await (await opened).json()).toBe("here");
    expect(keys).toHaveLength(2);
  });

  test("is let finish where no other follows, for an upload, and for a write that names no limit", async () => {
    const file = new FormData();
    file.append("file", new File(["bytes"], "a.txt"));
    const calls = [
      () => client.get<string>("/plan", { retry: { ...retry, attempts: 1 } }),
      () => client.post<string>("/file", file, { retry }),
      () => client.open("/file", { method: "POST", body: {} }, { retry }).then((res) => res.json()),
    ];
    for (const [idx, call] of calls.entries()) {
      answers = [slow];
      const answer = call();
      await asked(idx + 1);
      await answerLate();
      expect(await answer).toBe("late");
    }
    expect(keys).toHaveLength(3);

    answers = [held];
    const written = client.post<string>("/ack", {}, { retry });
    await asked(4);
    await giveUp();
    expect(await written).toBe("here");
    expect(keys).toHaveLength(5);
    expect(keys[3]).toBeString();
    expect(keys[4]).toBe(keys[3] ?? null);
  });

  test("waits as long as the endpoint itself declares, whoever the policy belongs to", async () => {
    const declared = { type: "query", args: [], returns: { refName: "String" }, timeout: 5_000 };
    const signal = {
      refName: "report",
      slice: {},
      endpoint: { slowReport: declared, report: { ...declared, timeout: undefined } },
    };
    const calls = new FetchClient(server.url.origin, {}, { report: signal as unknown as SerializedSignal }).handler;
    const policy = { timeout: 60_000, retry };
    answers = [slow];
    const slowReport = calls.slowReport(policy);
    await asked(1);
    await answerLate();
    expect(await slowReport).toBe("late");
    expect(keys).toHaveLength(1);
    answers = [slow];
    const report = calls.report(policy);
    await asked(2);
    await giveUp();
    expect(await report).toBe("here");
    expect(keys).toHaveLength(3);
  });
});

describe("an answer cut in the middle", () => {
  const asked: string[] = [];
  let line: http.Server;
  let client: HttpClient;
  beforeEach(async () => {
    asked.length = 0;
    line = http.createServer((req, res) => {
      asked.push(`${req.method} ${req.url}`);
      res.writeHead(200, { "content-type": "application/json", "transfer-encoding": "chunked" });
      if (asked.length > 1) return void res.end('"here"');
      res.write('"he');
      setTimeout(() => req.socket.destroy(), 10);
    });
    await new Promise<void>((resolve) => line.listen(0, "127.0.0.1", resolve));
    client = new HttpClient(`http://127.0.0.1:${(line.address() as AddressInfo).port}`);
  });
  afterEach(() => void line.close());

  test("is an unreachable server to a read, which asks again", async () => {
    await expect(client.get("/plan")).rejects.toMatchObject({ error: "base.error.serverUnreachable" });
    asked.length = 0;
    expect(await client.get<string>("/plan", { retry: fast })).toBe("here");
    expect(asked).toHaveLength(2);
  });

  test("never sends a write again, which has run", async () => {
    await expect(client.post("/pay", {}, { retry: fast })).rejects.toMatchObject({
      error: "base.error.unexpectedResponse",
    });
    expect(asked).toEqual(["POST /pay"]);
  });
});

describe("the limit of a try nobody named", () => {
  const hang = ((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject((init.signal as AbortSignal).reason));
    })) as unknown as typeof fetch;
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());
  const pass = async (ms: number) => {
    jest.advanceTimersByTime(ms);
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    jest.advanceTimersByTime(1);
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  };

  test("is fifteen seconds for a read, and none for a write or a policy that turns it off", async () => {
    const network = spyOn(globalThis, "fetch").mockImplementation(hang);
    const client = new HttpClient("https://app.example.com");
    const leave = new AbortController();
    const options = { timeout: false, signal: leave.signal } as const;
    const calls = [
      client.get("/read", { ...options, retry: fast }),
      client.post("/write", {}, { ...options, retry: fast }),
      client.get("/patient", { ...options, retry: { ...fast, tryTimeout: false } }),
      client.get("/once", options),
    ].map((call) => call.catch(() => undefined));
    const sent = () => network.mock.calls.map(([url]) => new URL(String(url)).pathname);
    await pass(14_000);
    expect(sent()).toEqual(["/read", "/write", "/patient", "/once"]);
    await pass(1_000);
    expect(sent()).toEqual(["/read", "/write", "/patient", "/once", "/read"]);
    await pass(60_000);
    expect(sent().filter((path) => path !== "/read")).toEqual(["/write", "/patient", "/once"]);
    leave.abort();
    await Promise.all(calls);
    network.mockRestore();
  });
});
