import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BackendEnv } from "akanjs/base";
import { AppHosts, TrustedProxy } from "akanjs/common";
import { ForwardedPrefix } from "../signal/forwardedPrefix";
import { HttpPeer } from "../signal/httpPeer";
import type { OpenApiDocument } from "../signal/openapi";
import { setTestEnv } from "../store/store.fixture";
import { TestFolders } from "../test/testFolders";
import { OpenApiClient } from "./openApiClient.fixture";

setTestEnv("apiTest");
const { AkanServer } = await import("./akanServer");
const { createApiLib } = await import("./openApiApp.fixture");

const freePort = () => {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port } = probe;
  void probe.stop(true);
  return port as number;
};

let dir: string;
let server: InstanceType<typeof AkanServer>;
let origin: string;
let client: OpenApiClient;

const boot = async (name: string, named: { serverHttpUri?: string } = {}) => {
  const port = freePort();
  process.env.PORT = String(port);
  const env = {
    workspaceRoot: dir,
    solid: { filePath: path.join(dir, `${name}-solid.db`) },
    database: { sqlite: { filePath: path.join(dir, `${name}.db`), journalMode: "WAL", busyTimeoutMs: 5000 } },
    ...named,
  } as unknown as BackendEnv;
  const booted = new AkanServer(name, env, "all", createApiLib(), { openapi: true });
  await booted.start({ listen: true, web: false });
  return { booted, address: `http://localhost:${port}` };
};

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "akan-openapi-"));
  const { booted, address } = await boot("apiTest");
  server = booted;
  origin = address;
  client = await OpenApiClient.load(`${origin}/openapi.json`);
});
afterAll(async () => {
  await server.stop();
  await TestFolders.remove(dir);
});

const createShop = async () => {
  const shop = await client.call("createApiShop", { body: { data: { name: "corner", open: true } } });
  expect(shop).toMatchObject({ status: 200, mismatches: [], url: `${origin}/api/apiShop/createApiShop` });
  return shop.data as { id: string; name: string };
};

const memberOf = (shopId: string) => ({
  email: "ann@example.com",
  grade: "silver",
  shop: shopId,
  shops: [shopId],
  address: { city: "Seoul", doorCode: "1234" },
  score: 3,
  extra: { a: [1] },
  photo: "data:,x",
  password: "secret-word",
  phone: "010",
});

describe("a client made from /openapi.json alone", () => {
  test("creates, reads, updates, lists and counts records that point at others, by their ids", async () => {
    const shop = await createShop();
    const data = memberOf(shop.id);
    expect(client.refusals("createApiMember", { body: { data } })).toEqual([]);
    expect(client.refusals("createApiMember", { body: { data: { ...data, shop } } })).not.toEqual([]);

    const created = await client.call("createApiMember", { body: { data } });
    expect(created).toMatchObject({ status: 200, mismatches: [] });
    const member = created.data as { id: string };
    expect(member).toMatchObject({
      shop: { id: shop.id, name: "corner" },
      photo: "data:,x",
      greeting: "Hello ann@example.com",
    });

    const at = { path: { apiMemberId: member.id } };
    const updated = await client.call("updateApiMember", { ...at, body: { data: { ...data, score: 9 } } });
    for (const answer of [
      updated,
      await client.call("apiMember", at),
      await client.call("lightApiMember", at),
      await client.call("apiMemberInsight"),
    ])
      expect(answer).toMatchObject({ status: 200, mismatches: [] });
    expect(updated.data).toMatchObject({ score: 9 });
  });

  test("filters a root list by arguments sent as the JSON text the document asks for", async () => {
    const shop = await createShop();
    for (const grade of ["gold", "silver"])
      await client.call("createApiMember", { body: { data: { ...memberOf(shop.id), grade } } });
    const query = { queryKey: "inGrade", args: JSON.stringify(["gold"]) };
    expect(client.refusals("apiMemberList", { query })).toEqual([]);

    const gold = await client.call("apiMemberList", { query });
    expect(gold).toMatchObject({ status: 200, mismatches: [] });
    expect((gold.data as { grade: string }[]).map(({ grade }) => grade)).toEqual(["gold"]);
    expect(client.refusals("apiMemberList", { query: { queryKey: "inGrade", args: ["gold"] } })).not.toEqual([]);
  });

  test("reads and sends dates, enums, bytes, nothing and any value as documented", async () => {
    const picture = await client.call("memberPicture");
    expect(picture).toMatchObject({ status: 200, contentType: "application/json", data: "AQID", mismatches: [] });
    expect(await client.call("drawMember", { body: { bytes: "AQID" } })).toMatchObject({ data: 3, mismatches: [] });
    expect(await client.call("noMember")).toMatchObject({ status: 200, data: null, mismatches: [] });

    const query = { since: "2026-01-02T03:04:05.678Z", grades: ["gold", "silver"], open: false, where: '{"a":1}' };
    expect(client.refusals("readMembers", { query })).toEqual([]);
    expect(await client.call("readMembers", { query })).toMatchObject({
      status: 200,
      data: { ...query, where: { a: 1 } },
      mismatches: [],
    });
    const memberId = "1234567890abcdef12345678";
    expect(await client.call("dropMember", { path: { memberId } })).toMatchObject({ data: memberId, mismatches: [] });
    for (const value of ["42", 42, { a: null }, [1]])
      expect(await client.call("keepAny", { body: { value } })).toMatchObject({ data: value, mismatches: [] });
  });

  test("sends files beside values of every other kind in one form", async () => {
    const body = {
      files: [new File(["one"], "1.txt"), new File(["two"], "2.txt")],
      notes: JSON.stringify([
        { name: "1.txt", size: 3 },
        { name: "2.txt", size: 3 },
      ]),
      title: "42",
      at: "2026-01-02T03:04:05.678Z",
      thumbnail: JSON.stringify("1234"),
      extra: JSON.stringify("42"),
    };
    expect(client.refusals("attachToMember", { body })).toEqual([]);
    expect(await client.call("attachToMember", { body })).toMatchObject({
      status: 200,
      data: {
        files: ["one", "two"],
        notes: [
          { name: "1.txt", size: 3 },
          { name: "2.txt", size: 3 },
        ],
        title: "42",
        at: body.at,
        thumbnail: [215, 109, 248],
        extra: "42",
      },
    });
  });

  test("reaches an endpoint mounted beside the API prefix", async () => {
    expect(await client.call("memberFeed", { path: { kind: "new" } })).toMatchObject({
      url: `${origin}/feeds/members/new`,
      status: 200,
      data: "feed of new at 1970-01-01T00:00:00.000Z",
      mismatches: [],
    });
  });

  test("is given the address it was read at, whole, so nothing has to be set or resolved", () => {
    expect(client.document.servers).toEqual([{ url: `${origin}/api` }]);
    expect(client.document.paths["/feeds/members/{kind}"]?.get?.servers).toEqual([{ url: origin }]);
  });
});

describe("the address in the document, behind a proxy that takes a path of its own off", () => {
  const mount = "/apps/shop";
  let proxy: Bun.Server<undefined>;
  let mounted: string;
  let forwarded: Record<string, string>;
  beforeAll(() => {
    proxy = Bun.serve({
      port: 0,
      fetch: (req) => {
        const { pathname, search } = new URL(req.url);
        if (!pathname.startsWith(`${mount}/`)) return new Response("no app here", { status: 404 });
        const headers = new Headers(req.headers);
        headers.delete("host");
        for (const [name, value] of Object.entries(forwarded)) headers.set(name, value);
        return fetch(`${origin}${pathname.slice(mount.length)}${search}`, {
          method: req.method,
          headers,
          body: req.body,
        });
      },
    });
    mounted = `http://localhost:${proxy.port}${mount}`;
  });
  afterEach(() => {
    delete process.env[ForwardedPrefix.adoptEnv];
    TrustedProxy.reset();
  });
  afterAll(() => proxy.stop(true));

  const callsArrive = async () => {
    const outside = await OpenApiClient.load(`${mounted}/openapi.json`);
    expect(await outside.call("memberPicture")).toMatchObject({
      url: `${mounted}/api/apiMember/memberPicture`,
      status: 200,
    });
    expect(await outside.call("memberFeed", { path: { kind: "new" } })).toMatchObject({
      url: `${mounted}/feeds/members/new`,
      status: 200,
    });
    return outside.document.servers;
  };

  test("is the proxy's, path and all, where the operator lets the proxy name it", async () => {
    process.env[ForwardedPrefix.adoptEnv] = "trusted-proxies";
    TrustedProxy.configure("127.0.0.1,::1");
    forwarded = { "x-forwarded-host": `localhost:${proxy.port}`, "x-forwarded-prefix": mount };
    expect(await callsArrive()).toEqual([{ url: `${mounted}/api` }]);
  });

  test("is relative to the document where the path is not the proxy's to name", async () => {
    forwarded = { "x-forwarded-host": `localhost:${proxy.port}`, "x-forwarded-prefix": mount };
    expect(await callsArrive()).toEqual([{ url: "./api" }]);
  });
});

describe("the address in the document, for a caller that writes headers of its own", () => {
  const serversFor = async (headers: Record<string, string>) => {
    const answer = await fetch(`${origin}/openapi.json`, { headers });
    expect(answer.headers.get("vary")?.toLowerCase()).toContain("x-forwarded-host");
    const { servers, paths } = (await answer.json()) as OpenApiDocument;
    const beside = paths["/feeds/members/{kind}"]?.get?.servers as { url: string }[] | undefined;
    return [servers?.[0]?.url, beside?.[0]?.url];
  };
  const forged = { "x-forwarded-host": "evil.example", "x-forwarded-proto": "https", "x-forwarded-prefix": "/evil" };

  test("is never one the app does not answer to, and is not kept for the next caller", async () => {
    const own = [`${origin}/api`, origin];
    AppHosts.declare(["shop.example.com"]);
    const shop = { "x-forwarded-host": "shop.example.com", "x-forwarded-proto": "https" };
    try {
      expect(await serversFor({ host: "evil.example" })).toEqual(["./api", "."]);
      expect(await serversFor({})).toEqual(own);
      expect(await serversFor(shop)).toEqual(["https://shop.example.com/api", "https://shop.example.com"]);
      expect(await serversFor(forged)).toEqual(["./api", "."]);
      expect(await serversFor({})).toEqual(own);

      const { resolver } = HttpPeer;
      HttpPeer.resolver = () => ({ address: "198.51.100.4", port: 50_000 });
      try {
        const calls: Record<string, string>[] = [
          { host: "evil.example" },
          { host: "shop.example.com" },
          shop,
          forged,
          {},
        ];
        for (const headers of calls) expect([headers, await serversFor(headers)]).toEqual([headers, ["./api", "."]]);
      } finally {
        HttpPeer.resolver = resolver;
      }
    } finally {
      AppHosts.reset();
    }
  });
});

test("an address the env names is the server's, with the prefix once, whether it was written with it or not", async () => {
  for (const [idx, serverHttpUri] of ["https://shop.example.com", "https://shop.example.com/api/"].entries()) {
    const { booted, address } = await boot(`apiNamed${idx}`, { serverHttpUri });
    try {
      const { document } = await OpenApiClient.load(`${address}/openapi.json`);
      expect(document.servers).toEqual([{ url: "https://shop.example.com/api" }]);
      expect(document.paths["/feeds/members/{kind}"]?.get?.servers).toEqual([{ url: "https://shop.example.com" }]);
    } finally {
      await booted.stop();
    }
  }
});

describe("the names a document holds", () => {
  const namesIn = (value: unknown): string[] => {
    if (Array.isArray(value)) return value.flatMap(namesIn);
    if (!value || typeof value !== "object") return [];
    return Object.entries(value).flatMap(([key, item]) => [key, ...namesIn(item)]);
  };
  const reachedFrom = (seed: unknown) => {
    const seen = new Map<string, unknown>();
    const visit = (value: unknown) => {
      for (const [, ref = ""] of JSON.stringify(value).matchAll(/"\$ref":"([^"]+)"/g)) {
        if (seen.has(ref)) continue;
        seen.set(ref, client.resolve(ref));
        visit(seen.get(ref));
      }
    };
    visit(seed);
    return [...seen.values()];
  };

  test("an answer names no hidden or secret field, and no request a field the server fills in", async () => {
    const answers = client.operations.map(({ operation }) => operation.responses);
    const requests = client.operations.map(({ operation }) => [operation.parameters, operation.requestBody]);
    const answered = namesIn(reachedFrom(answers));
    for (const name of ["password", "phone", "pinHash", "doorCode"]) expect(answered).not.toContain(name);
    expect(answered).toContain("photo");
    for (const name of ["greeting", "shopCount"]) expect(namesIn(reachedFrom(requests))).not.toContain(name);
  });

  test("an answer has nothing the document leaves out but a hidden or secret field, which is null in it", async () => {
    const { id } = await createShop();
    const member = await client.call("createApiMember", { body: { data: memberOf(id) } });
    const described = Object.keys(client.resolve("#/components/schemas/ApiMember").properties as object);
    const others = Object.entries(member.data as object).filter(([key]) => !described.includes(key));
    expect(Object.fromEntries(others)).toEqual({ password: null, phone: null, pinHash: null });
  });

  test("a value both sides carry is described for each, and what a request names is taken", async () => {
    const address = { city: "Seoul", doorCode: "1234" };
    expect(client.refusals("moveMember", { body: { address } })).toEqual([]);
    const moved = await client.call("moveMember", { body: { address } });
    expect(moved).toMatchObject({ status: 200, data: { city: "Seoul" }, mismatches: [] });
    expect(moved.data).not.toMatchObject({ doorCode: "1234" });

    const { id: shopId } = await createShop();
    const now = new Date().toISOString();
    const member = {
      ...memberOf(shopId),
      id: "1234567890abcdef12345678",
      nick: null,
      born: null,
      pinHash: "x",
      createdAt: now,
      updatedAt: now,
      removedAt: null,
    };
    expect(client.refusals("importMember", { body: { member } })).toEqual([]);
    const imported = await client.call("importMember", { body: { member } });
    expect(imported).toMatchObject({ status: 200, mismatches: [] });
    expect((imported.data as string).split(",").sort()).toEqual(Object.keys(member).sort());
  });

  test("every reference points at something, every operation has its own id, and every path parameter is declared", () => {
    expect(() => reachedFrom(client.document.paths)).not.toThrow();
    const ids = client.operations.map(({ operation }) => operation.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { path: template, operation } of client.operations)
      expect(operation.parameters.filter((each) => each.in === "path").map(({ name }) => name)).toEqual(
        [...template.matchAll(/\{(\w+)\}/g)].map(([, name = ""]) => name),
      );
  });
});
