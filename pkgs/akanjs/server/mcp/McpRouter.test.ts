import { describe, expect, test } from "bun:test";
import { AkanError } from "akanjs/base";
import { Logger, type LogRecord } from "akanjs/common";
import { getDefaultInjectRegistry, getDefaultLiveRegistry } from "akanjs/service";
import { MCP_LEGACY_PRIOR_VERSION, MCP_LEGACY_VERSION, MCP_MODERN_VERSION } from "../../signal/mcp";
import { McpRouter } from "./McpRouter";

const rpc = (method: string, params?: object) => ({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) });

// `getEnv()` has to resolve: the advertised server name is the runtime identity, not a server option.
process.env.AKAN_PUBLIC_APP_NAME = "probe";
process.env.AKAN_PUBLIC_REPO_NAME = "akan";
process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
process.env.AKAN_PUBLIC_ENV = "local";
process.env.AKAN_PUBLIC_OPERATION_MODE = "local";

type Routes = Record<string, Record<string, (req: Request) => Promise<Response> | Response>>;
type RouterProps = Partial<ConstructorParameters<typeof McpRouter>[0]>;

const routerOf = (props: RouterProps = {}) =>
  new McpRouter({
    registry: getDefaultInjectRegistry(),
    live: getDefaultLiveRegistry(),
    middleware: new Map(),
    env: {},
    instructions: "Domain tools.",
    ...props,
  });

const routes = (props: RouterProps = {}) => routerOf(props).createRoutes() as Routes;

const post = async (body: object, init: RequestInit = {}, handlers: Routes[string] = routes()["/mcp"]) => {
  const req = new Request("http://127.0.0.1:8080/mcp", {
    method: "POST",
    body: JSON.stringify(body),
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const res = await handlers.POST(req);
  // A transport-level refusal answers in plain text, before any JSON-RPC envelope exists.
  const text = await res.text();
  let json: { result?: any; error?: { code: number; message: string; data?: any }; raw?: string };
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { res, json };
};

const meta = {
  "io.modelcontextprotocol/protocolVersion": MCP_MODERN_VERSION,
  "io.modelcontextprotocol/clientCapabilities": {},
};

const mirrored = (method: string, name?: string) => ({
  "MCP-Protocol-Version": MCP_MODERN_VERSION,
  "Mcp-Method": method,
  ...(name ? { "Mcp-Name": name } : {}),
});

describe("McpRouter transport", () => {
  test("refuses the verbs neither era uses", async () => {
    const handlers = routes()["/mcp"];
    for (const verb of ["GET", "DELETE"] as const) {
      const res = await handlers[verb](new Request("http://127.0.0.1:8080/mcp"));
      expect(res.status).toBe(405);
      expect(res.headers.get("Allow")).toBe("POST");
    }
  });

  test("answers a notification with 202 and no body", async () => {
    const handlers = routes()["/mcp"];
    const res = await handlers.POST(
      new Request("http://127.0.0.1:8080/mcp", {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      }),
    );
    expect(res.status).toBe(202);
  });

  test("rejects a cross-origin post but allows a client that sends none", async () => {
    const { res } = await post(rpc("tools/list"), { headers: { Origin: "http://evil.test" } });
    expect(res.status).toBe(403);
    const matching = await post(rpc("tools/list"), { headers: { Origin: "http://127.0.0.1:8080" } });
    expect(matching.res.status).toBe(200);
    const absent = await post(rpc("tools/list"));
    expect(absent.res.status).toBe(200);
  });

  test("judges a browser's origin against the configured resource, not a header the caller wrote", async () => {
    const pinned = routes({ auth: { resource: "https://public.example.com/mcp" } })["/mcp"];
    const list = rpc("tools/list");
    const ours = await post(list, { headers: { Origin: "https://public.example.com" } }, pinned);
    expect(ours.res.status).toBe(200);
    const forwarded = await post(
      list,
      { headers: { Origin: "https://evil.example.net", "x-forwarded-host": "evil.example.net" } },
      pinned,
    );
    expect(forwarded.res.status).toBe(403);
  });

  test("refuses a browser whose Origin and Host name a host the app does not answer to", async () => {
    const handlers = routes()["/mcp"];
    const at = (host: string) =>
      handlers.POST(
        new Request(`http://${host}/mcp`, {
          method: "POST",
          body: JSON.stringify(rpc("tools/list")),
          headers: { "Content-Type": "application/json", host, Origin: `http://${host}` },
        }),
      );
    expect((await at("rebound.example.net:8080")).status).toBe(403);
    expect((await at("localhost:8080")).status).toBe(200);
    expect((await at("probe-local.example.com")).status).toBe(200);
    const allowed = routes({ allowedOrigins: ["http://rebound.example.net:8080"] })["/mcp"];
    const listed = await allowed.POST(
      new Request("http://rebound.example.net:8080/mcp", {
        method: "POST",
        body: JSON.stringify(rpc("tools/list")),
        headers: { "Content-Type": "application/json", Origin: "http://rebound.example.net:8080" },
      }),
    );
    expect(listed.status).toBe(200);
  });

  test("reports a broken body as a parse error rather than crashing", async () => {
    const handlers = routes()["/mcp"];
    const res = await handlers.POST(new Request("http://127.0.0.1:8080/mcp", { method: "POST", body: "{not json" }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: number } }).error.code).toBe(-32700);
  });
});

describe("McpRouter eras", () => {
  test("serves the legacy handshake without issuing a session", async () => {
    const { res, json } = await post({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: { protocolVersion: MCP_LEGACY_VERSION, capabilities: {} },
    });
    expect(res.headers.get("Mcp-Session-Id")).toBeNull();
    expect(json.result.protocolVersion).toBe(MCP_LEGACY_VERSION);
    expect(json.result.capabilities).toEqual({});
    expect(json.result.resultType).toBeUndefined();
  });

  test("answers a legacy revision it speaks with that same revision", async () => {
    const { json } = await post({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: { protocolVersion: MCP_LEGACY_PRIOR_VERSION, capabilities: {} },
    });
    expect(json.result.protocolVersion).toBe(MCP_LEGACY_PRIOR_VERSION);
  });

  test("meets an unknown proposal at whichever end of its list is closer", async () => {
    const older = await post({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: { protocolVersion: "1999-01-01" },
    });
    expect(older.json.result.protocolVersion).toBe(MCP_LEGACY_PRIOR_VERSION);
    const newer = await post({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: { protocolVersion: "2099-01-01" },
    });
    expect(newer.json.result.protocolVersion).toBe(MCP_MODERN_VERSION);
  });

  test("serves modern discovery with resultType and serverInfo", async () => {
    const { json } = await post(rpc("server/discover", { _meta: meta }), { headers: mirrored("server/discover") });
    expect(json.result.resultType).toBe("complete");
    expect(json.result.supportedVersions).toEqual([MCP_MODERN_VERSION, MCP_LEGACY_VERSION, MCP_LEGACY_PRIOR_VERSION]);
    expect(json.result._meta["io.modelcontextprotocol/serverInfo"]).toEqual({ name: "probe-mcp", version: "0.0.0" });
  });

  test("treats a legacy _meta as legacy instead of demanding modern fields", async () => {
    const { res, json } = await post(rpc("tools/list", { _meta: { progressToken: "abc" } }));
    expect(res.status).toBe(200);
    expect(json.result.tools).toEqual([]);
    expect(json.result.resultType).toBeUndefined();
  });

  test("requires the modern _meta fields once a modern request declares itself", async () => {
    const { res, json } = await post(
      rpc("tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": MCP_MODERN_VERSION } }),
    );
    expect(res.status).toBe(400);
    expect(json.error?.code).toBe(-32602);
  });

  test("names the versions it speaks when asked for one it does not", async () => {
    const { res, json } = await post(
      rpc("tools/list", { _meta: { ...meta, "io.modelcontextprotocol/protocolVersion": "2030-01-01" } }),
    );
    expect(res.status).toBe(400);
    expect(json.error?.code).toBe(-32022);
    expect(json.error?.data).toEqual({
      requested: "2030-01-01",
      supported: [MCP_MODERN_VERSION, MCP_LEGACY_VERSION, MCP_LEGACY_PRIOR_VERSION],
    });
  });
});

describe("McpRouter header mirroring", () => {
  test("rejects a header that contradicts the body", async () => {
    const { res, json } = await post(rpc("tools/list", { _meta: meta }), { headers: { "Mcp-Method": "tools/call" } });
    expect(res.status).toBe(400);
    expect(json.error?.code).toBe(-32020);
  });

  test("accepts a matching header and refuses one that was left out", async () => {
    const matched = await post(rpc("tools/list", { _meta: meta }), { headers: mirrored("tools/list") });
    expect(matched.res.status).toBe(200);
    const absent = await post(rpc("tools/list", { _meta: meta }));
    expect(absent.res.status).toBe(400);
    expect(absent.json.error?.code).toBe(-32020);
    expect(absent.json.error?.message).toContain("mcp-protocol-version");
  });

  test("compares a base64 sentinel by its decoded value", async () => {
    const encoded = `=?base64?${Buffer.from("한글도구", "utf8").toString("base64")}?=`;
    const { res, json } = await post(rpc("tools/call", { name: "한글도구", _meta: meta }), {
      headers: mirrored("tools/call", encoded),
    });
    // Past the header check, so the failure is the unknown tool rather than a mismatch.
    expect(res.status).toBe(200);
    expect(json.error?.code).toBe(-32602);
    expect(json.error?.message).toContain("Unknown tool");
  });
});

describe("McpRouter methods", () => {
  test("returns empty catalogues when nothing opted in", async () => {
    for (const [method, key] of [
      ["tools/list", "tools"],
      ["resources/list", "resources"],
      ["resources/templates/list", "resourceTemplates"],
      ["prompts/list", "prompts"],
    ] as const) {
      const { json } = await post(rpc(method));
      expect(json.result[key]).toEqual([]);
    }
  });

  test("answers an unimplemented method with 404 for a modern client and 200 for a legacy one", async () => {
    const modern = await post(rpc("sampling/createMessage", { _meta: meta }), {
      headers: mirrored("sampling/createMessage"),
    });
    expect(modern.res.status).toBe(404);
    expect(modern.json.error?.code).toBe(-32601);
    const legacy = await post(rpc("sampling/createMessage"));
    expect(legacy.res.status).toBe(200);
    expect(legacy.json.error?.code).toBe(-32601);
    expect(legacy.json.error?.message).toContain(MCP_MODERN_VERSION);
  });

  test("keeps a tool-level failure at HTTP 200 inside the JSON-RPC error", async () => {
    const { res, json } = await post(rpc("tools/call", { name: "nope" }));
    expect(res.status).toBe(200);
    expect(json.error?.code).toBe(-32602);
  });

  test("refuses an unadvertised resource uri", async () => {
    const { json } = await post(rpc("resources/read", { uri: "akan://user/1" }));
    expect(json.error?.code).toBe(-32602);
  });
});

describe("McpRouter rate limit", () => {
  const call = (id: number) => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: "nothing", arguments: {} },
  });

  const bearer = (sid: string) => ({
    headers: {
      Authorization: `Bearer x.${Buffer.from(JSON.stringify({ sid })).toString("base64url")}.y`,
    },
  });

  test("answers the call past the budget with 429, a JSON-RPC error and Retry-After, per verified caller", async () => {
    const handlers = routes({ rateLimit: { calls: 2, windowMs: 60_000 }, auth: { verify: () => ({}) } })["/mcp"];
    for (const id of [1, 2]) {
      const { res, json } = await post(call(id), bearer("a"), handlers);
      expect(res.status).toBe(200);
      expect(json.error?.message).toContain("Unknown tool");
    }
    const third = await post(call(3), bearer("a"), handlers);
    expect(third.res.status).toBe(429);
    expect(third.res.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(third.json.error?.code).toBe(-32010);
    expect(third.json.error?.data).toEqual({ code: "tooManyRequests" });
    expect(third.json.error?.message).toContain("2 calls per 60s");
    expect((await post(call(4), bearer("b"), handlers)).res.status).toBe(200);
  });

  test("shares one budget among tokens no verifier vouched for", async () => {
    const handlers = routes({ rateLimit: { calls: 2, windowMs: 60_000 } })["/mcp"];
    for (const sid of ["a", "b"]) expect((await post(call(1), bearer(sid), handlers)).res.status).toBe(200);
    expect((await post(call(3), bearer("c"), handlers)).res.status).toBe(429);
  });

  test("counts every listing against the caller's budget", async () => {
    const handlers = routes({ rateLimit: { calls: 4, windowMs: 60_000 } })["/mcp"];
    for (const method of ["tools/list", "resources/list", "resources/templates/list", "prompts/list"])
      expect((await post(rpc(method), {}, handlers)).res.status).toBe(200);
    for (const method of ["tools/list", "prompts/list"]) {
      const { res, json } = await post(rpc(method), {}, handlers);
      expect(res.status).toBe(429);
      expect(json.error?.code).toBe(-32010);
    }
  });

  test("is on by default and can be turned off", async () => {
    const off = routes({ rateLimit: false })["/mcp"];
    for (let id = 0; id < 130; id += 1) expect((await post(call(id), {}, off)).res.status).toBe(200);
    const on = routes()["/mcp"];
    let limited = 0;
    for (let id = 0; id < 130; id += 1) if ((await post(call(id), {}, on)).res.status === 429) limited += 1;
    expect(limited).toBe(10);
  });
});

describe("McpRouter shelves", () => {
  const shelves = { runner: { endpoints: ["echoTitle"], instructions: "Runner tools." } };
  const oauth = { resource: "https://app.example.com/mcp", authorizationServers: ["https://auth.example.com"] };
  const token = (aud: string) => `Bearer x.${Buffer.from(JSON.stringify({ aud, sub: "u1" })).toString("base64url")}.y`;
  const shelfPost = (handlers: Routes[string], authorization?: string) =>
    handlers.POST(
      new Request("http://127.0.0.1:8080/mcp/runner", {
        method: "POST",
        body: JSON.stringify(rpc("tools/list")),
        headers: { "Content-Type": "application/json", ...(authorization ? { authorization } : {}) },
      }),
    );
  const metadataOf = async (table: Routes, path: string) =>
    (await (await table[path].GET(new Request(`http://127.0.0.1:8080${path}`))).json()) as Record<string, unknown>;

  test("mounts each shelf beside the root, and nothing for a name it was not given", () => {
    const table = routes({ shelves });
    expect(Object.keys(table).sort((a, b) => a.localeCompare(b))).toEqual([
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-protected-resource/mcp/runner",
      "/mcp",
      "/mcp/runner",
    ]);
    expect(Object.keys(routes()).sort((a, b) => a.localeCompare(b))).toEqual([
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
      "/mcp",
    ]);
  });

  test("serves each shelf as its own protected resource, leaving the root's metadata as it was", async () => {
    const table = routes({ shelves, auth: oauth });
    expect(await metadataOf(table, "/.well-known/oauth-protected-resource/mcp/runner")).toEqual({
      resource: "https://app.example.com/mcp/runner",
      authorization_servers: ["https://auth.example.com"],
      bearer_methods_supported: ["header"],
    });
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"])
      expect((await metadataOf(table, path)).resource).toBe("https://app.example.com/mcp");
    const challenge = await shelfPost(table["/mcp/runner"]);
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get("WWW-Authenticate")).toContain(
      'resource_metadata="https://app.example.com/.well-known/oauth-protected-resource/mcp/runner"',
    );
  });

  test("takes a token for the shelf or for the root, and refuses one for another shelf", async () => {
    const table = routes({ shelves: { ...shelves, desk: { endpoints: ["echoTitle"] } }, auth: oauth });
    const runner = table["/mcp/runner"];
    expect((await shelfPost(runner, token("https://app.example.com/mcp/runner"))).status).toBe(200);
    expect((await shelfPost(runner, token("https://app.example.com/mcp"))).status).toBe(200);
    expect((await shelfPost(runner, token("https://app.example.com/mcp/desk"))).status).toBe(401);
    expect((await shelfPost(runner, token("https://other.example.com/mcp"))).status).toBe(401);
    const root = await post(
      rpc("tools/list"),
      { headers: { authorization: token("https://app.example.com/mcp/runner") } },
      table["/mcp"],
    );
    expect(root.res.status).toBe(401);
  });

  test("refuses at construction a shelf name that is no path segment, or a shelf with no endpoints", () => {
    for (const name of ["Runner", "run/ner", "1runner", "", "a".repeat(33)]) {
      const thrown = (() => {
        try {
          routes({ shelves: { [name]: { endpoints: ["echoTitle"] } } });
        } catch (error) {
          return error;
        }
      })();
      expect(AkanError.is(thrown, "invalidConfig")).toBe(true);
    }
    expect(() => routes({ shelves: { runner: { endpoints: [] } } })).toThrow("lists no endpoints");
  });
});

describe("McpRouter auth.resolve", () => {
  const fixed = { resource: "https://app.example.com/mcp", authorizationServers: ["https://app.example.com"] };
  const tenants = ["acme.example.net", "globex.example.net"];
  const token = (aud: string) => `Bearer x.${Buffer.from(JSON.stringify({ aud, sub: "u1" })).toString("base64url")}.y`;
  const named: string[] = [];
  const resolve = async (req: Request) => {
    const host = req.headers.get("host") ?? "";
    named.push(host);
    return tenants.includes(host)
      ? { resource: `https://${host}/mcp`, authorizationServers: [`https://${host}`] }
      : null;
  };
  const table = () =>
    routes({ shelves: { runner: { endpoints: ["echoTitle"] } }, auth: { ...fixed, resolve } }) as Routes;
  const send = (path: string, host: string, headers: Record<string, string> = {}) =>
    table()[path].POST(
      new Request(`http://internal-child${path}`, {
        method: "POST",
        body: JSON.stringify(rpc("tools/list")),
        headers: { "Content-Type": "application/json", host, ...headers },
      }),
    );

  test("serves the root and a shelf as each host's own resource, resolving once a request", async () => {
    for (const host of tenants)
      for (const path of ["/mcp", "/mcp/runner"]) {
        const wellKnown = `/.well-known/oauth-protected-resource${path}`;
        const document = await table()[wellKnown].GET(
          new Request(`http://internal-child${wellKnown}`, { headers: { host } }),
        );
        expect(await document.json()).toMatchObject({
          resource: `https://${host}${path}`,
          authorization_servers: [`https://${host}`],
        });
        const challenge = await send(path, host);
        expect(challenge.status).toBe(401);
        expect(challenge.headers.get("WWW-Authenticate")).toContain(`resource_metadata="https://${host}${wellKnown}"`);
        named.length = 0;
        expect(
          (await send(path, host, { origin: `https://${host}`, authorization: token(`https://${host}/mcp`) })).status,
        ).toBe(200);
        expect(named).toEqual([host]);
      }
  });

  test("takes a shelf's token, its root's and the fixed resource's, and no other host's", async () => {
    const [acme, globex] = tenants;
    for (const aud of [`https://${acme}/mcp/runner`, `https://${acme}/mcp`, fixed.resource, `${fixed.resource}/runner`])
      expect((await send("/mcp/runner", acme, { authorization: token(aud) })).status).toBe(200);
    for (const path of ["/mcp", "/mcp/runner"]) {
      expect((await send(path, acme, { authorization: token(fixed.resource) })).status).toBe(200);
      for (const aud of [`https://${globex}/mcp`, `https://${globex}/mcp/runner`])
        expect((await send(path, acme, { authorization: token(aud) })).status).toBe(401);
    }
    expect((await send("/mcp", acme, { authorization: token(`https://${acme}/mcp/runner`) })).status).toBe(401);
  });

  test("lets a page of the named host through, and no page of another tenant, the fixed host or a rebound one", async () => {
    const [acme, globex] = tenants;
    const authorization = token(fixed.resource);
    const own = await send("/mcp", acme, { authorization, origin: `https://${acme}` });
    expect(own.status).toBe(200);
    expect(own.headers.get("access-control-allow-origin")).toBe(`https://${acme}`);
    for (const origin of [`https://${globex}`, "https://app.example.com"])
      expect((await send("/mcp", acme, { authorization, origin })).status).toBe(403);
    const rebound = await send("/mcp", "rebound.example.net", { authorization, origin: "https://rebound.example.net" });
    expect(rebound.status).toBe(403);
  });

  test("answers 503 on every verb of a path while the resolver fails", async () => {
    const broken = routes({ auth: { ...fixed, resolve: () => Promise.reject(new Error("database down")) } })["/mcp"];
    for (const method of ["POST", "GET", "DELETE", "OPTIONS"] as const) {
      const handler = (broken as unknown as Record<string, (req: Request) => Promise<Response>>)[method];
      expect((await handler(new Request("http://internal-child/mcp", { method }))).status).toBe(503);
    }
  });
});

describe("McpRouter search", () => {
  const search = { listed: [] };
  const findTools = (id: number) => ({
    ...rpc("tools/call", { name: "findTools", arguments: { query: "ticket" } }),
    id,
  });

  test("declares list changes only when search is on, and lists the two meta tools read-only", async () => {
    const init = rpc("initialize", { protocolVersion: MCP_LEGACY_VERSION, capabilities: {} });
    expect((await post(init)).json.result.capabilities.tools).toBeUndefined();
    const handlers = routes({ search })["/mcp"];
    expect((await post(init, {}, handlers)).json.result.capabilities.tools).toEqual({ listChanged: true });
    const listed = (await post(rpc("tools/list"), {}, handlers)).json.result.tools;
    expect(listed.map((tool: { name: string }) => tool.name)).toEqual(["findTools", "readTool"]);
    for (const tool of listed) expect(tool.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
  });

  test("speaks the revision whose listing may not grow only when told to, and then declares no list changes", async () => {
    const list = rpc("tools/list", { _meta: meta });
    const headers = mirrored("tools/list");
    expect((await post(list, { headers })).json.result.ttlMs).toBe(300_000);
    expect((await post(list, { headers }, routes({ search })["/mcp"])).json.error?.code).toBe(-32022);
    const told = routes({ search, modern: true })["/mcp"];
    const discover = rpc("server/discover", { _meta: meta });
    const { capabilities } = (await post(discover, { headers: mirrored("server/discover") }, told)).json.result;
    expect(capabilities.tools).toEqual({});
    const searched = (await post(list, { headers }, told)).json.result;
    expect(searched.ttlMs).toBe(300_000);
    expect(searched.tools.map((tool: { name: string }) => tool.name)).toEqual(["findTools", "readTool"]);
  });

  test("counts findTools and readTool against the caller's budget", async () => {
    const handlers = routes({ search, rateLimit: { calls: 2, windowMs: 60_000 } })["/mcp"];
    expect((await post(findTools(1), {}, handlers)).res.status).toBe(200);
    expect(
      (await post(rpc("tools/call", { name: "readTool", arguments: { name: "x" } }), {}, handlers)).res.status,
    ).toBe(200);
    const third = await post(findTools(3), {}, handlers);
    expect(third.res.status).toBe(429);
    expect(third.json.error?.data).toEqual({ code: "tooManyRequests" });
  });

  test("leaves the names findTools and readTool to the endpoints when search is off", async () => {
    const { json } = await post(findTools(1));
    expect(json.error?.message).toBe("Unknown tool: findTools.");
  });
});

describe("McpRouter start report", () => {
  const reportOf = (router: McpRouter) => {
    const records: LogRecord[] = [];
    const stop = Logger.addSink(({ record }) => void records.push(record));
    try {
      router.report();
    } finally {
      stop();
    }
    expect([...new Set(records.map(({ name }) => name))]).toEqual(["McpRouter"]);
    return records.map(({ level, message }) => `${level} ${message}`);
  };

  test("tells the catalogue first, then the options that leave a client worse off", () => {
    expect(reportOf(routerOf())).toEqual([
      "debug MCP catalogue: tools=0 resourceTemplates=0 · listing 0B",
      "debug MCP rate limit: 120 calls / 60s, 8 in flight, per caller",
      "warn MCP is enabled but published nothing. Every candidate was refused; see the reasons below.",
    ]);
    expect(
      reportOf(routerOf({ readOnly: true, rateLimit: false, outputSchema: "none", legacyTextBlock: false })),
    ).toEqual([
      "debug MCP catalogue: tools=0 resourceTemplates=0 (read-only deployment) · listing 0B",
      "warn MCP rate limit is off: an authenticated agent may call tools as fast as it likes.",
      expect.stringMatching(/^warn `outputSchema: "none"` keeps the text block on/),
      expect.stringMatching(/^warn MCP is enabled but published nothing/),
    ]);
  });

  test("names the eight signals that cost a listing most, and warns about a listing past a megabyte", () => {
    const router = routerOf();
    const bySignal = Array.from({ length: 10 }, (_, idx) => ({ refName: `s${idx}`, entries: idx, bytes: 500 * idx }));
    Object.defineProperty(router.document, "listingCost", { value: { bytes: 1_100 * 1024, bySignal } });
    const lines = reportOf(router);
    expect(lines[0]).toEndWith("listing 1100KB");
    expect(lines[1]).toBe(
      "debug MCP catalogue cost: s0 0/0B · s1 1/500B · s2 2/1000B · s3 3/1KB · s4 4/2KB · s5 5/2KB · s6 6/3KB · s7 7/3KB · +2 more",
    );
    expect(lines.find((line) => line.startsWith("warn MCP listing is 1100KB"))).toContain("Narrow it with");
  });

  test("a catalogue that cannot be built is a warning at the start, and a failure of the request that needs it", async () => {
    const broken: RouterProps = {
      live: new Proxy(getDefaultLiveRegistry(), {
        get: () => {
          throw new Error("no registry");
        },
      }),
      shelves: { runner: { endpoints: ["nowhere"] } },
    };
    expect(reportOf(routerOf(broken))).toEqual(["warn MCP catalogue could not be built at boot: no registry"]);
    const { json } = await post(rpc("tools/list"), {}, routes(broken)["/mcp"]);
    expect(json.error).toMatchObject({ message: "Internal server error.", data: { code: "internalError" } });
  });
});
