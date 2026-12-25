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

  test("answers a failed request with a coded error carrying the response status and body", async () => {
    const client = new RestClient({ baseUrl: "https://api.example.com" });
    const { result } = await withMockFetch(
      async () => new Response("no such thing", { status: 404 }),
      async () => await client.get("/missing").catch((error: unknown) => error),
    );
    expect(RestRequestError.is(result)).toBe(true);
    expect(result).toMatchObject({ code: "requestFailed", statusCode: 404, message: "no such thing" });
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
