import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { AkanError, Binary, type Dayjs, dayjs, Int, INTERNAL_META } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { Err } from "akanjs/dictionary";
import { NoDocumentError } from "akanjs/document";
import {
  adapt,
  CacheAdaptorRole,
  DatabaseUnavailableError,
  getDefaultInjectRegistry,
  getDefaultLiveRegistry,
  type LiveRegistry,
} from "akanjs/service";
import { until } from "../test/until";
import { EndpointIdempotency } from "./endpointIdempotency";
import { buildEndpoint, type EndpointInfo } from "./endpointInfo";
import { guard } from "./guard";
import { Public } from "./guards";
import type { Internal } from "./internal";
import { buildInternal } from "./internalInfo";
import { middleware, type MiddlewareCls } from "./middleware";
import { SignalContext } from "./signalContext";
import type { TraceOrigin } from "./trace";

Object.assign(process.env, {
  AKAN_PUBLIC_APP_NAME: "idempotencyTest",
  AKAN_PUBLIC_REPO_NAME: "akanjs",
  AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
  AKAN_PUBLIC_ENV: "debug",
  AKAN_PUBLIC_OPERATION_MODE: "cloud",
});

const IdempotencyTestTally = via((f) => ({
  label: f(String),
  counts: f(Map, { of: Int }),
}));
ConstantRegistry.buildScalar("idempotencyTestTally", IdempotencyTestTally, { IdempotencyTestTally });

// A document's toJSON spells its Maps as plain objects, as SqlDocumentStore's does.
class IdempotencyTestTallyDocument extends IdempotencyTestTally {
  toJSON() {
    return { label: this.label, counts: Object.fromEntries(this.counts) };
  }
}

const IdempotencyTestAccountInput = via((f) => ({
  name: f(String),
  joinedAt: f(Date),
}));
const IdempotencyTestAccountObject = via(IdempotencyTestAccountInput, (f) => ({
  passwordHash: f.hidden(String),
  apiToken: f.secret(String),
}));
const IdempotencyTestAccountLight = via(IdempotencyTestAccountObject, ["name"] as const, () => ({}));
class IdempotencyTestAccount extends via(IdempotencyTestAccountObject, IdempotencyTestAccountLight, (resolve) => ({
  memberSince: resolve(String),
})) {
  greeting() {
    return `Hello ${this.name}`;
  }
}
const IdempotencyTestAccountInsight = via(IdempotencyTestAccount, () => ({}));
ConstantRegistry.buildModel(
  "idempotencyTestAccount",
  IdempotencyTestAccountInput,
  IdempotencyTestAccountObject,
  IdempotencyTestAccount,
  IdempotencyTestAccountLight,
  IdempotencyTestAccountInsight,
  {
    IdempotencyTestAccountInput,
    IdempotencyTestAccountObject,
    IdempotencyTestAccount,
    IdempotencyTestAccountLight,
    IdempotencyTestAccountInsight,
  },
);

// A resolveField reaching for its parent's methods and Dayjs fields, which only a model instance has.
class IdempotencyTestAccountInternal {
  static [INTERNAL_META] = {
    memberSince: buildInternal.resolveField(String).exec((parent) => {
      const account = parent as IdempotencyTestAccount;
      if (account.name === "gone")
        throw new Err.NotFound("base.error.relationNotFound", {
          model: "idempotencyTestAccount",
          field: "memberSince",
        });
      if (account.name === "vanished") throw new NoDocumentError("No Document (idempotencyTestAccount): referrer");
      if (account.name === "queued")
        throw new AkanError("queueFull", "queue jobs:tenant-7 is full", { statusCode: 503 });
      return `${account.greeting()}, member since ${account.joinedAt.format("YYYY-MM-DD")}`;
    }),
  };
}

const accountLive = getDefaultLiveRegistry();
accountLive.internal.set("idempotencyTestAccountInternal", new IdempotencyTestAccountInternal() as unknown as Internal);

const accountOf = (name: string) =>
  new IdempotencyTestAccount().set({
    id: "507f1f77bcf86cd799439011",
    name,
    joinedAt: dayjs("2026-01-02T03:04:05.000Z"),
    passwordHash: "hash-that-must-stay-home",
    apiToken: "token-that-must-stay-home",
  }) as never;

class ExpiringCache {
  readonly #entries = new Map<string, { value: string; expiresAt: number | null }>();
  failing: boolean;
  constructor({ failing = false }: { failing?: boolean } = {}) {
    this.failing = failing;
  }
  get size() {
    return this.#entries.size;
  }
  get values() {
    return [...this.#entries.values()].map(({ value }) => value);
  }
  empty() {
    this.#entries.clear();
  }
  #live(topic: string, key: string) {
    const entry = this.#entries.get(`${topic}:${key}`);
    if (entry?.expiresAt != null && entry.expiresAt <= Date.now()) {
      this.#entries.delete(`${topic}:${key}`);
      return undefined;
    }
    return entry;
  }
  #assertUp() {
    if (this.failing) throw new Error("cache is down");
  }
  async get(topic: string, key: string) {
    this.#assertUp();
    return this.#live(topic, key)?.value;
  }
  async set(topic: string, key: string, value: string, option?: { expireAt?: Dayjs }) {
    this.#assertUp();
    this.#entries.set(`${topic}:${key}`, { value, expiresAt: option?.expireAt?.valueOf() ?? null });
  }
  async delete(topic: string, key: string) {
    this.#entries.delete(`${topic}:${key}`);
  }
  async setIfAbsent(topic: string, key: string, value: string, option?: { expireAt?: Dayjs }) {
    this.#assertUp();
    if (this.#live(topic, key)) return false;
    await this.set(topic, key, value, option);
    return true;
  }
  async acquireLease(topic: string, key: string, owner: string, ttlMs: number) {
    this.#assertUp();
    const holder = this.#live(topic, key);
    if (holder && holder.value !== owner) return false;
    this.#entries.set(`${topic}:${key}`, { value: owner, expiresAt: Date.now() + ttlMs });
    return true;
  }
  async renewLease(topic: string, key: string, owner: string, ttlMs: number) {
    this.#assertUp();
    const holder = this.#live(topic, key);
    if (holder?.value !== owner) return false;
    holder.expiresAt = Date.now() + ttlMs;
    return true;
  }
  async releaseLease(topic: string, key: string, owner: string) {
    this.#assertUp();
    if (this.#live(topic, key)?.value === owner) this.#entries.delete(`${topic}:${key}`);
  }
}

const adaptor = new (adapt("endpointIdempotencyTestAdaptor"))();

const makeRequest = (
  headers: Record<string, string>,
  body: Record<string, unknown>,
  cookies: Record<string, string>,
) => {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  return {
    url: "http://localhost/api/idempotent",
    params: {},
    body: {},
    headers: new Headers({ "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers }),
    json: async () => body,
  } as unknown as Bun.BunRequest;
};

const callWith = async (
  endpointInfo: EndpointInfo,
  cache: ExpiringCache,
  {
    headers = {},
    body = {},
    cookies = {},
    middlewareMap = new Map(),
    live = getDefaultLiveRegistry(),
    origin,
  }: {
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
    cookies?: Record<string, string>;
    middlewareMap?: Map<string, MiddlewareCls>;
    live?: LiveRegistry;
    origin?: TraceOrigin;
  } = {},
) => {
  const registry = getDefaultInjectRegistry();
  registry.adaptor.set(CacheAdaptorRole as never, cache as never);
  return (await SignalContext.try(adaptor, endpointInfo, "idempotent", async () => {
    const context = new SignalContext("idempotent", makeRequest(headers, body, cookies), {
      endpointInfo,
      adaptor,
      registry,
      env: {} as never,
      live,
      middleware: middlewareMap,
      origin,
    });
    await context.init();
    return (await context.exec()) as Response;
  })) as Response;
};

const device = { authorization: "Bearer device-a", "idempotency-key": "ack-1" };

describe("EndpointIdempotency", () => {
  test("replays a Map field, a document's Map and Binary bytes as the first run answered them", async () => {
    let runs = 0;
    const tally = buildEndpoint.mutation(IdempotencyTestTally, { guards: [Public] }).exec(() => {
      runs++;
      return new IdempotencyTestTally().set({ label: `tally-${runs}`, counts: new Map([["a", runs]]) });
    });
    const document = buildEndpoint.mutation(IdempotencyTestTally, { guards: [Public] }).exec(() => {
      runs++;
      return new IdempotencyTestTallyDocument().set({ label: `doc-${runs}`, counts: new Map([["b", runs]]) });
    });
    const bytes = buildEndpoint.mutation(Binary, { guards: [Public] }).exec(() => {
      runs++;
      return new Uint8Array([1, 2, runs]);
    });
    const answers = async (endpointInfo: EndpointInfo, key: string) => {
      const cache = new ExpiringCache();
      const headers = { ...device, "idempotency-key": key };
      const first = await callWith(endpointInfo, cache, { headers });
      const repeat = await callWith(endpointInfo, cache, { headers });
      return [first.status, await first.json(), repeat.status, await repeat.json()];
    };

    expect(await answers(tally, "tally")).toEqual([
      200,
      { label: "tally-1", counts: { a: 1 } },
      200,
      { label: "tally-1", counts: { a: 1 } },
    ]);
    expect(await answers(document, "document")).toEqual([
      200,
      { label: "doc-2", counts: { b: 2 } },
      200,
      { label: "doc-2", counts: { b: 2 } },
    ]);
    const bytesOf = Binary.serializeValue(new Uint8Array([1, 2, 3]));
    expect(await answers(bytes, "bytes")).toEqual([200, bytesOf, 200, bytesOf]);
    expect(runs).toBe(3);
  });

  test("keeps no Response, so a repeat runs the handler again and answers its own headers", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(() => {
      runs++;
      return new Response(JSON.stringify(`session-${runs}`), {
        headers: { "set-cookie": `jwt=session-${runs}` },
      }) as never;
    });
    const cache = new ExpiringCache();

    for (const headers of [device, { "idempotency-key": crypto.randomUUID() }] as Record<string, string>[]) {
      const before = runs;
      const first = await callWith(info, cache, { headers });
      const repeat = await callWith(info, cache, { headers });
      expect(first.headers.get("set-cookie")).toBe(`jwt=session-${before + 1}`);
      expect(repeat.headers.get("set-cookie")).toBe(`jwt=session-${before + 2}`);
    }
    expect(cache.size).toBe(0);
  });

  test("runs the mutation without idempotency while the cache fails, instead of failing the call", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(() => `run-${++runs}`);
    const cache = new ExpiringCache({ failing: true });

    const first = await callWith(info, cache, { headers: device });
    const second = await callWith(info, cache, { headers: device });
    expect([first.status, second.status]).toEqual([200, 200]);
    expect([await first.json(), await second.json()]).toEqual(["run-1", "run-2"]);
  });

  describe("whose cache goes away while the handler runs", () => {
    beforeEach(() => {
      EndpointIdempotency.keepAgain.min = 20;
    });
    afterEach(() => {
      EndpointIdempotency.keepAgain.min = 1_000;
    });
    const lostWhile = (cache: ExpiringCache) => {
      const ran: string[] = [];
      const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(() => {
        ran.push(`run-${ran.length + 1}`);
        cache.failing = ran.length === 1;
        return ran.at(-1) ?? "";
      });
      return { ran, info };
    };

    test("keeps the answer once the cache is back, and a repeat is not run again", async () => {
      const cache = new ExpiringCache();
      const { ran, info } = lostWhile(cache);
      expect(await (await callWith(info, cache, { headers: device })).json()).toBe("run-1");
      cache.failing = false;
      await until(() => cache.values.some((value) => value.startsWith("{")));
      expect(await (await callWith(info, cache, { headers: device })).json()).toBe("run-1");
      expect(ran).toEqual(["run-1"]);
    });

    test("leaves the key to a repeat that took it after the cache came back empty", async () => {
      const cache = new ExpiringCache();
      const { ran, info } = lostWhile(cache);
      await callWith(info, cache, { headers: device });
      cache.empty();
      cache.failing = false;
      expect(await (await callWith(info, cache, { headers: device })).json()).toBe("run-2");
      await Bun.sleep(100);
      expect(await (await callWith(info, cache, { headers: device })).json()).toBe("run-2");
      expect(ran).toEqual(["run-1", "run-2"]);
    });
  });

  test("refuses a repeat for as long as the first run holds the key, past its declared timeout", async () => {
    let runs = 0;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const info = buildEndpoint.mutation(String, { guards: [Public], timeout: 1 }).exec(async () => {
      runs++;
      await held;
      return "done";
    });
    const cache = new ExpiringCache();

    const first = callWith(info, cache, { headers: device });
    await Bun.sleep(20);
    const repeat = await callWith(info, cache, { headers: device });
    expect(repeat.status).toBe(409);
    expect(await repeat.json()).toMatchObject({ error: "base.error.idempotencyInFlight" });
    release();
    expect(await (await first).json()).toBe("done");
    expect(await (await callWith(info, cache, { headers: device })).json()).toBe("done");
    expect(runs).toBe(1);
  });

  test("runs a signed-out call every time under a key another visitor may send too", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(() => `session-${++runs}`);
    const cache = new ExpiringCache();
    const shared = [
      "signin:01012345678",
      Bun.randomUUIDv7(),
      Bun.randomUUIDv5("order-1", "url"),
      `${crypto.randomUUID()}x`,
    ];
    for (const key of shared) {
      const before = runs;
      const headers = { "idempotency-key": key };
      expect(await (await callWith(info, cache, { headers })).json()).toBe(`session-${before + 1}`);
      expect(await (await callWith(info, cache, { headers })).json()).toBe(`session-${before + 2}`);
    }
    expect(cache.size).toBe(0);
  });

  test("runs a signed-out call once under a random UUID: a repeat hears that it was done, and never the answer", async () => {
    let runs = 0;
    const info = buildEndpoint
      .mutation(String, { guards: [Public] })
      .body("amount", Int)
      .exec((amount) => `order-${++runs}-of-${amount}`);
    const cache = new ExpiringCache();
    const headers = { "idempotency-key": crypto.randomUUID() };
    const order = async (amount: number, more: Record<string, string> = {}) =>
      await callWith(info, cache, { headers: { ...headers, ...more }, body: { amount } });

    expect(await (await order(3)).json()).toBe("order-1-of-3");
    const repeat = await order(3);
    expect(repeat.status).toBe(409);
    const refusal = await repeat.text();
    expect(JSON.parse(refusal)).toMatchObject({ error: "base.error.alreadyDone", statusCode: 409 });
    expect(refusal).not.toContain("order-1-of-3");
    expect(cache.values).toEqual(['{"done":true}']);

    expect(await (await order(4)).json()).toBe("order-2-of-4");
    expect(await (await order(3, { authorization: "Bearer device-a" })).json()).toBe("order-3-of-3");
    expect(runs).toBe(3);
  });

  test("tells a signed-out repeat that the first still runs, and lets it run after a handler that threw", async () => {
    let runs = 0;
    const [begun, held] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(async () => {
      if (++runs > 1) return "done";
      begun.resolve();
      await held.promise;
      throw new Err.Conflict("base.error.changedMeanwhile");
    });
    const cache = new ExpiringCache();
    const headers = { "idempotency-key": crypto.randomUUID() };
    const call = async () => await callWith(info, cache, { headers });

    const first = call();
    await begun.promise;
    expect(await (await call()).json()).toMatchObject({ error: "base.error.idempotencyInFlight" });
    held.resolve();
    expect(await (await first).json()).toMatchObject({ error: "base.error.changedMeanwhile" });
    expect(await (await call()).json()).toBe("done");
    expect(await (await call()).json()).toMatchObject({ error: "base.error.alreadyDone" });
    expect(runs).toBe(2);
  });

  test("keeps nothing a signed-out call's answer said, also when it failed after the handler ran", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(IdempotencyTestAccount, { guards: [Public] }).exec(() => {
      runs++;
      return accountOf("gone");
    });
    const cache = new ExpiringCache();
    const headers = { "idempotency-key": crypto.randomUUID() };

    expect((await callWith(info, cache, { headers, live: accountLive })).status).toBe(404);
    const repeat = await callWith(info, cache, { headers, live: accountLive });
    expect(await repeat.json()).toMatchObject({ error: "base.error.alreadyDone" });
    expect(cache.values).toEqual(['{"done":true}']);
    expect(runs).toBe(1);
  });

  test("refuses a key it would have to drop, whoever sends it", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(() => `run-${++runs}`);
    const cache = new ExpiringCache();
    const longest = "k".repeat(256);
    const callOf = async (headers: Record<string, string>) => await callWith(info, cache, { headers });
    for (const headers of [{ authorization: device.authorization }, {} as Record<string, string>]) {
      const refused = await callOf({ ...headers, "idempotency-key": `${longest}k` });
      expect(refused.status).toBe(400);
      expect(await refused.json()).toMatchObject({
        error: "base.error.invalidArgument",
        data: { name: "Idempotency-Key", expected: "at most 256 characters" },
      });
    }
    expect(runs).toBe(0);
    const kept = { ...device, "idempotency-key": longest };
    expect([await (await callOf(kept)).json(), await (await callOf(kept)).json()]).toEqual(["run-1", "run-1"]);
  });

  test("keys a signed-in caller on its account: a re-issued token keeps the key, another account does not share it", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(() => `run-${++runs}`);
    const accounts: Record<string, object> = {
      "Bearer token-1": { self: { id: "user-1" }, sid: "session-1" },
      "Bearer token-2": { self: { id: "user-1" }, sid: "session-2" },
      "Bearer token-3": { self: { id: "user-2" }, sid: "session-3" },
    };
    class AccountFromToken extends middleware("idempotencyTestAccount") {
      override async use() {
        return async (context: SignalContext, next: () => Promise<unknown>) => {
          const { req } = context.getHttpContext();
          Object.assign(req, { account: accounts[req.headers.get("authorization") ?? ""] });
          return await next();
        };
      }
    }
    const middlewareMap = new Map<string, MiddlewareCls>([["idempotencyTestAccount", AccountFromToken]]);
    const cache = new ExpiringCache();
    const callAs = async (authorization: string) =>
      await (
        await callWith(info, cache, { headers: { authorization, "idempotency-key": "pay-7" }, middlewareMap })
      ).json();

    expect(await callAs("Bearer token-1")).toBe("run-1");
    expect(await callAs("Bearer token-2")).toBe("run-1");
    expect(await callAs("Bearer token-3")).toBe("run-2");
  });

  test("keys a caller no account names on its credential, sent as a bearer header or as the auth cookie", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(() => `run-${++runs}`);
    const cache = new ExpiringCache();
    const headers = { "idempotency-key": "ack-9" };

    expect(await (await callWith(info, cache, { headers: { ...headers, authorization: "Bearer tok-x" } })).json()).toBe(
      "run-1",
    );
    expect(
      await (await callWith(info, cache, { headers, cookies: { "__Host-jwt:idempotencyTest": "tok-x" } })).json(),
    ).toBe("run-1");
    expect(
      await (await callWith(info, cache, { headers, cookies: { "__Host-jwt:idempotencyTest": "tok-y" } })).json(),
    ).toBe("run-2");
  });

  test("keys no caller on a duplicated auth cookie or a retired one", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(() => `run-${++runs}`);
    const cache = new ExpiringCache();
    const callWithCookie = async (cookie: string) =>
      await (await callWith(info, cache, { headers: { cookie, "idempotency-key": "ack-dup" } })).json();

    const duplicated = "__Host-jwt:idempotencyTest=tok-x; __Host-jwt:idempotencyTest=tok-y";
    expect(await callWithCookie(duplicated)).toBe("run-1");
    expect(await callWithCookie(duplicated)).toBe("run-2");
    expect(await callWithCookie("jwt=tok-x")).toBe("run-3");
    expect(await callWithCookie("jwt=tok-x")).toBe("run-4");
    expect(await callWithCookie("jwt:idempotencyTest=tok-x")).toBe("run-5");
    expect(await callWithCookie("jwt:idempotencyTest=tok-x")).toBe("run-6");
  });

  test("reads a credential off the header as the account layer does, so a header it reads no token from is no caller", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(() => `run-${++runs}`);
    const cache = new ExpiringCache();
    const callWithHeader = async (authorization: string, cookies: Record<string, string> = {}) =>
      await (await callWith(info, cache, { headers: { authorization, "idempotency-key": "ack-3" }, cookies })).json();

    expect(await callWithHeader("bearer   tok-z")).toBe("run-1");
    expect(await callWithHeader("Bearer tok-z")).toBe("run-1");
    expect(await callWithHeader("tok-z")).toBe("run-2");
    expect(await callWithHeader("tok-z")).toBe("run-3");
    expect(await callWithHeader("Bearer tok-z extra", { "__Host-jwt:idempotencyTest": "tok-z" })).toBe("run-4");
  });

  test("runs a repeat that carries other arguments under the same key, and replays one with the same", async () => {
    let runs = 0;
    const info = buildEndpoint
      .mutation(String, { guards: [Public] })
      .body("amount", Int)
      .exec((amount) => `run-${++runs}:${amount}`);
    const cache = new ExpiringCache();
    const pay = async (amount: number) =>
      await (await callWith(info, cache, { headers: device, body: { amount } })).json();

    expect(await pay(100)).toBe("run-1:100");
    expect(await pay(900)).toBe("run-2:900");
    expect(await pay(100)).toBe("run-1:100");
  });

  test("keeps the answer as it went out: no hidden or secret value in the cache, and the repeat is the same bytes", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(IdempotencyTestAccount, { guards: [Public] }).exec(() => {
      runs++;
      return accountOf(`account-${runs}`);
    });
    const cache = new ExpiringCache();

    const first = await callWith(info, cache, { headers: device, live: accountLive });
    const repeat = await callWith(info, cache, { headers: device, live: accountLive });
    const [firstText, repeatText] = [await first.text(), await repeat.text()];
    expect([first.status, repeat.status]).toEqual([200, 200]);
    expect(repeatText).toBe(firstText);
    expect(repeat.headers.get("content-type")).toBe(first.headers.get("content-type"));
    expect(JSON.parse(firstText)).toMatchObject({
      name: "account-1",
      passwordHash: null,
      apiToken: null,
      memberSince: "Hello account-1, member since 2026-01-02",
    });
    expect(runs).toBe(1);
    expect(cache.values).toHaveLength(1);
    expect(cache.values.join()).not.toContain("hash-that-must-stay-home");
    expect(cache.values.join()).not.toContain("token-that-must-stay-home");
  });

  test("answers a repeat without re-resolving, so a resolveField reading its parent's methods and dates holds", async () => {
    const info = buildEndpoint
      .mutation(IdempotencyTestAccount, { guards: [Public] })
      .exec(() => accountOf("account-1"));
    const cache = new ExpiringCache();

    await callWith(info, cache, { headers: device, live: accountLive });
    const repeat = await callWith(info, cache, { headers: device, live: accountLive });
    expect(repeat.status).toBe(200);
    expect(await repeat.json()).toMatchObject({ memberSince: "Hello account-1, member since 2026-01-02" });
  });

  test("answers a repeat with the failure the first run answered after its handler ran, without running it again", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(IdempotencyTestAccount, { guards: [Public] }).exec(() => {
      runs++;
      return accountOf("gone");
    });
    const cache = new ExpiringCache();

    const first = await callWith(info, cache, { headers: device, live: accountLive });
    const repeat = await callWith(info, cache, { headers: device, live: accountLive });
    const failure = { error: "base.error.relationNotFound", data: { model: "idempotencyTestAccount" } };
    expect([first.status, repeat.status]).toEqual([404, 404]);
    expect(await first.json()).toMatchObject(failure);
    expect(await repeat.json()).toMatchObject(failure);
    expect(runs).toBe(1);
  });

  test("replays a missing document the first run answered after its handler ran as the same 404", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(IdempotencyTestAccount, { guards: [Public] }).exec(() => {
      runs++;
      return accountOf("vanished");
    });
    const cache = new ExpiringCache();

    const first = await callWith(info, cache, { headers: device, live: accountLive });
    const repeat = await callWith(info, cache, { headers: device, live: accountLive });
    expect([first.status, repeat.status]).toEqual([404, 404]);
    expect(await first.json()).toMatchObject({ error: "base.error.documentNotFound", statusCode: 404 });
    expect(await repeat.json()).toMatchObject({ error: "base.error.documentNotFound", statusCode: 404 });
    expect(runs).toBe(1);
    expect(Err.is(new NoDocumentError("No Document (item): x"), "base.error.documentNotFound")).toBe(true);
  });

  test("replays a coded failure the first run answered after its handler ran with its status and code", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(IdempotencyTestAccount, { guards: [Public] }).exec(() => {
      runs++;
      return accountOf("queued");
    });
    const cache = new ExpiringCache();

    const first = await callWith(info, cache, { headers: device, live: accountLive });
    const repeat = await callWith(info, cache, { headers: device, live: accountLive });
    expect([first.status, repeat.status]).toEqual([503, 503]);
    expect(await first.json()).toMatchObject({ code: "queueFull", statusCode: 503 });
    expect(await repeat.json()).toMatchObject({ error: "Service Unavailable", code: "queueFull", statusCode: 503 });
    expect(runs).toBe(1);
    expect(cache.values.join("\n")).not.toContain("tenant-7");
  });

  test("a mutation the database fails halfway names no wait, so nothing sends it again; one refused before does", async () => {
    const away = () => new DatabaseUnavailableError("databaseUnreachable", "the database is away");
    const waitOf = async (info: EndpointInfo) => {
      const answer = await callWith(info, new ExpiringCache(), { headers: device, live: accountLive });
      return [answer.status, answer.headers.get("retry-after")];
    };
    const failing = () => {
      throw away();
    };
    class AwayGuard extends guard("AwayGuard") {
      override canPass(): boolean {
        throw away();
      }
    }
    const awayInAnotherCopy = () => {
      throw new AkanError("databaseUnreachable", "away", { statusCode: 503, data: { seconds: 1 } });
    };
    for (const cutShort of [failing, awayInAnotherCopy])
      expect(await waitOf(buildEndpoint.mutation(String, { guards: [Public] }).exec(cutShort))).toEqual([503, null]);
    expect(await waitOf(buildEndpoint.query(String, { guards: [Public] }).exec(failing))).toEqual([503, "1"]);
    const guarded = buildEndpoint.mutation(String, { guards: [AwayGuard as never] }).exec(() => "never");
    expect(await waitOf(guarded)).toEqual([503, "1"]);
  });

  test.each([429, 503])(
    "a mutation whose own handler refuses a call with %d still names the wait",
    async (statusCode) => {
      const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(() => {
        throw new Err("base.error.tooManyRequests", { seconds: 5 }, { statusCode });
      });
      const answer = await callWith(info, new ExpiringCache(), { headers: device, live: accountLive });
      expect([answer.status, answer.headers.get("retry-after")]).toEqual([statusCode, "5"]);
    },
  );

  test("never deduplicates a call through MCP, whose headers belong to the JSON-RPC request", async () => {
    let runs = 0;
    const info = buildEndpoint.mutation(String, { guards: [Public] }).exec(() => `run-${++runs}`);
    const cache = new ExpiringCache();

    await callWith(info, cache, { headers: device, origin: "mcp" });
    await callWith(info, cache, { headers: device, origin: "mcp" });
    expect(runs).toBe(2);
    expect(cache.size).toBe(0);
  });
});
