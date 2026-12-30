import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { enclosedCallContract } from "../common/enclosedCall";
import { EnclosedCalls } from "../fetch/client/enclosedCalls";
import { HttpClient } from "../fetch/client/httpClient";
import { OtherOriginPage } from "../fetch/client/otherOriginPage.fixture";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";
import { AkanApp } from "./akanApp";

const shell = "app://localhost";
const json = { accept: "application/json, */*", "content-type": "application/json" };
const ann = { ...json, authorization: "Bearer ann", "x-akan-session-tokens": "body" };
const modes = [
  { name: "one process", options: { solo: true } },
  { name: "a gateway and its replica", options: { replica: 1, solo: false } },
];

interface Asked {
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}

describe.each(modes)("a call enclosed in another, with $name", ({ options }) => {
  let dir = "";
  let origin = "";
  let app: AkanApp;
  let running: Promise<void>;
  let saved: Record<string, string | undefined> = {};
  const cwd = process.cwd();
  const { uptime } = process;

  const noted = async () =>
    (
      await Bun.file(path.join(dir, "noted"))
        .text()
        .catch(() => "")
    )
      .split("\n")
      .filter(Boolean);
  const callAt = (method: string, path: string) => enclosedCallContract.addressOf("/api", method, `/api${path}`);
  const post = async (address: string, text: string, outer: Record<string, string> = {}, init: RequestInit = {}) =>
    await fetch(`${origin}${address}`, {
      method: "POST",
      body: text,
      headers: { origin: shell, "content-type": enclosedCallContract.type, ...outer },
      redirect: "manual",
      ...init,
    });
  const enclosed = async (
    { method = "GET", path, headers = json, body = "" }: Asked,
    outer?: Record<string, string>,
    init?: RequestInit,
  ) => await post(callAt(method, path), enclosedCallContract.seal({ headers, body }), outer, init);
  const plain = async ({ method = "GET", path, headers = json, body }: Asked, outer: Record<string, string> = {}) =>
    await fetch(`${origin}/api${path}`, {
      method,
      body,
      headers: { origin: shell, ...headers, ...outer },
      redirect: "manual",
    });
  const seen = async (answer: Response) => ({
    status: answer.status,
    hasId: answer.headers.has("x-request-id"),
    headers: Object.fromEntries([...answer.headers].filter(([name]) => !["date", "x-request-id"].includes(name))),
    body: (await answer.text()).replace(/"(traceId|timestamp)":"[^"]*"/g, '"$1":""'),
  });

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "akan-ec-"));
    const port = TestPort.next();
    origin = `http://127.0.0.1:${port}`;
    saved = { ...process.env };
    Object.assign(process.env, {
      AKAN_TEST_ENCLOSED_CALL_DIR: dir,
      AKAN_PUBLIC_APP_NAME: "enclosedCallTest",
      AKAN_PUBLIC_REPO_NAME: "akan",
      AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
      AKAN_PUBLIC_ENV: "local",
      AKAN_PUBLIC_OPERATION_MODE: "local",
      AKAN_RATE_LIMIT: "on",
      AKAN_SSR: "0",
      AKAN_CSR: "0",
      NODE_ENV: "production",
      PORT: String(port),
    });
    app = new AkanApp(path.join(import.meta.dir, "enclosedCall.fixture.ts"), {
      runtimeDir: path.join(dir, "run"),
      port,
      ...options,
    });
    running = app.start();
    process.uptime = () => 3_600;
    await until(async () => (await fetch(`${origin}/api/awake`).catch(() => null))?.ok, 30_000);
  }, 40_000);
  afterAll(async () => {
    await app.stop();
    await running;
    //? In one process the server is this one's: `AkanApp` ends it with the process, and Windows keeps its open files.
    if ("solo" in options) await (await import("./enclosedCall.fixture")).server.stop();
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    process.uptime = uptime;
    process.chdir(cwd);
    await TestFolders.remove(dir);
  }, 20_000);

  const calls: [string, Asked][] = [
    ["a read with a path parameter and a query", { path: "/caller/a%2Fb?page=3", headers: ann }],
    ["a read of nobody's", { path: "/caller/7", headers: json }],
    ["a read its guard refuses", { path: "/mine" }],
    ["an error", { path: "/fails" }],
    ["a bad argument", { path: "/caller/7?page=many" }],
    ["a stream", { path: "/bytes" }],
    ["a write its guard refuses", { method: "POST", path: "/say/7", body: '{"text":"no"}' }],
    ["a write without its argument", { method: "POST", path: "/say/7", headers: ann, body: "{}" }],
    [
      "a write of another type",
      { method: "POST", path: "/say/7", headers: { ...ann, "content-type": "text/plain" }, body: "hi" },
    ],
  ];
  test.each(calls)("answers %s as it does by itself", async (_, asked) => {
    const byItself = await seen(await plain(asked));
    const answer = await seen(await enclosed(asked));
    expect(answer).toMatchObject({ status: byItself.status, hasId: byItself.hasId });
    expect(answer.body).toBe(byItself.body);
    expect(answer.headers).toMatchObject(byItself.headers);
    expect(answer.headers).toMatchObject({
      "access-control-allow-origin": shell,
      [enclosedCallContract.header]: "taken",
    });
  });

  test("runs a write once, in the name of the token it holds", async () => {
    const answer = await enclosed({ method: "POST", path: "/say/7", headers: ann, body: '{"text":"방에 hi"}' });
    expect(await answer.json()).toMatchObject({
      roomId: "7",
      text: "방에 hi",
      caller: { method: "POST", address: "/api/say/7", account: "ann" },
    });
    expect((await noted()).filter((line) => line === "said 방에 hi")).toHaveLength(1);
  });

  test("answers a write sent again under its Idempotency-Key from the first run", async () => {
    const asked = {
      method: "POST",
      path: "/say/7",
      headers: { ...ann, "idempotency-key": crypto.randomUUID() },
      body: '{"text":"once"}',
    };
    const first = await (await enclosed(asked)).text();
    expect(await (await enclosed(asked)).text()).toBe(first);
    expect(await (await plain(asked)).text()).toBe(first);
    expect((await noted()).filter((line) => line === "said once")).toHaveLength(1);
  });

  test("counts against the caller's own limit, whichever way it came", async () => {
    const from = (ip: string) => ({ "x-forwarded-for": ip });
    expect((await enclosed({ path: "/twice" }, from("203.0.113.1"))).status).toBe(200);
    expect((await plain({ path: "/twice" }, from("203.0.113.1"))).status).toBe(200);
    const refused = await enclosed({ path: "/twice" }, from("203.0.113.1"));
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBeTruthy();
    expect((await enclosed({ path: "/twice" }, from("203.0.113.2"))).status).toBe(200);
  });

  test("is compressed as its caller takes it", async () => {
    const whole = { decompress: false } as RequestInit;
    const answer = await enclosed({ path: "/long" }, { "accept-encoding": "br" }, whole);
    expect(answer.headers.get("content-encoding")).toBe("br");
    const rows = JSON.parse(brotliDecompressSync(await answer.bytes()).toString()) as string[];
    expect(rows).toHaveLength(400);
  });

  test("ends at the endpoint when its reader leaves", async () => {
    const leaving = new AbortController();
    const answer = await enclosed({ path: "/endless" }, {}, { signal: leaving.signal });
    const reader = answer.body?.getReader();
    expect(new TextDecoder().decode((await reader?.read())?.value)).toBe("part 1;");
    leaving.abort();
    expect(await until(async () => (await noted()).includes("the reader left"), 10_000)).toBe(true);
  });

  test("is refused to a page of any origin the app did not name, before what it holds is read", async () => {
    const write = { method: "POST", path: "/say/7", headers: ann, body: '{"text":"stolen"}' };
    const unnamed = { method: "POST", body: "", headers: { "content-type": enclosedCallContract.type } };
    expect((await fetch(`${origin}${callAt("POST", "/say/7")}`, unnamed)).status).toBe(403);
    for (const from of ["https://evil.example", "null", origin, "http://localhost", ""]) {
      const answer = await enclosed(write, { origin: from });
      expect(answer.status).toBe(403);
      expect(answer.headers.get("access-control-allow-origin")).toBeNull();
      expect((await post(callAt("POST", "/say/7"), "not a call", { origin: from })).status).toBe(403);
    }
    expect((await noted()).filter((line) => line === "said stolen")).toEqual([]);
    expect((await enclosed({ path: "/awake" }, { origin: "https://admin.example.com" })).status).toBe(200);
  });

  test("is made in no name but the one it holds", async () => {
    const outer = { cookie: "session=bob", authorization: "Bearer bob" };
    expect((await enclosed({ path: "/mine" }, outer)).status).toBe(403);
    expect(await (await enclosed({ path: "/caller/7" }, outer)).json()).toMatchObject({
      caller: { account: null, cookies: [] },
    });
    expect(await (await enclosed({ path: "/mine", headers: ann }, outer)).json()).toMatchObject({
      account: "ann",
      cookies: [],
    });
  });

  test("names its caller by nothing it holds", async () => {
    for (const name of ["x-real-ip", "x-forwarded-for", "x-forwarded-host", "traceparent", "cookie", "host"]) {
      const answer = await enclosed({ path: "/caller/7", headers: { ...json, [name]: "203.0.113.9" } });
      expect(answer.status).toBe(400);
    }
    expect((await enclosed({ path: "/caller/7", headers: { ...json, authorization: "a\nb" } })).status).toBe(400);
  });

  test("reaches the endpoint of its own address and method, and nothing else", async () => {
    for (const asked of [
      { path: "/say/7", headers: ann },
      { method: "POST", path: "/caller/7", body: "{}" },
      { path: "/nothing/here" },
      { path: "" },
      { method: "DELETE", path: "/say/7", headers: ann },
      { method: "PUT", path: "/say/7", headers: ann },
    ]) {
      const answer = await enclosed(asked);
      expect([answer.status, answer.headers.get(enclosedCallContract.header)]).toEqual([404, "taken"]);
    }
  });

  test("is taken nowhere but at its own address, and of its own type", async () => {
    const plainText = { origin: shell, "content-type": "text/plain" };
    const sent = enclosedCallContract.seal({ headers: ann, body: '{"text":"smuggled"}' });
    const signed = { authorization: "Bearer ann" };
    expect((await post("/api/say/7", sent, { ...plainText, ...signed })).status).toBe(415);
    expect((await post("/api/say/7", sent, signed)).status).toBe(415);
    expect((await post("/api/caller/7", "{}", plainText)).status).toBe(404);
    expect((await post(callAt("POST", "/say/7"), sent, { ...plainText, ...signed })).status).toBe(400);
    expect((await noted()).filter((line) => line === "said smuggled")).toEqual([]);
  });

  test("takes no address from a mutation whose path a query's path fits too", async () => {
    const post = { method: "POST", body: "{}" };
    const answers = {
      read: await plain({ path: "/rooms/7" }),
      readEnclosed: await enclosed({ path: "/rooms/7" }),
      write: await plain({ path: "/rooms/7", ...post }),
      writeEnclosed: await enclosed({ path: "/rooms/7", ...post }),
      hook: await plain({ path: "/hooks/github", ...post }),
      hookEnclosed: await enclosed({ path: "/hooks/github", ...post }),
      ownPage: await fetch(`${origin}/api/hooks/github`, { ...post, headers: { ...json, origin } }),
    };
    const told = Object.entries(answers).map(async ([name, answer]) => [name, answer.status, await answer.text()]);
    expect(await Promise.all(told)).toEqual([
      ["read", 200, '"read 7"'],
      ["readEnclosed", 200, '"read 7"'],
      ["write", 200, '"joined 7"'],
      ["writeEnclosed", 200, '"joined 7"'],
      ["hook", 200, '"took github"'],
      ["hookEnclosed", 200, '"took github"'],
      ["ownPage", 200, '"took github"'],
    ]);
  });

  test("is told of under another name than 4.0.8-rc.0 gave it, whose pages post to the endpoint's own address", async () => {
    expect((await plain({ path: "/awake" })).headers.get("x-akan-enclosed")).toBeNull();
  });

  test("is refused where the text holds none, or is longer than one may be", async () => {
    const unsendable = enclosedCallContract.seal({ headers: { accept: "a\nb" }, body: "{}" });
    for (const text of ["", "hello", "{}", "null\n", unsendable])
      expect((await post(callAt("POST", "/say/7"), text)).status).toBe(400);
    const long = { method: "POST", path: "/say/7", headers: ann, body: JSON.stringify({ text: "x".repeat(70_000) }) };
    const refused = await enclosed(long);
    expect(refused.status).toBe(413);
    expect(refused.headers.get(enclosedCallContract.header)).toBe("taken");
  });

  test("says of an answer cached under its own address that it is to be asked for by itself", async () => {
    const answer = await enclosed({ path: "/picture" });
    expect(answer.headers.get(enclosedCallContract.header)).toBe(enclosedCallContract.words.apart);
    expect((await plain({ path: "/picture" })).headers.get(enclosedCallContract.header)).toBe("taken");
  });

  test("is told in words where an answer moves its caller, which a browser would post its text to", async () => {
    const told = async (asked: Asked) => {
      const { status, headers } = await enclosed(asked);
      const word = headers.get(enclosedCallContract.header);
      const exposed = headers.get("access-control-expose-headers");
      return [status, headers.get("location"), enclosedCallContract.moveIn(word), exposed];
    };
    const { header } = enclosedCallContract;
    const elsewhere = { status: 307, location: "https://elsewhere.example/" };
    expect(await told({ method: "POST", path: "/movedWrite", body: "{}" })).toEqual([204, null, elsewhere, header]);
    expect(await told({ path: "/moved" })).toEqual([204, null, { status: 302, location: "/api/awake" }, header]);
  });

  test("adds no POST to a read in a list of the app's endpoints, nor to what its preflight allows", async () => {
    const openapi = (await (await fetch(`${origin}/openapi.json`)).json()) as { paths: Record<string, object> };
    const path = Object.keys(openapi.paths).find((name) => name.endsWith("/caller/{roomId}")) ?? "";
    expect(Object.keys(openapi.paths[path] ?? {})).toEqual(["get"]);
    const preflight = await fetch(`${origin}/api/caller/7`, { method: "OPTIONS", headers: { origin: shell } });
    expect(preflight.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    const listed = await fetch(`${origin}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const { result } = (await listed.json()) as { result: { tools: { name: string }[] } };
    expect(result.tools.map(({ name }) => name).toSorted()).toEqual(["awake", "fails", "twice"]);
  });

  describe("sent by an installed app's page", () => {
    //? Its first script holds them.
    const pageOf = (origin: string) => {
      const page = new OtherOriginPage(shell, { server: origin });
      EnclosedCalls.ofPage();
      return page;
    };

    test("needs one preflight in a first start and none in a later one", async () => {
      using page = pageOf(origin);
      const first = new HttpClient(`${origin}/api`);
      const headers = { Authorization: "Bearer ann", "x-akan-session-tokens": "body" };
      await first.get("/caller/1", { headers });
      await first.get("/caller/2", { headers });
      expect(await first.post<object>("/say/2", { text: "from an app" }, { headers })).toMatchObject({ roomId: "2" });
      expect(page.take()).toEqual([
        "OPTIONS /api/caller/1",
        "GET /api/caller/1",
        "enclosed GET /api/caller/2",
        "enclosed POST /api/say/2",
      ]);
      page.start();
      EnclosedCalls.ofPage();
      const later = new HttpClient(`${origin}/api`);
      const rooms = ["3", "4", "5"].map(
        async (id) => await later.get<{ roomId: string }>(`/caller/${id}`, { headers }),
      );
      expect((await Promise.all(rooms)).map(({ roomId }) => roomId)).toEqual(["3", "4", "5"]);
      const parts = await later.open("/bytes", null, { headers });
      expect(await parts.text()).toBe("part 1;part 2;part 3;");
      await expect(later.get("/fails", { headers })).rejects.toMatchObject({ statusCode: 404 });
      expect(page.take().filter((line) => !line.startsWith("enclosed"))).toEqual([]);
    });

    test.each([
      ["by itself", false],
      ["enclosed", true],
    ])("follows a write's redirect in its caller's name, %s", async (_, isEnclosed) => {
      using page = pageOf(origin);
      const http = new HttpClient(`${origin}/api`);
      const headers = { Authorization: "Bearer ann" };
      for (let id = 0; isEnclosed && id < 2; id += 1) await http.get(`/caller/${id}`, { headers });
      page.take();
      const shown = await http.post("/sayThenShow", {}, { headers }).catch((error: unknown) => error);
      const moved = await http.post("/sayMoved", { text: "on" }, { headers }).catch((error: unknown) => error);
      expect(page.take()[0]).toBe(isEnclosed ? "enclosed POST /api/sayThenShow" : "OPTIONS /api/sayThenShow");
      expect(shown).toMatchObject({ account: "ann" });
      expect(moved).toMatchObject({ roomId: "7", text: "on" });
    });
  });
});
