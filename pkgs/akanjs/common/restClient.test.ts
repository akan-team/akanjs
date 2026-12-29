import { afterAll, beforeEach, describe, expect, test } from "bun:test";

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
      const nameOf = async (run: (signal: AbortSignal) => Promise<unknown>, abortsInMs = 40) => {
        const caller = new AbortController();
        setTimeout(() => caller.abort(), abortsInMs).unref();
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
      expect(await nameOf((signal) => hasty.get("/slow", { signal }), 60_000)).toBe("TimeoutError");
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

  test("hands the app what the outside service answered, and names the call where a log prints the stack", async () => {
    const client = new RestClient({ baseUrl: "https://user:pass@api.example.com:8443/v1/key-1" });
    const refusal = async (status: number, body: string) => {
      const { result } = await withMockFetch(
        async () => new Response(body, { status }),
        async () => await client.post("/charges?key=key-2", {}).catch((error: unknown) => error),
      );
      expect(RestRequestError.is(result)).toBe(true);
      return result as RestRequestError;
    };
    const missing = await refusal(404, '{"reason":"gone",\n"id":1}');
    expect(missing).toMatchObject({
      code: "requestFailed",
      statusCode: 404,
      data: { method: "POST", host: "api.example.com:8443", status: 404, body: '{"reason":"gone",\n"id":1}' },
    });
    expect(JSON.parse(missing.message)).toEqual({ reason: "gone", id: 1 });
    expect(missing.stack?.split("\n")[0]).toBe("Error: POST api.example.com:8443 answered 404");
    expect(missing.stack).not.toMatch(/gone|user|pass|key-[12]|charges/);
    expect(await refusal(500, "")).toMatchObject({ statusCode: 500, message: "", data: { status: 500, body: "" } });
    expect((await refusal(503, "x".repeat(5_000))).message).toHaveLength(5_000);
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

describe("RestClient's shared headers", () => {
  interface Seen {
    at: string;
    method: string;
    body: string;
    headers: Record<string, string | undefined>;
  }
  const seen: Seen[] = [];
  const watched = ["authorization", "x-api-key", "x-request-id", "content-type"];
  const note = async (at: string, req: Request) => {
    const headers = Object.fromEntries(
      watched.map((name) => [name, req.headers.get(name)]).filter(([, value]) => value),
    );
    seen.push({ at, method: req.method, body: await req.text(), headers });
  };
  const other = Bun.serve({
    port: 0,
    fetch: async (req) => {
      await note("other", req);
      const back = new URL(req.url).searchParams.get("back");
      return back ? Response.redirect(back, 302) : Response.json({ ok: true });
    },
  });
  const home: Bun.Server<undefined> = Bun.serve({
    port: 0,
    fetch: async (req): Promise<Response> => {
      await note("home", req);
      const { pathname, searchParams } = new URL(req.url);
      const status = Number(searchParams.get("status") ?? 302);
      if (pathname === "/away") return new Response("moved", { status, headers: { location: `${other.url}landed` } });
      if (pathname === "/back")
        return Response.redirect(`${other.url}?back=${encodeURIComponent(`${home.url}chosen`)}`, status);
      if (pathname === "/moved") return new Response(null, { status, headers: { location: "/landed" } });
      if (pathname === "/file") return new Response(null, { status, headers: { location: import.meta.url } });
      if (pathname === "/circle") return Response.redirect(`${home.url}circle`, status);
      return Response.json({ ok: true });
    },
  });
  afterAll(async () => {
    await Promise.all([home.stop(true), other.stop(true)]);
  });
  beforeEach(() => {
    seen.length = 0;
  });
  const key = { authorization: "Bearer key", "x-api-key": "key" };
  const client = new RestClient({ baseUrl: `${home.url}`, headers: key });
  const call = { headers: { "x-request-id": "r1" } };

  test("go to the server of `baseUrl`, named by a path or by its whole address", async () => {
    await client.get("/users", call);
    await client.get(`${home.url}users`, call);
    expect(seen.map(({ headers }) => headers)).toEqual([
      { ...key, "x-request-id": "r1" },
      { ...key, "x-request-id": "r1" },
    ]);
  });

  test("stay away from another server, which gets the headers named in the call", async () => {
    await client.post(`${other.url}hook`, { a: 1 }, call);
    await client.get(`${other.url}hook`, { headers: { authorization: "Bearer theirs" } });
    expect(seen).toEqual([
      {
        at: "other",
        method: "POST",
        body: '{"a":1}',
        headers: { "x-request-id": "r1", "content-type": "application/json" },
      },
      { at: "other", method: "GET", body: "", headers: { authorization: "Bearer theirs" } },
    ]);
  });

  test("do not follow a redirect to another server, nor come back with one", async () => {
    await client.get("/away", call);
    await client.get("/back", call);
    expect(seen.map(({ at, headers }) => [at, headers["x-api-key"], headers.authorization])).toEqual([
      ["home", "key", "Bearer key"],
      ["other", undefined, undefined],
      ["home", "key", "Bearer key"],
      ["other", undefined, undefined],
      ["home", undefined, undefined],
    ]);
    expect(seen.every(({ headers }) => headers["x-request-id"] === "r1")).toBe(true);
  });

  test("without a `baseUrl` belong to the server that is asked", async () => {
    await new RestClient({ headers: key }).get(`${home.url}away`);
    expect(seen.map(({ at, headers }) => [at, headers["x-api-key"]])).toEqual([
      ["home", "key"],
      ["other", undefined],
    ]);
  });

  test("a redirect repeats or drops the body as fetch does", async () => {
    type Repeated = Pick<Seen, "method" | "body"> & { type?: string; key?: string };
    const sent = async (path: string, status: number): Promise<Repeated> => {
      seen.length = 0;
      await client.post(`${path}?status=${status}`, { a: 1 });
      const { method, body, headers } = seen.at(-1) as Seen;
      return { method, body, type: headers["content-type"], key: headers["x-api-key"] };
    };
    for (const status of [301, 302, 303]) {
      expect(await sent("/moved", status)).toEqual({ method: "GET", body: "", key: "key" });
      expect(await sent("/away", status)).toEqual({ method: "GET", body: "" });
    }
    const repeated = { method: "POST", body: '{"a":1}', type: "application/json" };
    for (const status of [307, 308]) {
      expect(await sent("/moved", status)).toEqual({ ...repeated, key: "key" });
      expect(await sent("/away", status)).toEqual(repeated);
    }
  });

  test("a redirect out of http, or one without an end, fails the call", async () => {
    await expect(client.get("/file")).rejects.toThrow("not http or https");
    await expect(client.get("/circle")).rejects.toThrow("redirects more than 20 times");
    expect(seen).toHaveLength(22);
  });

  test("a call that names its own `redirect` keeps it", async () => {
    const answer = await client.get("/away", { redirect: "manual" }).catch((error: unknown) => error);
    expect(answer).toMatchObject({ code: "requestFailed", statusCode: 302, message: "moved" });
    expect(seen.map(({ at }) => at)).toEqual(["home"]);
  });
});
