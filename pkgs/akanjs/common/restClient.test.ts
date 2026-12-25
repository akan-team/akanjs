import { describe, expect, test } from "bun:test";

import { RestClient, RestRequestError } from ".";

type FetchCall = {
  url: string | URL | Request;
  init?: RequestInit;
};

const withMockFetch = async <T>(
  handler: (url: string | URL | Request, init?: RequestInit) => Response | Promise<Response>,
  run: () => Promise<T>,
) => {
  const previousFetch = globalThis.fetch;
  const calls: FetchCall[] = [];

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url, init });
    return await handler(url, init);
  }) as typeof fetch;

  try {
    return { result: await run(), calls };
  } finally {
    globalThis.fetch = previousFetch;
  }
};

describe("RestClient", () => {
  test("builds base URLs, merges headers, and parses JSON responses", async () => {
    const client = new RestClient({
      baseUrl: "https://api.example.com/",
      headers: { Authorization: "Bearer token" },
    });

    const { result, calls } = await withMockFetch(
      async () =>
        Response.json({
          ok: true,
        }),
      () => client.post<{ ok: boolean }>("/users", { name: "Akan" }, { headers: { "X-Request-Id": "req-1" } }),
    );

    expect(result).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.example.com/users");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ name: "Akan" }));
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer token");
    expect(new Headers(calls[0]?.init?.headers).get("x-request-id")).toBe("req-1");
    expect(new Headers(calls[0]?.init?.headers).get("content-type")).toBe("application/json");
  });

  test("returns text, undefined for 204, and throws response body on failures", async () => {
    const textClient = new RestClient("https://api.example.com");
    const textResult = await withMockFetch(
      async () => new Response("plain text", { headers: { "content-type": "text/plain" } }),
      () => textClient.get<string>("health"),
    );

    expect(textResult.result).toBe("plain text");
    expect(textResult.calls[0]?.url).toBe("https://api.example.com/health");

    const emptyResult = await withMockFetch(
      async () => new Response(null, { status: 204 }),
      () => textClient.delete<undefined>("/users/1"),
    );
    expect(emptyResult.result).toBeUndefined();

    await expect(
      withMockFetch(
        async () => new Response("failed", { status: 500 }),
        () => textClient.get("/broken"),
      ),
    ).rejects.toThrow("failed");
  });

  test("passes through body types that should not be JSON encoded", async () => {
    const client = new RestClient();
    const params = new URLSearchParams({ q: "akan" });

    const { calls } = await withMockFetch(
      async () => Response.json({ ok: true }),
      () => client.put("/search", params),
    );

    expect(calls[0]?.url).toBe("/search");
    expect(calls[0]?.init?.body).toBe(params);
    expect(new Headers(calls[0]?.init?.headers).get("content-type")).toBeNull();
  });

  test("ends a request at the caller's signal or at the timeout, whichever comes first", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: async (req) => {
        const { pathname } = new URL(req.url);
        if (pathname === "/slow") await Bun.sleep(2_000);
        if (pathname !== "/slow-body") return Response.json({ ok: true });
        return new Response(
          new ReadableStream({
            start: (controller) => controller.enqueue(new TextEncoder().encode("{")),
          }),
          { headers: { "Content-Type": "application/json" } },
        );
      },
    });
    try {
      const nameOf = async (run: (signal: AbortSignal) => Promise<unknown>) => {
        const caller = new AbortController();
        setTimeout(() => caller.abort(), 40);
        const started = performance.now();
        const error = await run(caller.signal).catch((reason: unknown) => reason);
        expect(performance.now() - started).toBeLessThan(1_500);
        return (error as Error | undefined)?.name;
      };
      const client = new RestClient(server.url.origin);
      const limited = new RestClient({ baseUrl: server.url.origin, timeout: 60_000 });
      const hasty = new RestClient({ baseUrl: server.url.origin, timeout: 10 });
      expect(await nameOf((signal) => client.get("/slow", { signal }))).toBe("AbortError");
      expect(await nameOf((signal) => limited.post("/slow", { a: 1 }, { signal }))).toBe("AbortError");
      expect(await nameOf((signal) => limited.get("/slow-body", { signal }))).toBe("AbortError");
      expect(await nameOf((signal) => hasty.get("/slow", { signal }))).toBe("TimeoutError");
      expect(await limited.get("/quick", { signal: new AbortController().signal })).toEqual({ ok: true });
    } finally {
      await server.stop(true);
    }
  });

  test("sends bytes and streams as they are", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: async (req) => Response.json({ bytes: [...(await req.bytes())], type: req.headers.get("content-type") }),
    });
    try {
      const client = new RestClient(server.url.origin);
      const bytes = [1, 2, 255];
      const whole = new Uint8Array([9, ...bytes, 9]);
      const bodies = {
        Uint8Array: new Uint8Array(bytes),
        Buffer: Buffer.from(bytes),
        "a part of a buffer": whole.subarray(1, 4),
        DataView: new DataView(whole.buffer, 1, 3),
        ArrayBuffer: new Uint8Array(bytes).buffer,
        ReadableStream: new Response(new Uint8Array(bytes)).body,
      };
      for (const [name, body] of Object.entries(bodies))
        expect([name, await client.post<unknown>("/", body)]).toEqual([name, { bytes, type: null }]);
      expect(
        await client.put<unknown>("/", new Uint8Array(bytes), { headers: { "Content-Type": "image/png" } }),
      ).toEqual({ bytes, type: "image/png" });
    } finally {
      await server.stop(true);
    }
  });

  test("fails at a refusal with a 502 of its own, and keeps what the outside answered beside it", async () => {
    const client = new RestClient({ baseUrl: "https://user:pass@api.example.com/v1" });
    const refusal = async (status: number, body: string) => {
      const { result } = await withMockFetch(
        async () => new Response(body, { status }),
        async () => await client.post("/charges?key=sk_live", {}).catch((error: unknown) => error),
      );
      expect(RestRequestError.is(result)).toBe(true);
      return result as RestRequestError;
    };
    expect(await refusal(401, "no such key")).toMatchObject({
      code: "requestFailed",
      statusCode: 502,
      data: { status: 401, body: "no such key" },
      message: "POST api.example.com/v1/charges answered 401: no such key",
    });
    expect((await refusal(500, "")).message).toBe("POST api.example.com/v1/charges answered 500");
    expect((await refusal(404, "x".repeat(5_000))).message).toHaveLength(
      "POST api.example.com/v1/charges answered 404: ".length + 200,
    );
  });

  test("reads every JSON type as JSON, and an empty body as nothing", async () => {
    const client = new RestClient("https://api.example.com");
    const read = async (body: string, type: string, status = 200) =>
      (
        await withMockFetch(
          async () => new Response(body, { status, headers: { "content-type": type } }),
          async () => await client.get("/"),
        )
      ).result;
    for (const type of ["application/json", "application/vnd.api+json; charset=utf-8", "application/hal+json"])
      expect(await read('{"id":1}', type)).toEqual({ id: 1 });
    expect(await read('{"id":1}', "text/plain")).toBe('{"id":1}');
    expect(await read("", "application/json")).toBeUndefined();
  });
});
