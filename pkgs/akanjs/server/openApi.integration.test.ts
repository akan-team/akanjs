import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BackendEnv } from "akanjs/base";
import { setTestEnv } from "../store/store.fixture";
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
  await rm(dir, { recursive: true, force: true });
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

  test("calls the right address behind a proxy that takes a path of its own off, and says nothing of it", async () => {
    const proxy = Bun.serve({
      port: 0,
      fetch: (req) => {
        const { pathname, search } = new URL(req.url);
        if (!pathname.startsWith("/apps/shop/")) return new Response("no app here", { status: 404 });
        return fetch(`${origin}${pathname.slice("/apps/shop".length)}${search}`, {
          method: req.method,
          headers: req.headers,
          body: req.body,
        });
      },
    });
    try {
      const mounted = `http://localhost:${proxy.port}/apps/shop`;
      const outside = await OpenApiClient.load(`${mounted}/openapi.json`);
      expect(await outside.call("memberPicture")).toMatchObject({
        url: `${mounted}/api/apiMember/memberPicture`,
        status: 200,
      });
      expect(await outside.call("memberFeed", { path: { kind: "new" } })).toMatchObject({
        url: `${mounted}/feeds/members/new`,
        status: 200,
      });
    } finally {
      await proxy.stop(true);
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
