import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { until } from "../../test/until";
import { type BootReadRecord, BootReads } from "./bootReads";
import { HttpClient } from "./httpClient";

const originals = { fetch: globalThis.fetch, window: globalThis.window, localStorage: globalThis.localStorage };
const origin = "https://api.test";
const storageKey = BootReads.storageKeyOf("demo");
const jwtOf = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
const jwt = jwtOf({ id: "u1", iat: 1, exp: 2 });
const signed = { Accept: "application/json", Authorization: `Bearer ${jwt}` };

let sent: { url: string; headers: Record<string, string>; signal?: AbortSignal | null }[] = [];
let listeners: Record<string, (() => void)[]> = {};
let stored: Record<string, string> = {};
const emit = (type: string) => {
  for (const listener of listeners[type] ?? []) listener();
};

beforeEach(() => {
  sent = [];
  listeners = {};
  stored = {};
  delete (globalThis as { __AKAN_BOOT_READS__?: unknown }).__AKAN_BOOT_READS__;
  delete (globalThis as { __AKAN_EARLY_READS__?: unknown }).__AKAN_EARLY_READS__;
  BootReads.install();
  const window = {
    addEventListener: (type: string, listener: () => void) => {
      listeners[type] = [...(listeners[type] ?? []), listener];
    },
    removeEventListener: (type: string, listener: () => void) => {
      listeners[type] = (listeners[type] ?? []).filter((one) => one !== listener);
    },
  };
  const localStorage = {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => {
      stored[key] = value;
    },
    removeItem: (key: string) => {
      delete stored[key];
    },
  };
  Object.defineProperty(globalThis, "window", { value: window, configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    sent.push({ url, headers: init.headers as Record<string, string>, signal: init.signal });
    return Response.json({ url, nth: sent.length });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  jest.useRealTimers();
  BootReads.forget(storageKey);
  globalThis.fetch = originals.fetch;
  Object.defineProperty(globalThis, "window", { value: originals.window, configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: originals.localStorage, configurable: true });
});

const recordOf = () => BootReads.stored(storageKey);

describe("BootReads, recording a start", () => {
  test("keeps the GETs sent until none is out for a moment, without the token", async () => {
    jest.useFakeTimers();
    BootReads.record({ storageKey, jwt });
    const self = BootReads.sent(`${origin}/api/self`, signed);
    const orgs = BootReads.sent(`${origin}/api/orgs`, { ...signed, traceparent: "00-a-b-01" });
    self?.();
    await jest.advanceTimersByTimeAsync(700);
    expect(recordOf()).toBeNull();
    orgs?.();
    await jest.advanceTimersByTimeAsync(700);

    expect(recordOf()).toEqual({
      v: 1,
      account: BootReads.accountOf(jwt),
      reads: [
        { url: `${origin}/api/self`, headers: { Accept: "application/json" }, isSigned: true },
        { url: `${origin}/api/orgs`, headers: { Accept: "application/json" }, isSigned: true },
      ],
    });
    expect(JSON.stringify(stored)).not.toContain(jwt);
    expect(BootReads.sent(`${origin}/api/late`, signed)).toBeNull();
  });

  test("is not ended by a page busy past the quiet time, whose next read was already on its way to be asked", async () => {
    BootReads.record({ storageKey, jwt });
    BootReads.sent(`${origin}/api/self`, signed)?.();
    const busyUntil = Date.now() + 900;
    while (Date.now() < busyUntil);
    setTimeout(() => BootReads.sent(`${origin}/api/orgs`, signed)?.(), 0);
    await until(recordOf);

    expect(recordOf()?.reads.map(({ url }) => url)).toEqual([`${origin}/api/self`, `${origin}/api/orgs`]);
  });

  test("ends at the visitor's first input, and leaves out a read sent under another token", () => {
    BootReads.record({ storageKey, jwt });
    BootReads.sent(`${origin}/api/self`, signed);
    BootReads.sent(`${origin}/api/other`, { Authorization: "Bearer someone-else" });
    BootReads.sent(`${origin}/api/public`, { Accept: "application/json" });
    emit("pointerdown");

    expect(recordOf()?.reads.map(({ url, isSigned }) => [url, isSigned])).toEqual([
      [`${origin}/api/self`, true],
      [`${origin}/api/public`, false],
    ]);
    expect(listeners.pointerdown).toEqual([]);
  });

  test("names the same account across a refreshed token, and another for other claims", () => {
    expect(BootReads.accountOf(jwtOf({ id: "u1", iat: 9, exp: 10 }))).toBe(BootReads.accountOf(jwt));
    expect(BootReads.accountOf(jwtOf({ id: "u2", iat: 1, exp: 2 }))).not.toBe(BootReads.accountOf(jwt));
    expect(BootReads.accountOf(null)).toBeNull();
  });

  test("forgets the record at sign-out", () => {
    BootReads.record({ storageKey, jwt });
    BootReads.sent(`${origin}/api/self`, signed);
    emit("keydown");
    expect(recordOf()).not.toBeNull();

    BootReads.forget(storageKey);
    expect(recordOf()).toBeNull();
  });
});

describe("BootReads, replaying it at the next start", () => {
  const record = (): BootReadRecord => ({
    v: 1,
    account: BootReads.accountOf(jwt),
    reads: [
      { url: `${origin}/api/self`, headers: { Accept: "application/json" }, isSigned: true },
      { url: "https://elsewhere.test/api/self", headers: {}, isSigned: true },
    ],
  });

  test("sends each read with the stored token, to the app's own origins only", () => {
    BootReads.replay(record(), { jwt, origins: [origin] });

    expect(sent.map(({ url, headers }) => [url, headers])).toEqual([[`${origin}/api/self`, signed]]);
  });

  test("hands a request for the same URL and headers the response on its way, once", async () => {
    BootReads.replay(record(), { jwt, origins: [origin] });

    expect(BootReads.take(`${origin}/api/self`, { headers: { Accept: "application/json" } })).toBeNull();
    expect(BootReads.take(`${origin}/api/self`, { method: "POST", headers: signed })).toBeNull();
    const taken = BootReads.take(`${origin}/api/self`, { headers: { ...signed, traceparent: "00-c-d-01" } });
    expect(await (await taken)?.json()).toEqual({ url: `${origin}/api/self`, nth: 1 });
    expect(BootReads.take(`${origin}/api/self`, { headers: signed })).toBeNull();
  });

  test("names the build that runs now for a read an earlier build recorded, and the app's own request finds it", async () => {
    const recorded = "application/json;akan-app=ios-1.4.1+56";
    const shell = globalThis as { __AKAN_NATIVE__?: unknown };
    shell.__AKAN_NATIVE__ = { platform: "ios", app: { version: "1.4.2", build: 57 } };
    try {
      const reads = [
        {
          url: `${origin}/api/self`,
          headers: { Accept: recorded, "Content-Type": "application/json" },
          isSigned: true,
        },
      ];
      BootReads.replay({ ...record(), reads }, { jwt, origins: [origin] });
      const answer = await new HttpClient(origin).get("/api/self", {
        headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      });
      expect(answer).toEqual({ url: `${origin}/api/self`, nth: 1 });
      expect(sent.map((read) => read.headers.Accept)).toEqual(["application/json;akan-app=ios-1.4.2+57"]);
    } finally {
      delete shell.__AKAN_NATIVE__;
    }
  });

  test("sends nothing for another account's record, nor once the app's own boot has begun", () => {
    BootReads.replay(record(), { jwt: jwtOf({ id: "u2" }), origins: [origin] });
    BootReads.replay(record(), { jwt: null, origins: [origin] });
    BootReads.record({ storageKey, jwt });
    BootReads.replay(record(), { jwt, origins: [origin] });

    expect(sent).toEqual([]);
  });

  test("lets go of what no request took once a write is sent", () => {
    BootReads.replay(record(), { jwt, origins: [origin] });
    BootReads.drop();

    expect(sent[0]?.signal?.aborted).toBe(true);
    expect(BootReads.take(`${origin}/api/self`, { headers: signed })).toBeNull();
  });

  test("keeps what no request took until the app has started, however long that takes, and ten seconds more", async () => {
    jest.useFakeTimers();
    BootReads.replay(record(), { jwt, origins: [origin] });
    await jest.advanceTimersByTimeAsync(30_000);
    BootReads.booted();
    await jest.advanceTimersByTimeAsync(9_000);
    expect(sent[0]?.signal?.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1_500);
    expect(sent[0]?.signal?.aborted).toBe(true);
    expect(BootReads.take(`${origin}/api/self`, { headers: signed })).toBeNull();

    BootReads.replay(record(), { jwt, origins: [origin] });
    await jest.advanceTimersByTimeAsync(61_000);
    expect(sent[1]?.signal?.aborted).toBe(true);
  });

  test("rejects a taker whose own signal aborts, and aborts the read", async () => {
    globalThis.fetch = ((url: string, init: RequestInit = {}) => {
      sent.push({ url, headers: init.headers as Record<string, string>, signal: init.signal });
      return new Promise<Response>(() => undefined);
    }) as unknown as typeof fetch;
    BootReads.replay(record(), { jwt, origins: [origin] });
    const caller = new AbortController();
    const taken = BootReads.take(`${origin}/api/self`, { headers: signed, signal: caller.signal });
    caller.abort(new Error("left"));

    await expect(taken).rejects.toThrow("left");
    expect(sent[0]?.signal?.aborted).toBe(true);
  });
});

describe("HttpClient over BootReads", () => {
  test("a GET takes the early response instead of sending, and is recorded for the next start", async () => {
    const http = new HttpClient(origin);
    BootReads.replay(
      {
        v: 1,
        account: null,
        reads: [
          {
            url: `${origin}/api/self`,
            headers: { Accept: "application/json", "Content-Type": "application/json" },
            isSigned: false,
          },
        ],
      },
      { jwt: null, origins: [origin] },
    );
    BootReads.record({ storageKey, jwt: null });

    expect(await http.get<{ url: string; nth: number }>("/api/self")).toEqual({ url: `${origin}/api/self`, nth: 1 });
    expect(await http.get<{ url: string; nth: number }>("/api/self")).toEqual({ url: `${origin}/api/self`, nth: 2 });
    emit("pointerdown");
    expect(recordOf()?.reads.map(({ url }) => url)).toEqual([`${origin}/api/self`]);
  });

  test("a write drops the early responses, so the read after it is sent anew", async () => {
    const http = new HttpClient(origin);
    BootReads.replay(
      {
        v: 1,
        account: null,
        reads: [
          {
            url: `${origin}/api/self`,
            headers: { Accept: "application/json", "Content-Type": "application/json" },
            isSigned: false,
          },
        ],
      },
      { jwt: null, origins: [origin] },
    );

    await http.post("/api/rename", { name: "x" });
    expect(await http.get<{ url: string; nth: number }>("/api/self")).toMatchObject({ nth: 3 });
  });
});
