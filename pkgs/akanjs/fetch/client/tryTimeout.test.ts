import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { SerializedSignal } from "akanjs/signal";

import { FetchClient } from "./fetchClient";
import { HttpClient } from "./httpClient";

const fast = { min: 1, jitter: 0 };

describe("a try of a retried call that gets no answer", () => {
  let server: Bun.Server<undefined>;
  let answers: ((req: Request, signal: AbortSignal) => Response | Promise<Response>)[] = [];
  const keys: (string | null)[] = [];
  let client: HttpClient;
  const held = () => new Promise<Response>(() => undefined);
  const after = async (ms: number) => {
    await Bun.sleep(ms);
    return Response.json("late");
  };

  beforeEach(() => {
    keys.length = 0;
    server = Bun.serve({
      port: 0,
      idleTimeout: 0,
      fetch: (req) => {
        keys.push(req.headers.get("idempotency-key"));
        return (answers.shift() ?? (() => Response.json("here")))(req, req.signal);
      },
    });
    client = new HttpClient(server.url.origin);
  });
  afterEach(async () => {
    answers = [];
    await server.stop(true);
  });

  test("is given up for the next one, within the one limit of the call", async () => {
    answers = [held, held];
    const startedAt = Date.now();
    expect(await client.get<string>("/plan", { timeout: 60_000, retry: { ...fast, tryTimeout: 30 } })).toBe("here");
    expect(keys).toHaveLength(3);
    expect(Date.now() - startedAt).toBeLessThan(5_000);

    answers = [held, held, held, held];
    const spent = await client
      .get("/plan", { timeout: 100, retry: { ...fast, tryTimeout: 60 } })
      .catch((error) => error);
    expect(spent).toMatchObject({ error: "base.error.gatewayTimeout", statusCode: 408 });
    expect(keys).toHaveLength(5);
  });

  test("keeps an answer whose body is still on its way, read whole or as a stream", async () => {
    const slowBody = () =>
      new Response(
        new ReadableStream({
          start: async (controller) => {
            for (const part of ['"slow', " ", "bo", 'dy"']) {
              controller.enqueue(new TextEncoder().encode(part));
              await Bun.sleep(40);
            }
            controller.close();
          },
        }),
        { headers: { "content-type": "application/json" } },
      );
    answers = [slowBody, slowBody];
    const retry = { ...fast, tryTimeout: 100 };
    expect(await client.get<string>("/report", { retry })).toBe("slow body");
    expect(await (await client.open("/stream", null, { retry })).text()).toBe('"slow body"');
    expect(keys).toHaveLength(2);
  });

  test("is given up when its body stops on the way, where a stream and a write's answer are waited for", async () => {
    let finish = () => {};
    const stalled = () =>
      new Response(
        new ReadableStream({
          start: (controller) => {
            controller.enqueue(new TextEncoder().encode('"first '));
            finish = () => {
              controller.enqueue(new TextEncoder().encode('half"'));
              controller.close();
            };
          },
        }),
        { headers: { "content-type": "application/json" } },
      );
    const retry = { ...fast, tryTimeout: 30 };
    answers = [stalled];
    expect(await client.get<string>("/plan", { retry })).toBe("here");
    expect(keys).toHaveLength(2);

    answers = [stalled];
    const stream = await client.open("/stream", null, { retry });
    setTimeout(() => finish(), 90);
    expect(await stream.json()).toBe("first half");
    answers = [stalled];
    const written = client.post<string>("/ack", {}, { retry });
    setTimeout(() => finish(), 90);
    expect(await written).toBe("first half");
    expect(keys).toHaveLength(4);

    answers = [stalled];
    const spent = await client.get("/plan", { timeout: 60 }).catch((error) => error);
    expect(spent).toMatchObject({ error: "base.error.gatewayTimeout", statusCode: 408 });
  });

  test("opens a stream again when its head does not come", async () => {
    answers = [held];
    const opened = await client.open("/stream", null, { retry: { ...fast, tryTimeout: 30 } });
    expect(await opened.json()).toBe("here");
    expect(keys).toHaveLength(2);
  });

  test("is let finish where no other follows, for an upload, and for a write that names no limit", async () => {
    const slow = async () => await after(120);
    const retry = { ...fast, tryTimeout: 30 };
    answers = [slow];
    expect(await client.get<string>("/plan", { retry: { ...retry, attempts: 1 } })).toBe("late");
    const file = new FormData();
    file.append("file", new File(["bytes"], "a.txt"));
    answers = [slow];
    expect(await client.post<string>("/file", file, { retry })).toBe("late");
    answers = [slow];
    expect(await client.open("/file", { method: "POST", body: {} }, { retry }).then((res) => res.json())).toBe("late");
    expect(keys).toHaveLength(3);

    answers = [held];
    expect(await client.post<string>("/ack", {}, { retry })).toBe("here");
    expect(keys).toHaveLength(5);
    expect(keys[3]).toBeString();
    expect(keys[4]).toBe(keys[3] ?? null);
  });

  test("waits as long as the endpoint itself declares, whoever the policy belongs to", async () => {
    const slow = { type: "query", args: [], returns: { refName: "String" }, timeout: 5_000 };
    const signal = {
      refName: "report",
      slice: {},
      endpoint: { slowReport: slow, report: { ...slow, timeout: undefined } },
    };
    const calls = new FetchClient(server.url.origin, {}, { report: signal as unknown as SerializedSignal }).handler;
    const policy = { timeout: 60_000, retry: { ...fast, tryTimeout: 30 } };
    answers = [async () => await after(120)];
    expect(await calls.slowReport(policy)).toBe("late");
    expect(keys).toHaveLength(1);
    answers = [async () => await after(120)];
    expect(await calls.report(policy)).toBe("here");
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
