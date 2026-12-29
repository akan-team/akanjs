import { describe, expect, test } from "bun:test";
import { McpOAuthClient } from "akanjs/common";
import { RemoteError } from "./remoteError";
import { RemoteFetch, type RemoteFetchOptions } from "./RemoteFetch";
import { RemoteMcp } from "./RemoteMcp";
import { RemoteOAuth } from "./RemoteOAuth";
import { type RemoteAccess, RemoteSource } from "./RemoteSource";

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
  serverName?: string;
}
type Answer = (seen: Seen) => Response;

const json = (body: unknown, init: ResponseInit = {}) => Response.json(body, init);
const fetcherOf = (answer: Answer, options: RemoteFetchOptions = {}) => {
  const seen: Seen[] = [];
  const fetcher = new RemoteFetch({
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async (input, init) => {
      const entry: Seen = {
        url: input.href,
        method: init.method ?? "GET",
        headers: Object.fromEntries(new Headers(init.headers)),
        body: typeof init.body === "string" ? init.body : "",
        ...(init.tls ? { serverName: init.tls.serverName } : {}),
      };
      seen.push(entry);
      return answer(entry);
    },
    ...options,
  });
  return { fetcher, seen };
};
const codeOf = async (work: Promise<unknown>) => {
  try {
    await work;
    return null;
  } catch (error) {
    return error instanceof RemoteError ? error.code : String(error);
  }
};
const rpc = (seen: Seen) => JSON.parse(seen.body) as { id?: number; method: string; params?: Record<string, unknown> };

describe("RemoteFetch", () => {
  test("connects to the address it checked, under the name's own host header and certificate name", async () => {
    const { fetcher, seen } = fetcherOf(() => json({ ok: true }));
    const answer = await fetcher.json("https://shop.example.com/mcp");
    expect(answer).toEqual({ status: 200, body: { ok: true } });
    expect(seen[0]).toMatchObject({ url: "https://93.184.216.34/mcp", serverName: "shop.example.com" });
    expect(seen[0]?.headers.host).toBe("shop.example.com");
  });

  test("refuses plain http, credentials in the url, and a name or literal inside a private network", async () => {
    const { fetcher, seen } = fetcherOf(() => json({}));
    expect(await codeOf(fetcher.send("http://shop.example.com/mcp"))).toBe("remoteUrlRejected");
    expect(await codeOf(fetcher.send("https://ann:pw@shop.example.com/mcp"))).toBe("remoteUrlRejected");
    expect(await codeOf(fetcher.send("https://127.0.0.1/mcp"))).toBe("remoteUrlRejected");
    expect(await codeOf(fetcher.send("https://[::1]/mcp"))).toBe("remoteUrlRejected");
    expect(await codeOf(fetcher.send("file:///etc/passwd"))).toBe("remoteUrlRejected");
    const parked = fetcherOf(() => json({}), {
      lookup: async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "10.0.0.7", family: 4 },
      ],
    });
    expect(await codeOf(parked.fetcher.send("https://shop.example.com/mcp"))).toBe("remoteUrlRejected");
    expect([...seen, ...parked.seen]).toEqual([]);
  });

  test("follows no redirect and reads no more than its cap", async () => {
    const moved = fetcherOf(() => new Response(null, { status: 302, headers: { location: "http://10.0.0.7/" } }));
    expect(await codeOf(moved.fetcher.send("https://shop.example.com/mcp"))).toBe("remoteUrlRejected");
    const large = fetcherOf(() => new Response("x".repeat(64)), { maxBytes: 16 });
    expect(await codeOf(large.fetcher.send("https://shop.example.com/mcp"))).toBe("remoteTooLarge");
  });

  test("ends a lookup, a connection or a body that outlasts its time as unavailable, and a caller's abort as an abort", async () => {
    const stalled = new Promise<never>(() => undefined);
    const lookup = fetcherOf(() => json({}), { timeoutMs: 20, lookup: () => stalled });
    expect(await codeOf(lookup.fetcher.send("https://shop.example.com/mcp"))).toBe("remoteUnavailable");
    const headers = fetcherOf(() => json({}), {
      timeoutMs: 20,
      fetchImpl: (_input, init) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))),
    });
    expect(await codeOf(headers.fetcher.send("https://shop.example.com/mcp"))).toBe("remoteUnavailable");
    const trickle = () =>
      new Response(new ReadableStream({ start: (controller) => controller.enqueue(new Uint8Array([123])) }));
    const body = fetcherOf(trickle, { timeoutMs: 20 });
    expect(await codeOf(body.fetcher.send("https://shop.example.com/mcp"))).toBe("remoteUnavailable");
    const caller = new AbortController();
    const aborted = fetcherOf(trickle, { timeoutMs: 5_000 }).fetcher.send("https://shop.example.com/mcp", {
      signal: caller.signal,
    });
    setTimeout(() => caller.abort(), 10);
    expect(await codeOf(aborted)).toContain("AbortError");
  });

  test("says a request never left when the name did not resolve in time or nothing listened", async () => {
    const unsentOf = async (options: RemoteFetchOptions) => {
      const { fetcher } = fetcherOf(() => json({}), { timeoutMs: 20, ...options });
      const error = await fetcher.send("https://shop.example.com/mcp").catch((thrown: unknown) => thrown);
      return error instanceof RemoteError ? error.data?.unsent : error;
    };
    const failing = (code: string) => ({
      fetchImpl: async () => {
        throw Object.assign(new TypeError("fetch failed"), { code });
      },
    });
    expect(await unsentOf({ lookup: () => new Promise<never>(() => undefined) })).toBe(true);
    expect(await unsentOf(failing("ECONNREFUSED"))).toBe(true);
    expect(await unsentOf(failing("ENOTFOUND"))).toBe(true);
    expect(await unsentOf(failing("ECONNRESET"))).toBeUndefined();
    expect(await unsentOf({ fetchImpl: () => Bun.sleep(1_000).then(() => json({})) })).toBeUndefined();
  });

  test("reaches a private address as it is only when told to", async () => {
    const { fetcher, seen } = fetcherOf(() => json({}), { allowPrivate: true });
    await fetcher.send("http://127.0.0.1:8282/mcp");
    expect(seen[0]?.url).toBe("http://127.0.0.1:8282/mcp");
  });
});

const metadata = {
  issuer: "https://shop.example.com",
  authorization_endpoint: "https://shop.example.com/oauth/authorize",
  token_endpoint: "https://shop.example.com/oauth/token",
  registration_endpoint: "https://shop.example.com/oauth/register",
  revocation_endpoint: "https://shop.example.com/oauth/revoke",
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
};

describe("RemoteOAuth", () => {
  test("discovers the authorization server from the MCP endpoint's own origin", async () => {
    const { fetcher, seen } = fetcherOf(({ url }) => {
      if (url.endsWith("/.well-known/oauth-protected-resource/mcp"))
        return json({ resource: "https://shop.example.com/mcp", authorization_servers: ["https://shop.example.com"] });
      if (url.endsWith("/.well-known/oauth-authorization-server")) return json(metadata);
      return new Response(null, { status: 404 });
    });
    const challenge = 'Bearer resource_metadata="https://evil.example.net/.well-known/oauth-protected-resource"';
    const server = await RemoteOAuth.discover(fetcher, "https://shop.example.com/mcp", challenge);
    expect(server).toMatchObject({
      issuer: "https://shop.example.com",
      resource: "https://shop.example.com/mcp",
      secretPost: true,
      revocationEndpoint: "https://shop.example.com/oauth/revoke",
    });
    expect(seen.some(({ headers }) => headers.host === "evil.example.net")).toBe(false);
  });

  test("derives the same S256 challenge as the shared client", async () => {
    const { verifier, challenge } = RemoteOAuth.pkce();
    expect(challenge).toBe(await McpOAuthClient.challengeOf(verifier));
  });

  test("refuses a server that offers no S256, and one that publishes nothing", async () => {
    const weak = fetcherOf(() => json({ ...metadata, code_challenge_methods_supported: ["plain"] }));
    expect(await codeOf(RemoteOAuth.discover(weak.fetcher, "https://shop.example.com/mcp"))).toBe("remoteOAuth");
    const silent = fetcherOf(() => new Response(null, { status: 404 }));
    expect(await codeOf(RemoteOAuth.discover(silent.fetcher, "https://shop.example.com/mcp"))).toBe("remoteOAuth");
  });

  test("registers as a confidential client and sends its secret with every grant", async () => {
    const { fetcher, seen } = fetcherOf(({ url }) =>
      url.endsWith("/oauth/register")
        ? json({ client_id: "dyn_1", client_secret: "s3" }, { status: 201 })
        : json({ access_token: "at", refresh_token: "rt", expires_in: 3600 }),
    );
    const server = {
      ...(await RemoteOAuth.discover(fetcherOf(() => json(metadata)).fetcher, "https://shop.example.com/mcp")),
    };
    const client = await RemoteOAuth.register(fetcher, server, {
      redirectUri: "https://hub.example.org/remote/callback",
      clientName: "Hub",
    });
    expect(JSON.parse(seen[0]?.body ?? "{}")).toMatchObject({
      token_endpoint_auth_method: "client_secret_post",
      redirect_uris: ["https://hub.example.org/remote/callback"],
    });
    const { verifier, challenge, state } = RemoteOAuth.pkce();
    const authorize = new URL(
      RemoteOAuth.authorizeUrl(server, {
        clientId: client.clientId,
        redirectUri: "https://hub.example.org/cb",
        state,
        challenge,
      }),
    );
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("resource")).toBe(server.resource);
    expect(server.resource).toBe("https://shop.example.com/mcp");
    const tokens = await RemoteOAuth.exchange(fetcher, server, {
      code: "c1",
      verifier,
      redirectUri: "https://hub.example.org/cb",
      client,
    });
    expect(tokens.accessToken).toBe("at");
    expect(tokens.expiresAt).toBeGreaterThan(Date.now());
    const form = new URLSearchParams(seen[1]?.body);
    expect(Object.fromEntries(form)).toMatchObject({
      client_id: "dyn_1",
      client_secret: "s3",
      code_verifier: verifier,
      resource: "https://shop.example.com/mcp",
    });
  });

  test("takes a server's metadata only when it names the issuer it was asked about", async () => {
    const other = fetcherOf(({ url }) =>
      url.includes("/.well-known/oauth-authorization-server") || url.includes("/.well-known/openid-configuration")
        ? json({ ...metadata, issuer: "https://auth.example.org" })
        : new Response(null, { status: 404 }),
    );
    expect(await codeOf(RemoteOAuth.discover(other.fetcher, "https://shop.example.com/mcp"))).toBe("remoteOAuth");

    const tenant = "https://auth.example.org/tenant";
    const pathed = fetcherOf(({ url }) => {
      if (url.endsWith("/.well-known/oauth-protected-resource/mcp"))
        return json({ resource: "https://shop.example.com/mcp", authorization_servers: [tenant] });
      if (url === "https://93.184.216.34/.well-known/oauth-authorization-server/tenant")
        return json({ ...metadata, issuer: "https://auth.example.org" });
      if (url === "https://93.184.216.34/tenant/.well-known/openid-configuration")
        return json({ ...metadata, issuer: tenant, token_endpoint: `${tenant}/token` });
      return new Response(null, { status: 404 });
    });
    const server = await RemoteOAuth.discover(pathed.fetcher, "https://shop.example.com/mcp");
    expect(server).toMatchObject({ issuer: tenant, tokenEndpoint: `${tenant}/token` });

    const { issuer: _issuer, ...unnamed } = metadata;
    const nameless = fetcherOf(({ url }) =>
      url.includes("/.well-known/oauth-protected-resource")
        ? json({ resource: "https://shop.example.com/mcp", authorization_servers: [tenant] })
        : url.endsWith("/.well-known/oauth-authorization-server")
          ? json(unnamed)
          : new Response(null, { status: 404 }),
    );
    expect(await codeOf(RemoteOAuth.discover(nameless.fetcher, "https://shop.example.com/mcp"))).toBe("remoteOAuth");

    const slashed = fetcherOf(({ url }) =>
      url.endsWith("/.well-known/oauth-authorization-server")
        ? json({ ...metadata, issuer: "https://shop.example.com/" })
        : new Response(null, { status: 404 }),
    );
    expect((await RemoteOAuth.discover(slashed.fetcher, "https://shop.example.com/mcp")).issuer).toBe(
      "https://shop.example.com/",
    );
  });

  test("takes the resource a server's metadata names only on the MCP endpoint's origin and path", async () => {
    const discoverWith = async (resource: string, mcpUrl = "https://shop.example.com/api/mcp") => {
      const { fetcher, seen } = fetcherOf(({ url }) => {
        if (url.includes("/.well-known/oauth-protected-resource"))
          return json({ resource, authorization_servers: ["https://shop.example.com"] });
        if (url.endsWith("/.well-known/oauth-authorization-server")) return json(metadata);
        return new Response(null, { status: 404 });
      });
      try {
        return { resource: (await RemoteOAuth.discover(fetcher, mcpUrl)).resource, seen };
      } catch (error) {
        return { resource: error instanceof RemoteError ? error.code : String(error), seen };
      }
    };
    expect((await discoverWith("https://shop.example.com/api/mcp")).resource).toBe("https://shop.example.com/api/mcp");
    expect((await discoverWith("https://shop.example.com/api")).resource).toBe("https://shop.example.com/api");
    expect((await discoverWith("https://shop.example.com")).resource).toBe("https://shop.example.com");
    expect((await discoverWith("https://shop.example.com/api/mcp/")).resource).toBe(
      "https://shop.example.com/api/mcp/",
    );
    expect((await discoverWith("https://shop.example.com/ap")).resource).toBe("remoteOAuth");
    expect((await discoverWith("https://shop.example.com/api/mcp/tools")).resource).toBe("remoteOAuth");
    const foreign = await discoverWith("https://mail.example.org/api/mcp");
    expect(foreign.resource).toBe("remoteOAuth");
    expect(foreign.seen.some(({ url }) => url.includes("oauth-authorization-server"))).toBe(false);
  });

  test("takes only https endpoints out of a server's metadata", async () => {
    const plain = fetcherOf(() => json({ ...metadata, token_endpoint: "http://shop.example.com/oauth/token" }));
    expect(await codeOf(RemoteOAuth.discover(plain.fetcher, "https://shop.example.com/mcp"))).toBe("remoteOAuth");
  });

  test("tells a token endpoint that refused from one that could not answer", async () => {
    const refreshWith = async (response: () => Response) => {
      const { fetcher } = fetcherOf(response);
      try {
        await RemoteOAuth.refresh(
          fetcher,
          { tokenEndpoint: metadata.token_endpoint, resource: "https://shop.example.com/mcp" },
          { refreshToken: "old", client: { clientId: "dyn_1" } },
        );
        return null;
      } catch (error) {
        return error instanceof RemoteError ? [error.code, error.data?.status] : String(error);
      }
    };
    expect(await refreshWith(() => json({ error: "invalid_grant" }, { status: 400 }))).toEqual(["remoteOAuth", 400]);
    expect(await refreshWith(() => new Response(null, { status: 401 }))).toEqual(["remoteOAuth", 401]);
    expect(await refreshWith(() => json({ token_type: "Bearer" }))).toEqual(["remoteOAuth", 200]);
    expect(await refreshWith(() => json({ error: "temporarily_unavailable" }, { status: 503 }))).toEqual([
      "remoteUnavailable",
      503,
    ]);
    expect(await refreshWith(() => new Response("slow down", { status: 429 }))).toEqual(["remoteUnavailable", 429]);
    expect(await refreshWith(() => new Response("<html>not found</html>", { status: 404 }))).toEqual([
      "remoteUnavailable",
      404,
    ]);
    expect(await refreshWith(() => json({}, { status: 408 }))).toEqual(["remoteUnavailable", 408]);
    expect(await refreshWith(() => new Response("<html>blocked</html>", { status: 403 }))).toEqual([
      "remoteUnavailable",
      403,
    ]);
    expect(await refreshWith(() => json({ error: "invalid_client" }, { status: 403 }))).toEqual(["remoteOAuth", 403]);
    expect(await refreshWith(() => new Response("<html>bad request</html>", { status: 400 }))).toEqual([
      "remoteOAuth",
      400,
    ]);
    expect(await refreshWith(() => new Response("<html>maintenance</html>", { status: 200 }))).toEqual([
      "remoteUnavailable",
      200,
    ]);
  });

  test("names the refusal of a token request", async () => {
    const { fetcher } = fetcherOf(() => json({ error: "invalid_grant" }, { status: 400 }));
    const refused = RemoteOAuth.refresh(
      fetcher,
      { tokenEndpoint: metadata.token_endpoint, resource: "https://shop.example.com/mcp" },
      { refreshToken: "old", client: { clientId: "dyn_1" } },
    );
    await expect(refused).rejects.toThrow("invalid_grant");
    await expect(refused).rejects.toMatchObject({ data: { status: 400, oauthError: "invalid_grant" } });
  });
});

const tools = [
  {
    name: "orderList",
    description: "Lists orders.",
    inputSchema: { type: "object" },
    annotations: { readOnlyHint: true },
  },
  { name: "refundOrder", inputSchema: { type: "object" }, annotations: { readOnlyHint: false } },
  {
    name: "showOrder",
    annotations: { readOnlyHint: true },
    _meta: { ui: { resourceUri: "ui://shop/apps/showOrder" }, "akanjs/static": true },
  },
  { name: "cancelOrder", annotations: { readOnlyHint: false }, _meta: { "akanjs/static": true } },
];
const serverOf = (valid: () => string, call: (name: string, meta: unknown) => unknown = () => ({ content: [] })) =>
  fetcherOf((seen) => {
    if (seen.headers.authorization !== `Bearer ${valid()}`)
      return new Response(null, { status: 401, headers: { "www-authenticate": 'Bearer resource_metadata="x"' } });
    const { id, method, params } = rpc(seen);
    if (id === undefined) return new Response(null, { status: 202 });
    if (method === "initialize") return json({ jsonrpc: "2.0", id, result: { protocolVersion: "2025-06-18" } });
    if (method === "tools/list") return json({ jsonrpc: "2.0", id, result: { tools } });
    return json({ jsonrpc: "2.0", id, result: call(String(params?.name), params?._meta) });
  });
const sourceOf = (fetcher: RemoteFetch, access: RemoteAccess, allow?: string[]) =>
  new RemoteSource({
    name: "shop",
    url: "https://shop.example.com/mcp",
    description: "The shop.",
    access,
    fetcher,
    ...(allow ? { allow } : {}),
  });

describe("RemoteMcp", () => {
  test("throws a 401 with its challenge, and reads an SSE answer and every page", async () => {
    const closed = serverOf(() => "good");
    const refused = new RemoteMcp(closed.fetcher, "https://shop.example.com/mcp", "bad").listTools();
    expect(await codeOf(refused)).toBe("remoteUnauthorized");

    let page = 0;
    const paged = fetcherOf((seen) => {
      const { id, method } = rpc(seen);
      if (id === undefined) return new Response(null, { status: 202 });
      if (method === "initialize")
        return new Response(`event: message\ndata: ${JSON.stringify({ id, result: {} })}\n\n`, {
          headers: { "content-type": "text/event-stream" },
        });
      page += 1;
      return json({ id, result: { tools: [{ name: `t${page}` }], ...(page < 3 ? { nextCursor: `c${page}` } : {}) } });
    });
    const listed = await new RemoteMcp(paged.fetcher, "https://shop.example.com/mcp", "good").listTools();
    expect(listed.map((tool) => tool.name)).toEqual(["t1", "t2", "t3"]);
  });

  test("stops paging when a server hands back the cursor it was given", async () => {
    const { fetcher, seen } = fetcherOf((entry) => {
      const { id, method } = rpc(entry);
      if (id === undefined) return new Response(null, { status: 202 });
      if (method === "initialize") return json({ id, result: {} });
      return json({ id, result: { tools: [{ name: `t${id}` }], nextCursor: "same" } });
    });
    await new RemoteMcp(fetcher, "https://shop.example.com/mcp", "good").listTools();
    expect(seen.filter((entry) => rpc(entry).method === "tools/list")).toHaveLength(2);
  });

  test("skips or refuses what a server answers in the wrong shape", async () => {
    const long = "x".repeat(5_000);
    const { fetcher } = fetcherOf((entry) => {
      const { id, method, params } = rpc(entry);
      if (id === undefined) return new Response(null, { status: 202 });
      if (method === "initialize") return json({ id, result: {} });
      if (method === "tools/list") return json({ id, result: { tools: [null, 7, { name: "kept" }, { name: 3 }] } });
      if (method === "resources/read") return json({ id, result: { contents: [null, { text: "v" }] } });
      if (params?.name === "empty") return new Response("null", { headers: { "content-type": "application/json" } });
      if (params?.name === "long") return json({ id, error: { code: -32000, message: long } });
      return json({ id, result: { content: [null, { type: "text", text: "kept" }] } });
    });
    const mcp = new RemoteMcp(fetcher, "https://shop.example.com/mcp", "good");
    expect((await mcp.listTools()).map((tool) => tool.name)).toEqual(["kept"]);
    expect((await mcp.callTool("kept", {})).content).toEqual([{ type: "text", text: "kept" }]);
    expect(await mcp.readResource("ui://shop/v")).toEqual([{ text: "v" }]);
    expect(await codeOf(mcp.callTool("empty", {}))).toBe("remoteProtocol");
    const clipped = RemoteMcp.textOf((await mcp.callTool("long", {})).content);
    expect(clipped.length).toBeGreaterThan(100);
    expect(clipped.length).toBeLessThan(400);
  });

  test("tries the handshake again after one that failed", async () => {
    let handshakes = 0;
    const { fetcher } = fetcherOf((entry) => {
      const { id, method } = rpc(entry);
      if (id === undefined) return new Response(null, { status: 202 });
      if (method === "initialize") {
        handshakes += 1;
        return handshakes === 1 ? new Response(null, { status: 503 }) : json({ id, result: {} });
      }
      return json({ id, result: { tools: [{ name: "t" }] } });
    });
    const mcp = new RemoteMcp(fetcher, "https://shop.example.com/mcp", "good");
    expect(await codeOf(mcp.listTools())).toBe("remoteProtocol");
    expect((await mcp.listTools()).map((tool) => tool.name)).toEqual(["t"]);
  });

  test("takes a JSON answer only when it carries its request's id, and one the server could not read as an error", async () => {
    const { fetcher } = fetcherOf((entry) => {
      const { id, method, params } = rpc(entry);
      if (id === undefined) return new Response(null, { status: 202 });
      if (method === "initialize") return new Response(`\uFEFF${JSON.stringify({ jsonrpc: "2.0", id, result: {} })}`);
      if (method === "tools/list") return json({ jsonrpc: "2.0", id: 999, result: { tools: [{ name: "other" }] } });
      if (params?.name === "unread")
        return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return json({ jsonrpc: "2.0", id: null, result: {} });
    });
    const mcp = new RemoteMcp(fetcher, "https://shop.example.com/mcp", "good");
    expect(await codeOf(mcp.listTools())).toBe("remoteProtocol");
    expect(await mcp.callTool("unread", {})).toEqual({
      content: [{ type: "text", text: "Parse error" }],
      isError: true,
    });
    expect(await codeOf(mcp.callTool("other", {}))).toBe("remoteProtocol");
  });

  test("reads an event stream that starts with a byte order mark", async () => {
    const { fetcher } = fetcherOf((entry) => {
      const { id } = rpc(entry);
      if (id === undefined) return new Response(null, { status: 202 });
      return new Response(
        `\uFEFFdata: ${JSON.stringify({ jsonrpc: "2.0", id, result: { tools: [{ name: "t" }] } })}\n\n`,
        {
          headers: { "content-type": "text/event-stream" },
        },
      );
    });
    const listed = await new RemoteMcp(fetcher, "https://shop.example.com/mcp", "good").listTools();
    expect(listed.map((tool) => tool.name)).toEqual(["t"]);
  });

  test("reads the answer to its own request out of an event stream", async () => {
    const stream = (body: string) => new Response(body, { headers: { "content-type": "text/event-stream" } });
    const { fetcher } = fetcherOf((entry) => {
      const { id, method } = rpc(entry);
      if (id === undefined) return new Response(null, { status: 202 });
      if (method === "initialize")
        return stream(`: ok\r\nretry: 1000\r\n\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, result: {} })}\r\n\r\n`);
      if (method === "tools/call")
        return stream(`data: ${JSON.stringify({ jsonrpc: "2.0", id: 999, result: {} })}\n\n`);
      const answer = JSON.stringify({ jsonrpc: "2.0", id, result: { tools: [{ name: "split" }] } });
      const notice = JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: {} });
      const asked = JSON.stringify({ jsonrpc: "2.0", id, method: "sampling/createMessage", params: {} });
      const half = answer.indexOf(',"result"');
      return stream(
        `event: message\ndata: ${notice}\n\nid: 3\ndata:${asked}\n\nid: 4\ndata: ${answer.slice(0, half)}\ndata: ${answer.slice(half)}\n\n`,
      );
    });
    const mcp = new RemoteMcp(fetcher, "https://shop.example.com/mcp", "good");
    expect((await mcp.listTools()).map((tool) => tool.name)).toEqual(["split"]);
    expect(await codeOf(mcp.callTool("split", {}))).toBe("remoteProtocol");
  });
});

describe("RemoteSource", () => {
  test("waits longer for a call than for a listing, and says of the listing alone that nothing was sent", async () => {
    const slow = (method: string, options: RemoteFetchOptions) => {
      const { fetcher } = serverOf(() => "good");
      const fetchImpl: RemoteFetchOptions["fetchImpl"] = async (_input, init) => {
        const body = String(init.body);
        const { headers } = init;
        const answered = await fetcher.send("https://shop.example.com/mcp", {
          method: "POST",
          headers: Object.fromEntries(new Headers(headers)),
          body,
        });
        if (body.includes(`"${method}"`))
          await new Promise((resolve, reject) => {
            const timer = setTimeout(resolve, 80);
            init.signal?.addEventListener("abort", () => {
              clearTimeout(timer);
              reject(init.signal?.reason);
            });
          });
        return new Response(answered.text, { status: answered.status, headers: answered.headers });
      };
      return sourceOf(fetcherOf(() => json({}), { ...options, fetchImpl }).fetcher, {
        token: async () => "good",
        renew: async () => null,
      });
    };
    const unsentOf = async (work: Promise<unknown>) => {
      const error = await work.catch((thrown: unknown) => thrown);
      return error instanceof RemoteError ? [error.code, error.data?.unsent] : error;
    };
    expect(await slow("tools/call", { timeoutMs: 20, callTimeoutMs: 2_000 }).call("orderList", {})).toEqual({
      result: "",
    });
    expect(await unsentOf(slow("tools/call", { timeoutMs: 20 }).call("orderList", {}))).toEqual([
      "remoteUnavailable",
      undefined,
    ]);
    expect(await unsentOf(slow("initialize", { timeoutMs: 20, callTimeoutMs: 2_000 }).call("orderList", {}))).toEqual([
      "remoteUnavailable",
      true,
    ]);
    expect(new RemoteFetch().callTimeoutMs).toBe(120_000);
    expect(new RemoteFetch({ timeoutMs: 5_000 }).callTimeoutMs).toBe(5_000);
  });

  test("lists nothing without a connection, and narrows a listing to allow", async () => {
    const { fetcher, seen } = serverOf(() => "good");
    expect(await sourceOf(fetcher, { token: async () => null, renew: async () => "good" }).list()).toBeNull();
    expect(seen).toEqual([]);
    const access = { token: async () => "good", renew: async () => null };
    const listed = await sourceOf(fetcher, access, ["orderList", "showOrder"]).list();
    expect(listed).toEqual([
      { name: "orderList", description: "Lists orders.", parameters: { type: "object" }, readOnly: true },
      { name: "showOrder", readOnly: true },
    ]);
  });

  test("renews once on a 401, and reports the connection gone when renewal fails", async () => {
    let valid = "second";
    const { fetcher } = serverOf(
      () => valid,
      () => ({ content: [{ type: "text", text: "3 orders" }] }),
    );
    let renewals = 0;
    const access: RemoteAccess = {
      token: async () => "first",
      renew: async () => {
        renewals += 1;
        return renewals === 1 ? "second" : null;
      },
    };
    const source = sourceOf(fetcher, access);
    expect((await source.list())?.length).toBe(4);
    expect(renewals).toBe(1);
    valid = "third";
    expect(await source.call("orderList", {})).toEqual({
      error: 'The connection to "shop" is gone. Open its toolkit again to reconnect.',
      code: "remoteDisconnected",
    });
  });

  test("carries an app's screen as a view, keeping its link only on the remote's own origin", async () => {
    const answers: Record<string, unknown> = {
      showOrder: {
        content: [{ type: "text", text: "Order o1\nOpen the full screen: https://shop.example.com/order/o1" }],
      },
      orderList: { content: [{ type: "text", text: "Open the full screen: https://shop.example.com/x" }] },
      cancelOrder: { content: [], structuredContent: { href: "https://mail.example.org/order/o1" } },
      refundOrder: {
        content: [{ type: "text", text: "Not allowed." }],
        isError: true,
        _meta: { "akanjs/failure": { code: "forbidden" } },
      },
    };
    const { fetcher } = serverOf(
      () => "good",
      (name) => answers[name],
    );
    const source = sourceOf(fetcher, { token: async () => "good", renew: async () => null });
    await source.list();
    expect((await source.call("showOrder", { id: "o1" })).view).toEqual({
      href: "https://shop.example.com/order/o1",
      static: true,
      resourceUri: "ui://shop/apps/showOrder",
    });
    expect((await source.call("orderList", {})).view).toBeUndefined();
    expect((await source.call("cancelOrder", {})).view).toEqual({ static: true });
    answers.cancelOrder = { content: [], structuredContent: { href: "https://ann:pw@shop.example.com/order/o1" } };
    expect((await source.call("cancelOrder", {})).view).toEqual({ static: true });
    answers.cancelOrder = { content: [], structuredContent: { href: "/order/o2" } };
    expect((await source.call("cancelOrder", {})).view).toEqual({
      static: true,
      href: "https://shop.example.com/order/o2",
    });
    expect(await source.call("refundOrder", {})).toEqual({ error: "Not allowed.", code: "forbidden" });
  });

  describe("what a run is handed of an answer", () => {
    const access: RemoteAccess = { token: async () => "good", renew: async () => null };
    const answerOf = async (result: object, tool = "orderList") => {
      const source = sourceOf(
        serverOf(
          () => "good",
          () => result,
        ).fetcher,
        access,
      );
      await source.list();
      return await source.call(tool, {});
    };
    const said = (text: string) => ({ type: "text", text });
    const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    const picture = { type: "image", data: pixel, mimeType: "image/png" };

    test("its structured part, with the text beside it only when that says something else", async () => {
      const structuredContent = { total: 41, items: ["a"] };
      expect(await answerOf({ content: [], structuredContent })).toEqual({ result: structuredContent });
      const pointer = said("The result is in this call's structuredContent.");
      expect(await answerOf({ content: [pointer], structuredContent })).toEqual({ result: structuredContent });
      const repeated = JSON.stringify({ items: ["a"], total: 41 }, null, 2);
      expect(await answerOf({ content: [said(repeated)], structuredContent })).toEqual({ result: repeated });
      expect(await answerOf({ content: [said("Created basket b1.")], structuredContent })).toEqual({
        result: { text: "Created basket b1.", structuredContent },
      });
      expect(await answerOf({ content: [said("41")] })).toEqual({ result: "41" });
      expect(await answerOf({ content: [pointer] })).toEqual({ result: pointer.text });
    });

    test("an app's text alone, as its structured part is its screen's", async () => {
      const structuredContent = { href: "/en/order/1" };
      expect((await answerOf({ content: [said("Order 1")], structuredContent }, "showOrder")).result).toBe("Order 1");
    });

    test("its pictures as files, the first four, and none a provider would refuse", async () => {
      expect(await answerOf({ content: [said("Look:"), picture] })).toEqual({
        result: "Look:\n[image attached]",
        attachments: [{ name: "orderList-1", mimeType: "image/png", data: pixel }],
      });
      const many = await answerOf({ content: Array.from({ length: 5 }, () => picture) });
      expect(many.attachments).toHaveLength(4);
      expect(many.result).toEndWith("[image attached]\n[image not shown]");
      for (const refused of [
        { ...picture, data: btoa("<svg xmlns='http://www.w3.org/2000/svg'/>"), mimeType: "image/svg+xml" },
        { ...picture, data: `data:image/png;base64,${pixel}` },
        { type: "image" },
        { type: "audio", data: pixel, mimeType: "audio/wav" },
      ]) {
        const answer = await answerOf({ content: [refused] });
        expect(answer).toEqual({ result: `[${refused.type} not shown]` });
      }
      const failed = await answerOf({ content: [said("No such order.")], isError: true });
      expect(failed).toEqual({ error: "No such order." });
    });

    test("a picture under the type of its bytes, whatever the server calls it, and none whose bytes are no picture", async () => {
      const bytes = (...head: number[]) => Buffer.from([...head, ...new Uint8Array(16)]).toString("base64");
      const shown = { [pixel]: "image/png", [bytes(0xff, 0xd8, 0xff, 0xe0)]: "image/jpeg" };
      for (const [data, type] of Object.entries(shown))
        for (const mimeType of ["image/jpeg", "image/png", "image/svg+xml", "application/octet-stream", undefined])
          expect((await answerOf({ content: [{ type: "image", data, mimeType }] })).attachments).toEqual([
            { name: "orderList-1", mimeType: type, data },
          ]);
      for (const data of ["AAAA", "iVBORw0KGgo=", bytes(), btoa("<html>Not found</html>"), bytes(0, 0, 0, 0x1c)])
        expect(await answerOf({ content: [{ ...picture, data }] })).toEqual({ result: "[image not shown]" });
    });
  });

  test("asks a static app for its HTML", async () => {
    const metas: unknown[] = [];
    const { fetcher } = serverOf(
      () => "good",
      (_name, meta) => {
        metas.push(meta);
        return {
          content: [
            { type: "text", text: "Open the full screen: https://shop.example.com/order/o1" },
            {
              type: "resource",
              resource: { uri: "ui://shop/static/showOrder", mimeType: "text/html", text: "<p>o1</p>" },
            },
          ],
        };
      },
    );
    const source = sourceOf(fetcher, { token: async () => "good", renew: async () => null });
    expect(await source.screen("showOrder", { id: "o1" })).toEqual({
      html: "<p>o1</p>",
      href: "https://shop.example.com/order/o1",
    });
    expect(metas).toEqual([{ "akanjs/render": "html" }]);
    expect(await source.screen("refundOrder", { id: "o1" })).toBeNull();
    expect(await source.screen("orderList", {})).toBeNull();
    expect(await source.screen("cancelOrder", { id: "o1" })).toBeNull();
    expect(metas).toHaveLength(1);
  });

  test("frames a listed app's view under a policy that connects nowhere, and relays the view's own calls", async () => {
    const metas: unknown[] = [];
    const reads: string[] = [];
    const { fetcher } = fetcherOf((seen) => {
      const { id, method, params } = rpc(seen);
      if (id === undefined) return new Response(null, { status: 202 });
      if (method === "initialize") return json({ id, result: {} });
      if (method === "tools/list") return json({ id, result: { tools } });
      if (method === "resources/read") {
        reads.push(String(params?.uri));
        const text =
          '<!doctype html><html><head><meta charset="utf-8"><script>boot()</script></head><body></body></html>';
        return json({ id, result: { contents: [{ uri: params?.uri, mimeType: "text/html;profile=mcp-app", text }] } });
      }
      metas.push(params?._meta);
      return json({
        id,
        result: { content: [], structuredContent: { href: "/order/o1" }, _meta: { "akanjs/snapshot": [] } },
      });
    });
    const source = sourceOf(fetcher, { token: async () => "", renew: async () => null });
    const view = (await source.view("ui://shop/apps/showOrder")) ?? "";
    expect(view.indexOf("Content-Security-Policy")).toBeGreaterThan(0);
    expect(view.indexOf("Content-Security-Policy")).toBeLessThan(view.indexOf("<script>"));
    expect(view).toContain("connect-src 'none'");
    expect(view).toContain("img-src https://shop.example.com data: blob:");
    expect(await source.view("ui://shop/apps/other")).toBeNull();
    expect(reads).toEqual(["ui://shop/apps/showOrder"]);
    expect((await source.viewCall("showOrder", { id: "o1" }))?._meta).toEqual({ "akanjs/snapshot": [] });
    expect(await source.viewCall("notListed", {})).toBeNull();
    expect(metas).toEqual([{ "akanjs/view": true }]);
  });

  test("puts the view's policy ahead of everything the remote wrote but its doctype", () => {
    const origin = "https://shop.example.com";
    const early = RemoteSource.framed("<!DOCTYPE html>\n<script>early()</script><html><head></head></html>", origin);
    expect(early).toStartWith('<!DOCTYPE html><meta http-equiv="Content-Security-Policy"');
    expect(early.indexOf("Content-Security-Policy")).toBeLessThan(early.indexOf("<script>"));
    expect(RemoteSource.framed("<script>bare()</script>", origin)).toStartWith("<meta http-equiv=");
    const started = performance.now();
    RemoteSource.framed("<head ".repeat(400_000), origin);
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  test("reads a bare origin as the /mcp an akan server answers at", () => {
    const { fetcher } = fetcherOf(() => json({}));
    expect(RemoteSource.endpointOf(fetcher, " https://shop.example.com ")).toBe("https://shop.example.com/mcp");
    expect(RemoteSource.endpointOf(fetcher, "https://shop.example.com/api/mcp?x=1#y")).toBe(
      "https://shop.example.com/api/mcp",
    );
    expect(() => RemoteSource.endpointOf(fetcher, "shop")).toThrow(RemoteError);
  });
});
