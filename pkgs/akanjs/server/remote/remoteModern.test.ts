import { describe, expect, spyOn, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { isRecord, Logger } from "akanjs/common";
import schema from "../mcp/mcpSchema.2026-07-28.fixture.json";
import { RemoteError } from "./remoteError";
import { RemoteFetch } from "./RemoteFetch";
import { RemoteMcp } from "./RemoteMcp";
import { RemoteMcpHeaders } from "./RemoteMcpHeaders";
import { RemoteSource } from "./RemoteSource";

interface Asked {
  id?: number;
  method: string;
  params?: Record<string, unknown>;
}
type Answer = (asked: Asked, headers: Headers) => Response;

const url = "https://shop.example.com/mcp";
const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false }).addSchema(schema, "mcp");
const requests: Record<string, string> = {
  "server/discover": "DiscoverRequest",
  "tools/list": "ListToolsRequest",
  "tools/call": "CallToolRequest",
  "resources/read": "ReadResourceRequest",
};
const refusalOf = (id: unknown, code: number, message: string, data?: unknown, status = 400) =>
  Response.json({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), error: { code, message, data } }, { status });
const resultOf = (id: unknown, result: object) =>
  Response.json({ jsonrpc: "2.0", id, result: { resultType: "complete", ...result } });
const listed = { ttlMs: 0, cacheScope: "private" };

/** A server of `2026-07-28` alone: a request the specification's schema or its header rules refuse gets a 400. */
const modernOf = (answer: Answer, versions = ["2026-07-28"]) => {
  const seen: { method: string; headers: Headers; body: Asked }[] = [];
  const fetchImpl = async (_input: URL, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Asked;
    const headers = new Headers(init.headers);
    seen.push({ method: body.method, headers, body });
    const meta = body.params?._meta as Record<string, unknown> | undefined;
    const version = meta?.["io.modelcontextprotocol/protocolVersion"];
    if (version === undefined) return refusalOf(body.id, -32602, "Missing required _meta fields");
    if (!versions.includes(String(version)))
      return refusalOf(body.id, -32022, "Unsupported protocol version", { supported: versions, requested: version });
    if (!ajv.validate(`mcp#/$defs/${requests[body.method]}`, body)) return refusalOf(body.id, -32602, ajv.errorsText());
    const named = body.params?.name ?? body.params?.uri;
    const mirrored = { "mcp-protocol-version": version, "mcp-method": body.method, "mcp-name": named };
    for (const [header, value] of Object.entries(mirrored))
      if (value !== undefined && RemoteMcpHeaders.encode(String(value)) !== headers.get(header))
        return refusalOf(body.id, -32020, `Header mismatch: ${header}`);
    if (body.method === "server/discover")
      return resultOf(body.id, { supportedVersions: versions, capabilities: { tools: {} }, ...listed });
    return answer(body, headers);
  };
  const fetcher = new RemoteFetch({ lookup: async () => [{ address: "93.184.216.34", family: 4 }], fetchImpl });
  return { fetcher, seen, methods: () => seen.map(({ method }) => method) };
};
const failureOf = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  return error instanceof RemoteError ? { code: error.code, message: error.message, data: error.data } : error;
};
const tool = (name: string, inputSchema: object = { type: "object" }) => ({ name, inputSchema });

describe("RemoteMcp with a server of 2026-07-28 alone", () => {
  test("lists, calls and reads, each request naming its revision in `_meta` and in headers", async () => {
    const { fetcher, seen, methods } = modernOf(({ id, method, params }) => {
      if (method === "tools/list")
        return params?.cursor
          ? resultOf(id, { tools: [tool("주문")], ...listed })
          : resultOf(id, { tools: [tool("orderList")], nextCursor: "2", ...listed });
      if (method === "resources/read")
        return resultOf(id, { contents: [{ uri: String(params?.uri), text: "v" }], ...listed });
      return resultOf(id, { content: [{ type: "text", text: String(params?.name) }] });
    });
    const mcp = new RemoteMcp(fetcher, url, "good", { clientName: "shop front" });
    expect((await mcp.listTools()).map(({ name }) => name)).toEqual(["orderList", "주문"]);
    expect(RemoteMcp.textOf((await mcp.callTool("주문", { a: 1 }, { "akanjs/view": true })).content)).toBe("주문");
    expect(await mcp.readResource("ui://shop/v")).toEqual([{ uri: "ui://shop/v", text: "v" }]);
    expect(methods()).toEqual([
      "initialize",
      "server/discover",
      "tools/list",
      "tools/list",
      "tools/call",
      "resources/read",
    ]);
    const call = seen[4];
    expect(call?.body.params?._meta).toEqual({
      "akanjs/view": true,
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { name: "shop front", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": {
        extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
      },
    });
    expect(call?.headers.get("authorization")).toBe("Bearer good");
    expect(call?.headers.get("mcp-name")).toBe("=?base64?7KO866y4?=");
  });

  test("is one remote of a run like any other", async () => {
    const { fetcher } = modernOf(({ id, method }) =>
      method === "tools/list"
        ? resultOf(id, { tools: [{ ...tool("orderList"), annotations: { readOnlyHint: true } }], ...listed })
        : resultOf(id, { content: [], structuredContent: { count: 3 } }),
    );
    const access = { token: async () => "good", renew: async () => null };
    const source = new RemoteSource({ name: "shop", url, description: "The shop.", access, fetcher });
    expect(await source.list()).toEqual([{ name: "orderList", parameters: { type: "object" }, readOnly: true }]);
    expect(await source.call("orderList", {})).toEqual({ result: { count: 3 } });
  });

  test("repeats a marked argument in its header, and leaves out a tool whose marks break the rules", async () => {
    const region = { type: "string", "x-mcp-header": "Region" };
    const { fetcher, seen } = modernOf(({ id, method }) =>
      method === "tools/list"
        ? resultOf(id, {
            tools: [
              tool("query", { type: "object", properties: { region, sql: { type: "string" } } }),
              tool("broken", { type: "object", properties: { regions: { type: "array", items: region } } }),
            ],
            ...listed,
          })
        : resultOf(id, { content: [] }),
    );
    const mcp = new RemoteMcp(fetcher, url, "good");
    expect((await mcp.listTools()).map(({ name }) => name)).toEqual(["query"]);
    await mcp.callTool("query", { region: "us-west1", sql: "select 1" });
    await mcp.callTool("query", { region: null, sql: "select 1" });
    expect(seen.slice(-2).map(({ headers }) => headers.get("mcp-param-region"))).toEqual(["us-west1", null]);
  });

  test("says in one line which tools of a listing it left out", async () => {
    const broken = Array.from({ length: 1000 }, (_, at) => tool(`broken${at}`, { "x-mcp-header": "A" }));
    const { fetcher } = modernOf(({ id }) => resultOf(id, { tools: [...broken, tool("whole")], ...listed }));
    const warn = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    try {
      expect((await new RemoteMcp(fetcher, url, "good").listTools()).map(({ name }) => name)).toEqual(["whole"]);
      expect(warn.mock.calls.map(([line]) => line)).toEqual([
        'Left out tools of a remote, their x-mcp-header marks broken or too many: "broken0", "broken1", "broken2", "broken3", "broken4" and 995 more.',
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  test("lists again and calls once more when a call is refused for a mark it had not read", async () => {
    let ran = 0;
    let lists = true;
    const marked = tool("query", { type: "object", properties: { id: { type: "integer", "x-mcp-header": "Id" } } });
    const { fetcher, methods } = modernOf(({ id, method }, headers) => {
      if (method === "tools/list")
        return lists ? resultOf(id, { tools: [marked], ...listed }) : new Response(null, { status: 503 });
      if (headers.get("mcp-param-id") !== "7") return refusalOf(id, -32020, "Header mismatch: Mcp-Param-Id");
      ran += 1;
      return resultOf(id, { content: [{ type: "text", text: "ran" }] });
    });
    const answer = await new RemoteMcp(fetcher, url, "good").callTool("query", { id: 7 });
    expect([RemoteMcp.textOf(answer.content), ran]).toEqual(["ran", 1]);
    expect(methods().slice(2)).toEqual(["tools/call", "tools/list", "tools/call"]);
    lists = false;
    const unlisted = await failureOf(new RemoteMcp(fetcher, url, "good").callTool("query", { id: 7 }));
    expect(unlisted).toMatchObject({ code: "remoteProtocol", data: { unsent: true } });
  });

  test("takes a finished result alone, and says which revision a newer server speaks", async () => {
    const asking = modernOf(({ id }) => resultOf(id, { resultType: "input_required", inputRequests: {} }));
    expect(await failureOf(new RemoteMcp(asking.fetcher, url, "good").callTool("query", {}))).toMatchObject({
      code: "remoteProtocol",
      message: 'The remote server answered with "input_required", which this app does not take.',
    });
    const newer = modernOf(({ id }) => resultOf(id, {}), ["2027-01-15"]);
    expect(await failureOf(new RemoteMcp(newer.fetcher, url, "good").listTools())).toMatchObject({
      code: "remoteProtocol",
      message: "The remote server speaks MCP 2027-01-15 alone, which this app does not.",
    });
  });

  test("hands on the sign-in a server asks for once the request is in its own revision", async () => {
    const fetchImpl = async (_input: URL, init: RequestInit) => {
      const { id, method } = JSON.parse(String(init.body)) as Asked;
      if (method === "initialize") return refusalOf(id, -32602, "Missing required _meta fields");
      return new Response(null, { status: 401, headers: { "www-authenticate": 'Bearer resource_metadata="x"' } });
    };
    const fetcher = new RemoteFetch({ lookup: async () => [{ address: "93.184.216.34", family: 4 }], fetchImpl });
    expect(await failureOf(new RemoteMcp(fetcher, url, null).listTools())).toMatchObject({
      code: "remoteUnauthorized",
      data: { challenge: 'Bearer resource_metadata="x"' },
    });
  });
});

describe("RemoteMcp with a server that has a handshake", () => {
  const handshakeOf = (initialize: (id: unknown) => Response) => {
    const seen: string[] = [];
    const fetchImpl = async (_input: URL, init: RequestInit) => {
      const { id, method } = JSON.parse(String(init.body)) as Asked;
      const headers = new Headers(init.headers);
      seen.push(`${method} ${headers.get("mcp-protocol-version")}${headers.has("mcp-method") ? " mirrored" : ""}`);
      if (method === "initialize") return initialize(id);
      if (id === undefined) return new Response(null, { status: 202 });
      if (method === "tools/list") return Response.json({ jsonrpc: "2.0", id, result: { tools: [tool("t")] } });
      return refusalOf(id, -32601, "Method not found", undefined, 200);
    };
    const fetcher = new RemoteFetch({ lookup: async () => [{ address: "93.184.216.34", family: 4 }], fetchImpl });
    return { mcp: new RemoteMcp(fetcher, url, "good"), seen };
  };
  const answering = (protocolVersion: unknown) =>
    handshakeOf((id) => Response.json({ jsonrpc: "2.0", id, result: { protocolVersion, capabilities: {} } }));

  test("asks it what it asked before, and names the revision it answered in every later request", async () => {
    const same = answering("2025-06-18");
    await same.mcp.listTools();
    expect(same.seen).toEqual([
      "initialize 2025-06-18",
      "notifications/initialized 2025-06-18",
      "tools/list 2025-06-18",
    ]);
    const other = answering("2025-11-25");
    await other.mcp.listTools();
    expect(other.seen.slice(1)).toEqual(["notifications/initialized 2025-11-25", "tools/list 2025-11-25"]);
    for (const odd of ["2026-07-28", "x\r\ny", 7, undefined]) {
      const { mcp, seen } = answering(odd);
      await mcp.listTools();
      expect(seen.at(-1)).toBe("tools/list 2025-06-18");
    }
  });

  test("keeps the refusal of one that knows no `server/discover` either", async () => {
    const { mcp, seen } = handshakeOf((id) => refusalOf(id, -32000, "The shop is closed.", undefined, 403));
    expect(await failureOf(mcp.listTools())).toMatchObject({ code: "remoteProtocol", message: "The shop is closed." });
    expect(seen).toEqual(["initialize 2025-06-18", "server/discover 2026-07-28 mirrored"]);
  });
});

describe("RemoteMcpHeaders", () => {
  test("encodes what a header cannot carry as it is, by the specification's own examples", () => {
    const examples = {
      "us-west1": "us-west1",
      "Hello, 世界": "=?base64?SGVsbG8sIOS4lueVjA==?=",
      " padded ": "=?base64?IHBhZGRlZCA=?=",
      "line1\nline2": "=?base64?bGluZTEKbGluZTI=?=",
      "=?base64?literal?=": "=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=",
    };
    for (const [value, header] of Object.entries(examples)) expect(RemoteMcpHeaders.encode(value)).toBe(header);
  });

  test("reads a mark at any depth of `properties`, and refuses one the specification does not allow", () => {
    const mark = (name: unknown, type: unknown = "string") => ({ type, "x-mcp-header": name });
    const nested = { properties: { at: { properties: { zone: mark("Zone", ["integer", "null"]) } } } };
    const params = RemoteMcpHeaders.paramsOf(nested);
    expect(params).toEqual([{ name: "Zone", path: ["at", "zone"] }]);
    expect(RemoteMcpHeaders.ofArguments(params ?? [], { at: { zone: -7 } })).toEqual({ "mcp-param-zone": "-7" });
    for (const args of [{}, { at: null }, { at: { zone: null } }, { at: { zone: 2 ** 60 } }])
      expect(RemoteMcpHeaders.ofArguments(params ?? [], args)).toEqual({});
    const unmarked = [undefined, {}, { properties: { "x-mcp-header": mark("Own") } }, { default: mark("Value") }];
    expect(unmarked.map((inputSchema) => RemoteMcpHeaders.paramsOf(inputSchema)?.length)).toEqual([0, 0, 1, 0]);
    const refused = [
      mark("Root"),
      { properties: { a: mark("") } },
      { properties: { a: mark("Two words") } },
      { properties: { a: mark("A\r\nCookie: x") } },
      { properties: { a: mark(7) } },
      { properties: { a: mark("A", "number") } },
      { properties: { a: mark("A", "object") } },
      { properties: { a: mark("A"), b: mark("a") } },
      { properties: { a: { items: mark("A") } } },
      { anyOf: [{ properties: { a: mark("A") } }] },
      { $defs: { a: mark("A") } },
    ];
    expect(refused.map(RemoteMcpHeaders.paramsOf)).toEqual(refused.map(() => null));
  });

  describe("with many marks", () => {
    const mark = (at: number) => ({ type: "string", "x-mcp-header": `H${at}` });
    const beside = (count: number) => ({
      properties: Object.fromEntries(Array.from({ length: count }, (_, at) => [`p${at}`, mark(at)])),
    });
    const nested = (depth: number, isMarked = (_at: number) => true) => {
      let schemaOf: object = {};
      for (let at = depth; at > 0; at -= 1)
        schemaOf = { ...(isMarked(at) ? mark(at) : {}), properties: { [`k${at}`]: schemaOf } };
      return { properties: { root: schemaOf } };
    };
    /** The schema, and how often anything in it was looked into. */
    const counted = (schemaOf: object) => {
      const steps = { num: 0 };
      const watch = (value: unknown): unknown =>
        isRecord(value)
          ? new Proxy(value, {
              get: (target, key) => {
                steps.num += 1;
                return watch(Reflect.get(target, key));
              },
            })
          : value;
      return { schema: watch(schemaOf), steps };
    };

    test("takes as many and as deep as a header list holds, and leaves a tool out past either", () => {
      const { maxMarks, maxDepth } = RemoteMcpHeaders;
      expect(RemoteMcpHeaders.paramsOf(beside(maxMarks))).toHaveLength(maxMarks);
      expect(RemoteMcpHeaders.paramsOf(beside(maxMarks + 1))).toBeNull();
      const deepest = RemoteMcpHeaders.paramsOf(nested(maxDepth, (at) => at === maxDepth));
      expect(deepest?.map(({ path }) => path)).toEqual([
        ["root", ...Array.from({ length: maxDepth - 1 }, (_, at) => `k${at + 1}`)],
      ]);
      expect(RemoteMcpHeaders.paramsOf(nested(maxDepth + 1, (at) => at === maxDepth + 1))).toBeNull();
    });

    test("looks no further into a schema than the mark that leaves the tool out", () => {
      const stepsOf = (schemaOf: object) => {
        const { schema: watched, steps } = counted(schemaOf);
        expect(RemoteMcpHeaders.paramsOf(watched)).toBeNull();
        return steps.num;
      };
      for (const size of [1_000, 10_000]) {
        expect(stepsOf(nested(size))).toBeLessThan(150);
        expect(stepsOf(beside(size))).toBeLessThan(size + 150);
      }
    });
  });

  test("reads a schema nested past what a stack holds", () => {
    const depth = 200_000;
    const deep = JSON.parse(`${'{"not":'.repeat(20)}{"x-mcp-header":"A"}${"}".repeat(20)}`) as object;
    expect(RemoteMcpHeaders.paramsOf(deep)).toBeNull();
    let schemaOf: object = {};
    for (let at = 0; at < depth; at += 1) schemaOf = { properties: { a: schemaOf } };
    expect(RemoteMcpHeaders.paramsOf(schemaOf)).toEqual([]);
  });
});
