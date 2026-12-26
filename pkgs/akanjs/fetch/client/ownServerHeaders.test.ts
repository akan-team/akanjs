import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { TraceContext } from "../../common/TraceContext";
import { HostContext } from "../../signal/hostContext";
import { HttpClient } from "./httpClient";
import { forwardedVisitorHeaders } from "./requestScope";

interface Seen {
  at: "own" | "other";
  method: string;
  body: string;
  headers: Headers;
}

describe("a page's call that its own server answers with a redirect", () => {
  const seen: Seen[] = [];
  const note = async (at: Seen["at"], req: Request) =>
    void seen.push({ at, method: req.method, body: await req.text(), headers: req.headers });
  const other = Bun.serve({
    port: 0,
    fetch: async (req) => {
      await note("other", req);
      if (new URL(req.url).pathname === "/back") return Response.redirect(`${own.url}end`);
      return Response.json("stored");
    },
  });
  const own: Bun.Server<undefined> = Bun.serve({
    port: 0,
    fetch: async (req): Promise<Response> => {
      await note("own", req);
      const { pathname, searchParams } = new URL(req.url);
      const status = Number(searchParams.get("status") ?? 302);
      if (pathname === "/away") return Response.redirect(`${other.url}bucket/file`, status);
      if (pathname === "/out-and-back") return Response.redirect(`${other.url}back`, status);
      if (pathname === "/other-name") return Response.redirect(`http://127.0.0.1:${own.port}/end`, status);
      if (pathname === "/moved") return Response.redirect(`${own.url}away`, status);
      if (pathname === "/file") return new Response(null, { status, headers: { location: import.meta.url } });
      return Response.json("own");
    },
  });
  afterAll(async () => {
    await Promise.all([own.stop(true), other.stop(true)]);
  });
  beforeEach(() => {
    seen.length = 0;
  });

  const page = new Map([
    ["x-real-ip", "203.0.113.9"],
    ["x-forwarded-host", "app.example"],
    ["x-forwarded-proto", "https"],
    [HostContext.tokenHeader, "host-token"],
    [HostContext.valueHeader, "host-context"],
  ]);
  const forItself = [...page.keys(), TraceContext.ownCallHeader];
  const headers = {
    ...forwardedVisitorHeaders(page),
    [TraceContext.ownCallHeader]: "mark",
    Authorization: "Bearer visitor",
    "x-request-tag": "t1",
  };
  const client = new HttpClient(own.url.origin);
  const read = () => seen.map(({ at, headers }) => [at, forItself.filter((name) => headers.has(name)).length] as const);

  test("tells only its own server who the visitor and the host are, however it was sent", async () => {
    expect(await client.get<string>("/away", { headers })).toBe("stored");
    expect(await client.post<string>("/away", { a: 1 }, { headers })).toBe("stored");
    expect(await client.delete<string>("/away?status=307", { headers })).toBe("stored");
    expect(await (await client.open("/away", null, { headers })).json()).toBe("stored");
    const form = new FormData();
    form.append("file", new Blob(["text"]), "a.txt");
    expect(await client.post<string>("/away?status=307", form, { headers })).toBe("stored");
    const sentTo = (where: Seen["at"]) =>
      read()
        .filter(([at]) => at === where)
        .map(([, count]) => count);
    expect(sentTo("own")).toEqual(Array.from({ length: 5 }, () => forItself.length));
    expect(sentTo("other")).toEqual([0, 0, 0, 0, 0]);
    const landed = seen.filter(({ at }) => at === "other");
    expect(landed.every(({ headers }) => headers.get("x-request-tag") === "t1")).toBe(true);
    expect(landed.some(({ headers }) => headers.has("authorization"))).toBe(false);
    expect(landed.map(({ method }) => method)).toEqual(["GET", "GET", "DELETE", "GET", "POST"]);
    expect(landed.at(-1)?.body).toContain("text");
  });

  test("goes on naming them where the redirect stays on that server", async () => {
    expect(await client.get<string>("/moved", { headers })).toBe("stored");
    expect(read()).toEqual([
      ["own", forItself.length],
      ["own", forItself.length],
      ["other", 0],
    ]);
  });

  test("names the visitor alone where a redirect comes back to it, or to its other loopback name", async () => {
    const said = ({ at, headers }: Seen) => [
      at,
      forItself.filter((name) => headers.has(name)),
      headers.get("x-real-ip"),
    ];
    expect(own.url.hostname).toBe("localhost");
    expect(await client.get<string>("/out-and-back", { headers })).toBe("own");
    expect(seen.map(said)).toEqual([
      ["own", forItself, "203.0.113.9"],
      ["other", [], null],
      ["own", ["x-real-ip"], "203.0.113.9"],
    ]);
    expect(seen.map(({ headers }) => headers.has("authorization"))).toEqual([true, false, false]);
    seen.length = 0;
    expect(await client.post<string>("/other-name?status=307", { a: 1 }, { headers })).toBe("own");
    expect(seen.map(said)).toEqual([
      ["own", forItself, "203.0.113.9"],
      ["own", ["x-real-ip"], "203.0.113.9"],
    ]);
    expect(seen.map(({ method, body }) => [method, body])).toEqual([
      ["POST", '{"a":1}'],
      ["POST", '{"a":1}'],
    ]);
  });

  test("fails where the redirect leads out of http, and reads no file", async () => {
    const failure = await client.get("/file", { headers }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ error: "base.error.serverUnreachable" });
  });
});
