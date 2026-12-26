import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as base from "akanjs/base";
import { authTokenKey, type FetchPolicy, sessionTokenContract } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import type { SerializedEndpoint, SerializedSignal } from "akanjs/signal";
import { RenderScope } from "../renderScope";
import { requestStorage } from "../requestStorage";
import { SessionCookie } from "../sessionCookie";
import { FetchClient } from "./fetchClient";
import type { FetchBridgeCall } from "./fetchClientTypes";
import { type RestoredError, restoreRemoteError } from "./remoteError";
import { argOf, SentRequests } from "./sentRequests.fixture";

const CallCrateInput = via((f) => ({
  label: f(String),
  weight: f(base.Int, { default: 0 }),
  packedAt: f(Date).optional(),
}));
const CallCrateObject = via(CallCrateInput, () => ({}));
const CallCrateLight = via(CallCrateObject, ["label"] as const, () => ({}));
const CallCrateFull = via(CallCrateObject, CallCrateLight, () => ({}));
const CallCrateInsight = via(CallCrateFull, (f) => ({ count: f(base.Int, { default: 0, accumulate: {} }) }));
ConstantRegistry.buildModel(
  "callCrate",
  CallCrateInput,
  CallCrateObject,
  CallCrateFull,
  CallCrateLight,
  CallCrateInsight,
  { CallCrateInput, CallCrateObject, CallCrateLight, CallCrateFull, CallCrateInsight },
);

const origin = "https://api.example/api";
const id = "1234567890abcdef12345678";
const text = { refName: "String", nullable: true };
const endpoint: { [key: string]: SerializedEndpoint } = {
  rename: {
    type: "mutation",
    args: [
      argOf("body", "title"),
      argOf("body", "count", "Int"),
      argOf("body", "tags", "String", { arrDepth: 1 }),
      argOf("body", "due", "Date", { nullable: true }),
      argOf("body", "extra", "Any", { nullable: true }),
    ],
    returns: text,
  },
  pack: { type: "mutation", args: [argOf("body", "data", "callCrate", { modelType: "input" })], returns: text },
  move: {
    type: "mutation",
    method: "PATCH",
    args: [argOf("param", "id", "ID"), argOf("search", "to"), argOf("body", "note", "String", { nullable: true })],
    returns: text,
  },
  shelf: { type: "query", args: [argOf("param", "room"), argOf("param", "row", "Int")], returns: text },
  shelfAt: {
    type: "query",
    path: "/rooms/:room/rows/:row",
    args: [argOf("param", "room"), argOf("param", "row", "Int")],
    returns: text,
  },
  outside: { type: "query", globalPrefix: false, path: "/health/:part", args: [argOf("param", "part")], returns: text },
  find: {
    type: "query",
    args: [
      argOf("search", "tags", "String", { arrDepth: 1 }),
      argOf("search", "since", "Date"),
      argOf("search", "where", "Any"),
      argOf("search", "deep", "Boolean"),
    ],
    returns: text,
  },
  attach: {
    type: "mutation",
    args: [
      argOf("param", "id", "ID"),
      argOf("upload", "files", "Upload", { arrDepth: 1 }),
      argOf("body", "cover", "Upload", { nullable: true }),
      argOf("body", "caption"),
      argOf("body", "order", "Int", { arrDepth: 1 }),
    ],
    returns: text,
  },
  stamp: { type: "mutation", args: [argOf("body", "bytes", "Binary")], returns: { refName: "Binary" } },
  stampOf: { type: "query", args: [argOf("search", "bytes", "Binary")], returns: { refName: "Binary" } },
  download: { type: "query", args: [argOf("param", "id", "ID")], returns: { refName: "ByteStream" } },
  bundle: { type: "mutation", args: [argOf("body", "ids", "ID", { arrDepth: 1 })], returns: { refName: "ByteStream" } },
  crate: { type: "query", args: [argOf("param", "id", "ID")], returns: { refName: "callCrate", modelType: "full" } },
  crates: {
    type: "mutation",
    args: [],
    returns: { refName: "callCrate", modelType: "light", arrDepth: 1 },
  },
  notes: { type: "query", args: [], returns: { refName: "Any" } },
  slow: { type: "query", args: [], returns: text, timeout: 60_000 },
};
const signalOf = (): SerializedSignal => ({ prefix: "store", endpoint });

class AppErr extends Error {
  readonly error: string;
  constructor(key: string) {
    super(key);
    this.error = key;
  }
  static fromJSON(payload: { error: string }) {
    return new AppErr(payload.error);
  }
}

const clientOf = (ErrorCls?: typeof AppErr) => new FetchClient(origin, {}, { store: signalOf() }, ErrorCls);
const publicEnv = {
  AKAN_PUBLIC_APP_NAME: "fetchCalls",
  AKAN_PUBLIC_REPO_NAME: "akanjs",
  AKAN_PUBLIC_SERVE_DOMAIN: "example.test",
  AKAN_PUBLIC_OPERATION_MODE: "local",
};
const givenEnv = Object.fromEntries(Object.keys(publicEnv).map((key) => [key, process.env[key]]));
const render = async <T>(headers: Record<string, string>, call: () => Promise<T>) => {
  if (!requestStorage) throw new Error("no request storage in this runtime");
  return await requestStorage.run(new Request("https://page.example/en", { headers }), call);
};

beforeAll(() => void Object.assign(process.env, publicEnv));
afterAll(() => {
  for (const [key, value] of Object.entries(givenEnv))
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
});
beforeEach(() => {
  FetchClient.resetSharedRegistry();
});
afterEach(() => {
  FetchClient.setBridge(null);
});

describe("what a call sends of each kind of argument", () => {
  test("a body argument goes by its name in one JSON body, a list, a date and a missing one among them", async () => {
    using sent = new SentRequests("done");
    const due = new Date("2026-12-24T09:30:00.250Z");
    expect(await clientOf().handler.rename("Winter", 3, ["a", "b"], due, { deep: [1] })).toBe("done");
    await clientOf().handler.rename("Bare", 0, []);
    expect(sent.lines).toEqual([
      [
        `POST ${origin}/store/rename`,
        { title: "Winter", count: 3, tags: ["a", "b"], due: "2026-12-24T09:30:00.250Z", extra: { deep: [1] } },
      ],
      [`POST ${origin}/store/rename`, { title: "Bare", count: 0, tags: [], due: null, extra: null }],
    ]);
    expect(sent.headerOf("content-type")).toEqual(["application/json", "application/json"]);
  });

  test("a model input goes as its fields, with the names its person changed beside it", async () => {
    using sent = new SentRequests();
    const data = { label: "Glass", weight: 4, packedAt: new Date("2026-01-02T03:04:05.000Z") };
    await clientOf().handler.pack(data);
    await clientOf().handler.pack(data, { changed: ["label"] });
    const whole = { label: "Glass", weight: 4, packedAt: "2026-01-02T03:04:05.000Z" };
    expect(sent.lines).toEqual([
      [`POST ${origin}/store/pack`, { data: whole }],
      [`POST ${origin}/store/pack`, { data: whole, $changed: ["label"] }],
    ]);
  });

  test("a path argument goes in its own segment, escaped, on the path named for the call or the one declared", async () => {
    using sent = new SentRequests();
    const { handler } = clientOf();
    await handler.shelf("a b/c?d", 7);
    await handler.shelfAt("ㄱ", 0);
    await handler.outside("db");
    expect(sent.lines).toEqual([
      `GET ${origin}/store/shelf/a%20b%2Fc%3Fd/7`,
      `GET ${origin}/rooms/%E3%84%B1/rows/0`,
      "GET https://api.example/health/db",
    ]);
  });

  test("a search argument goes in the query, a list once for each item, and nothing goes for a missing one", async () => {
    using sent = new SentRequests();
    const { handler } = clientOf();
    await handler.find(["a", "b&c"], new Date("2026-01-02T03:04:05.006Z"), { gt: 1 }, false);
    await handler.find(null, undefined, null);
    expect(sent.lines).toEqual([
      `GET ${origin}/store/find?tags=a&tags=b%26c&since=2026-01-02T03%3A04%3A05.006Z&where=%7B%22gt%22%3A1%7D&deep=false`,
      `GET ${origin}/store/find`,
    ]);
  });

  test("a path, a search and a body argument of one call part ways, under the verb declared", async () => {
    using sent = new SentRequests();
    await clientOf().handler.move(id, "B 2", "fragile");
    await clientOf().handler.move(id, "C");
    expect(sent.lines).toEqual([
      [`PATCH ${origin}/store/move/${id}?to=B+2`, { note: "fragile" }],
      [`PATCH ${origin}/store/move/${id}?to=C`, { note: null }],
    ]);
  });

  test("a file makes the body a form, which names its own boundary and has no deadline", async () => {
    using sent = new SentRequests();
    const timeouts = spyOn(AbortSignal, "timeout");
    const [first, second, cover] = ["one", "two", "cover"].map((name) => new File([name], `${name}.txt`));
    await clientOf().handler.attach(id, [first, second], cover, "two files", [2, 1]);
    expect(timeouts).not.toHaveBeenCalled();
    timeouts.mockRestore();
    expect(sent.all.map(({ method, url }) => `${method} ${url}`)).toEqual([`POST ${origin}/store/attach/${id}`]);
    const [form] = sent.all.map(({ body }) => body as Record<string, unknown[]>);
    const { files, cover: sentCover, ...fields } = form ?? {};
    expect((files as File[]).map(({ name }) => name)).toEqual(["one.txt", "two.txt"]);
    expect((sentCover as File[]).map(({ name }) => name)).toEqual(["cover.txt"]);
    expect(fields).toEqual({ caption: ["two files"], order: ["[2,1]"] });
    expect(sent.headerOf("content-type")).toEqual([null]);
  });

  test("bytes go as base64 in a body and in a query, and come back as bytes", async () => {
    using sent = new SentRequests("AAEC", "/w==");
    const { handler } = clientOf();
    expect(await handler.stamp(new Uint8Array([250, 251, 252]))).toEqual(new Uint8Array([0, 1, 2]));
    expect(await handler.stampOf(new Uint8Array([1, 2]))).toEqual(new Uint8Array([255]));
    expect(sent.lines).toEqual([
      [`POST ${origin}/store/stamp`, { bytes: "+vv8" }],
      `GET ${origin}/store/stampOf?bytes=AQI%3D`,
    ]);
  });
});

describe("a call whose answer is a stream", () => {
  test("hands over the answer unread, for a query and for a mutation with its body", async () => {
    using sent = new SentRequests(new Response("row 1\n"), new Response("zip"));
    const { handler } = clientOf();
    const file = (await handler.download(id)) as Response;
    const zip = (await handler.bundle([id])) as Response;
    expect([file.bodyUsed, zip.bodyUsed]).toEqual([false, false]);
    expect([await file.text(), await zip.text()]).toEqual(["row 1\n", "zip"]);
    expect(sent.lines).toEqual([`GET ${origin}/store/download/${id}`, [`POST ${origin}/store/bundle`, { ids: [id] }]]);
    expect(sent.headerOf("accept")).toEqual(["application/json, */*", "application/json, */*"]);
  });

  test("goes with the caller's session and to the server the call names, as any other", async () => {
    using sent = new SentRequests(new Response("a"), new Response("b"));
    const client = clientOf();
    client.setJwt("held");
    await client.handler.download(id);
    await client.handler.download(id, { origin: "https://files.example/api", token: "given" });
    expect(sent.lines).toEqual([
      `GET ${origin}/store/download/${id}`,
      `GET https://files.example/api/store/download/${id}`,
    ]);
    expect(sent.headerOf("authorization")).toEqual(["Bearer held", "Bearer given"]);
  });

  test("is refused before it is sent with an idempotencyKey, and over a bridge", async () => {
    using sent = new SentRequests();
    const { handler } = clientOf();
    await expect(handler.bundle([id], { idempotencyKey: "once" })).rejects.toMatchObject({
      code: "streamNotReplayable",
    });
    FetchClient.setBridge({ call: async () => null });
    await expect(handler.download(id)).rejects.toMatchObject({ code: "streamUnavailable" });
    expect(sent.all).toEqual([]);
  });
});

describe("what a call makes of its answer", () => {
  const crate = { id, label: "Glass", weight: 4 };

  test("is the model, and with `crystalize: false` the record the model is made from", async () => {
    using _sent = new SentRequests(crate, crate, [crate], [crate]);
    const { handler } = clientOf();
    expect(await handler.crate(id)).toBeInstanceOf(CallCrateFull);
    expect(await handler.crate(id, { crystalize: false })).not.toBeInstanceOf(CallCrateFull);
    const [light] = (await handler.crates()) as unknown[];
    expect(light).toBeInstanceOf(CallCrateLight);
    const [record] = (await handler.crates({ crystalize: false })) as unknown[];
    expect(record).not.toBeInstanceOf(CallCrateLight);
    expect(record).toMatchObject({ label: "Glass" });
  });
});

describe("the options of a call", () => {
  const deadlinesOf = async (call: (client: FetchClient) => unknown, timeout?: number | false) => {
    using sent = new SentRequests();
    const timeouts = spyOn(AbortSignal, "timeout");
    const client = clientOf();
    if (timeout !== undefined) client.setTimeout(timeout);
    await call(client);
    const asked = timeouts.mock.calls.map(([ms]) => Math.round(ms / 1000));
    timeouts.mockRestore();
    expect(sent.all).toHaveLength(1);
    return asked;
  };

  test("a deadline is the call's, else the endpoint's, else the client's, else half a minute", async () => {
    expect(await deadlinesOf(({ handler }) => handler.slow({ timeout: 5_000 }), 9_000)).toEqual([5]);
    expect(await deadlinesOf(({ handler }) => handler.slow({ timeout: false }), 9_000)).toEqual([]);
    expect(await deadlinesOf(({ handler }) => handler.slow(), 9_000)).toEqual([60]);
    expect(await deadlinesOf(({ handler }) => handler.outside("db"), 9_000)).toEqual([9]);
    expect(await deadlinesOf(({ handler }) => handler.outside("db"))).toEqual([30]);
    expect(await deadlinesOf(({ handler }) => handler.rename("a", 1, [], null, null, { timeout: 7_000 }))).toEqual([7]);
  });

  test("the options come after every declared argument, and among them are read as one", async () => {
    using sent = new SentRequests();
    const { handler } = clientOf();
    await handler.find([], undefined, undefined, undefined, { token: "after" });
    await expect(handler.find([], { token: "among" })).rejects.toMatchObject({ code: "invalidValue" });
    expect(sent.headerOf("authorization")).toEqual(["Bearer after"]);
  });

  test("a render asks once for the same query, and again for another token, deadline or server", async () => {
    using sent = new SentRequests();
    const { handler } = clientOf();
    const ask = async (option?: FetchPolicy) => await handler.shelf("a", 1, option);
    await render({}, async () => {
      await Promise.all([ask(), ask(), ask({ crystalize: false })]);
      expect(sent.all).toHaveLength(1);
      await ask({ token: "other" });
      await ask({ timeout: 5_000 });
      await ask({ origin: "https://edge.example/api" });
      await ask({ origin: "https://edge.example/api" });
    });
    expect(sent.all).toHaveLength(5);
    await Promise.all([ask(), ask()]);
    expect(sent.all).toHaveLength(7);
  });

  test("two calls that share an answer in a render share no part of it", async () => {
    using sent = new SentRequests({ list: ["a"] });
    const { handler } = clientOf();
    const [first, second] = await render({}, async () => await Promise.all([handler.notes(), handler.notes()]));
    (first as { list: string[] }).list.push("b");
    expect(second).toEqual({ list: ["a"] });
    expect(sent.all).toHaveLength(1);
  });

  test("a mutation is tried again only for a caller it can name, under one key", async () => {
    const retry = { attempts: 2, min: 1, max: 1 };
    const down = () => new Response("restarting", { status: 503 });
    const sentBy = async (option: FetchPolicy) => {
      using sent = new SentRequests(down(), "done");
      const call = clientOf().handler.stamp(new Uint8Array(1), { retry, ...option }) as Promise<unknown>;
      const said = await call.catch((error: unknown) => (error as RestoredError).error);
      return { said, keys: sent.headerOf("idempotency-key") };
    };
    expect(await sentBy({})).toEqual({ said: "base.error.serverUnavailable", keys: [null] });
    expect(await sentBy({ idempotencyKey: "k-1" })).toEqual({ said: "base.error.serverUnavailable", keys: ["k-1"] });
    const named = await sentBy({ token: "someone", idempotencyKey: "k-1" });
    expect(named.keys).toEqual(["k-1", "k-1"]);
  });

  test("a query is tried again whoever asks, and carries no key", async () => {
    using sent = new SentRequests(new Response("restarting", { status: 503 }), "here");
    expect(await clientOf().handler.shelf("a", 1, { retry: { attempts: 2, min: 1, max: 1 } })).toBe("here");
    expect(sent.headerOf("idempotency-key")).toEqual([null, null]);
  });

  test("a mutation is refused as it is called in a render, unless it says it may run there", async () => {
    using sent = new SentRequests();
    const { handler } = clientOf();
    const write = (option?: FetchPolicy) => handler.rename("a", 1, [], null, null, option);
    expect(() => RenderScope.run(() => write())).toThrow(
      expect.objectContaining({ error: "base.error.mutationInRender", data: { endpoint: "rename" } }),
    );
    expect(sent.all).toEqual([]);
    await RenderScope.run(async () => await write({ duringRender: true }));
    await RenderScope.run(async () => await handler.shelf("a", 1));
    expect(sent.all).toHaveLength(2);
  });
});

describe("the headers of a call", () => {
  const headersOf = async (call: (client: FetchClient) => Promise<unknown>, page?: Record<string, string>) => {
    using sent = new SentRequests();
    const client = clientOf();
    if (page) await render(page, () => call(client));
    else await call(client);
    return Object.fromEntries(sent.all[0]?.headers ?? []);
  };
  const shelf = (client: FetchClient, option?: FetchPolicy) => client.handler.shelf("a", 1, option) as Promise<unknown>;
  const plain = { accept: "application/json", "content-type": "application/json" };
  const asksForTokens = Object.fromEntries(new Headers(sessionTokenContract.makeHeaders()));
  const ours = { ...plain, ...asksForTokens };
  const token = `header.${Buffer.from(JSON.stringify({ appName: "fetchCalls" })).toString("base64url")}.signature`;

  test("are these and no others for a caller with no session", async () => {
    expect(await headersOf(shelf)).toEqual(ours);
    expect(await headersOf(shelf, {})).toEqual(ours);
  });

  test("name the session of the client, or the token the call gives over it", async () => {
    const signedIn = (option?: FetchPolicy) => (client: FetchClient) => {
      client.setJwt("held");
      return shelf(client, option);
    };
    expect(await headersOf(signedIn())).toEqual({ ...ours, authorization: "Bearer held" });
    expect(await headersOf(signedIn({ token: "given" }))).toEqual({ ...ours, authorization: "Bearer given" });
    expect(
      await headersOf((client) => {
        client.setJwt("held");
        client.setJwt(null);
        return shelf(client);
      }),
    ).toEqual(ours);
  });

  test("name the page's session in a render, its header before its cookie and both before the client's", async () => {
    const held = (client: FetchClient) => {
      client.setJwt("held");
      return shelf(client);
    };
    const cookie = `${authTokenKey()}=${token}`;
    const authorizationOf = async (page: Record<string, string>) => (await headersOf(held, page)).authorization;
    expect(await authorizationOf({ authorization: "Bearer page", cookie })).toBe("Bearer page");
    expect(await authorizationOf({ cookie })).toBe(`Bearer ${token}`);
    expect(await authorizationOf({})).toBe("Bearer held");
    expect(await authorizationOf({ cookie: `${cookie}; ${authTokenKey()}=${token}x` })).toBeUndefined();
  });

  test("name nobody to another server, but by the token the call gives", async () => {
    const abroad = { origin: "https://edge.example/api" };
    const page = { authorization: "Bearer page", "x-real-ip": "203.0.113.5", host: "page.example" };
    const held = (option: FetchPolicy) => (client: FetchClient) => {
      client.setJwt("held");
      return shelf(client, option);
    };
    expect(await headersOf(held(abroad), page)).toEqual(plain);
    expect(await headersOf(held({ ...abroad, token: "given" }), page)).toEqual({
      ...plain,
      authorization: "Bearer given",
    });
    expect(await headersOf(held({ origin: `${origin}/` }), page)).toEqual({
      ...ours,
      authorization: "Bearer page",
      "x-real-ip": "203.0.113.5",
      "x-forwarded-host": "page.example",
    });
  });

  test("leave the visitor out of a render's call that asks for it, and keep the client's own session", async () => {
    const page = { authorization: "Bearer page", "x-real-ip": "203.0.113.5" };
    expect(await headersOf((client) => shelf(client, { forwardVisitor: false }), page)).toEqual(ours);
    const held = (client: FetchClient) => {
      client.setJwt("held");
      return shelf(client, { forwardVisitor: false });
    };
    expect(await headersOf(held, page)).toEqual({ ...ours, authorization: "Bearer held" });
  });

  test("of a clone for another server name neither the visitor nor the session, whichever server it goes on to", async () => {
    const page = { authorization: "Bearer page", "x-real-ip": "203.0.113.5" };
    const sentBy = async (options: Parameters<FetchClient["clone"]>[0]) =>
      await headersOf((client) => {
        client.setJwt("held");
        const abroad = client.clone({ connect: false, ...options });
        return shelf(abroad.instance);
      }, page);
    expect(await sentBy({ origin: "https://edge.example/api" })).toEqual(ours);
    expect(await sentBy({ origin: "https://edge.example/api", jwt: "machine", clientIp: "198.18.0.9" })).toEqual({
      ...ours,
      authorization: "Bearer machine",
      "x-real-ip": "198.18.0.9",
    });
    expect(await sentBy({})).toMatchObject({ authorization: "Bearer page", "x-real-ip": "203.0.113.5" });
  });

  test("are the same on a file upload, whose body names its own type", async () => {
    const upload = (client: FetchClient) => {
      client.setJwt("held");
      return client.handler.attach(id, [new File(["a"], "a.txt")], null, "a", []) as Promise<unknown>;
    };
    expect(await headersOf(upload)).toEqual({
      accept: "application/json",
      ...asksForTokens,
      authorization: "Bearer held",
    });
  });

  test("sign a page whose session is a cookie the browser keeps, so its mutation may be tried again", async () => {
    const document = { cookie: `${SessionCookie.claimsKey()}=header.claims` };
    Object.assign(globalThis, { document });
    try {
      using sent = new SentRequests(new Response("restarting", { status: 503 }), "AA==");
      await clientOf().handler.stamp(new Uint8Array(1), { retry: { attempts: 2, min: 1, max: 1 } });
      expect(sent.headerOf("authorization")).toEqual([null, null]);
      const [first, second] = sent.headerOf("idempotency-key");
      expect(first).toBeString();
      expect(second).toBe(first as string);
    } finally {
      Reflect.deleteProperty(globalThis, "document");
    }
  });
});

describe("a call of an MCP App view, which goes over its bridge", () => {
  const bridgeOver = (answer: (call: FetchBridgeCall) => unknown) => {
    const calls: FetchBridgeCall[] = [];
    FetchClient.setBridge({
      call: async (call) => {
        calls.push(call);
        return await answer(call);
      },
    });
    return calls;
  };

  test("is told by its name, its kind, its arguments by name, and what it answers", async () => {
    using sent = new SentRequests();
    const calls = bridgeOver(() => null);
    const { handler } = clientOf();
    await handler.find(["a"], new Date("2026-01-02T03:04:05.006Z"), { gt: 1 });
    await handler.move(id, "B 2", "fragile");
    expect(calls).toEqual([
      {
        key: "find",
        type: "query",
        args: { tags: ["a"], since: new Date("2026-01-02T03:04:05.006Z"), where: { gt: 1 }, deep: null },
        returns: text,
        timeout: undefined,
        signal: undefined,
      },
      { key: "move", type: "mutation", args: { id, to: "B 2", note: "fragile" }, returns: text, timeout: undefined },
    ] as FetchBridgeCall[]);
    expect(sent.all).toEqual([]);
  });

  test("answers the model, or the record with `crystalize: false`", async () => {
    bridgeOver(() => ({ id, label: "Glass", weight: 4 }));
    const { handler } = clientOf();
    expect(await handler.crate(id)).toBeInstanceOf(CallCrateFull);
    expect(await handler.crate(id, { crystalize: false })).not.toBeInstanceOf(CallCrateFull);
  });

  test("carries only the fields its person changed, as a host relays no names beside them", async () => {
    const calls = bridgeOver(() => null);
    await clientOf().handler.pack({ label: "Glass", weight: 4 }, { changed: ["weight"] });
    expect(calls.map(({ args }) => args)).toEqual([{ data: { weight: 4 } }]);
  });

  test("goes over HTTP all the same where it names a server", async () => {
    using sent = new SentRequests();
    const calls = bridgeOver(() => null);
    const abroad = { origin: "https://edge.example/api" };
    await clientOf().handler.shelf("a", 1, abroad);
    await clientOf().handler.rename("a", 1, [], null, null, abroad);
    expect(calls).toEqual([]);
    expect(sent.all.map(({ method, url }) => `${method} ${url}`)).toEqual([
      "GET https://edge.example/api/store/shelf/a/1",
      "POST https://edge.example/api/store/rename",
    ]);
  });

  test("fails with the app's error where the server described one, and with the bridge's own where none did", async () => {
    const refusal = restoreRemoteError({ error: "store.error.full" }, 409);
    const lost = new Error("the host closed");
    const failures: unknown[] = [refusal, refusal, lost];
    bridgeOver(() => {
      throw failures.shift();
    });
    const failureOf = async (client: FetchClient) =>
      await (client.handler.shelf("a", 1) as Promise<unknown>).catch((error: unknown) => error);
    const asApp = await failureOf(clientOf(AppErr));
    expect(asApp).toBeInstanceOf(AppErr);
    expect((asApp as AppErr).error).toBe("store.error.full");
    expect(await failureOf(clientOf())).toBe(refusal);
    expect(await failureOf(clientOf(AppErr))).toBe(lost);
  });

  test("is for every client of the tab, until the bridge is taken away", async () => {
    using sent = new SentRequests();
    const { handler } = clientOf();
    await handler.shelf("a", 1);
    const calls = bridgeOver(() => null);
    expect(FetchClient.bridged).toBe(true);
    await handler.shelf("a", 1);
    await clientOf().handler.shelf("a", 1);
    FetchClient.setBridge(null);
    expect([FetchClient.bridged, FetchClient.bridge]).toEqual([false, null]);
    await handler.shelf("a", 1);
    expect([sent.all.length, calls.length]).toEqual([2, 2]);
  });
});
