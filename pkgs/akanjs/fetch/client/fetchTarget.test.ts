import { afterEach, describe, expect, jest, test } from "bun:test";
import { AbortSignals } from "akanjs/common";
import { FetchClient } from "./fetchClient";
import { FetchTarget } from "./fetchTarget";
import { HttpClient } from "./httpClient";
import { WsClient } from "./wsClient";

const originalFetch = globalThis.fetch;
const originalWebSocket = globalThis.WebSocket;

class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static opened: FakeSocket[] = [];
  readyState = FakeSocket.CONNECTING;
  binaryType = "blob";
  sent: Record<string, unknown>[] = [];
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.opened.push(this);
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.({});
  }
  close(code = 1000, reason = "closed") {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({ code, reason });
  }
  send(frame: string) {
    this.sent.push(JSON.parse(frame) as Record<string, unknown>);
  }
}

const useFakeSockets = () => {
  FakeSocket.opened = [];
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
};

const hangingRequests = () => {
  const requests: { url: string; headers: Headers }[] = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    requests.push({ url: String(url), headers: new Headers(init?.headers) });
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject((init.signal as AbortSignal).reason));
    });
  }) as typeof globalThis.fetch;
  return requests;
};

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.WebSocket = originalWebSocket;
  FetchClient.resetSharedClient();
  FetchClient.resetSharedRegistry();
});

describe("HttpClient.abort", () => {
  test("ends every request out with its reason, and sends none after", async () => {
    const requests = hangingRequests();
    const client = new HttpClient("https://hub.example/api");
    const reason = new DOMException("switched", "AbortError");
    const pending = client.get("/me").catch((error: unknown) => error);
    const caller = new AbortController();
    const own = client.get("/feed", { signal: caller.signal }).catch((error: unknown) => error);
    client.abort(reason);
    expect(await pending).toBe(reason);
    expect(await own).toBe(reason);
    expect(caller.signal.aborted).toBe(false);
    expect(await client.get("/later").catch((error: unknown) => error)).toBe(reason);
    expect(requests.map(({ url }) => url)).toEqual(["https://hub.example/api/me", "https://hub.example/api/feed"]);
    expect(AbortSignals.isAbort(reason)).toBe(true);
  });

  test("leaves a call that names another server alone", async () => {
    hangingRequests();
    const client = new HttpClient("https://hub.example/api");
    const caller = new AbortController();
    const ended: string[] = [];
    const calls = ["https://acme.hub.example/api", "https://hub.example/other"].map((baseUrl) =>
      client.get("/me", { baseUrl, signal: caller.signal }).catch(() => ended.push(baseUrl)),
    );
    client.abort();
    await calls[1];
    expect(ended).toEqual(["https://hub.example/other"]);
    caller.abort();
    await calls[0];
  });
});

describe("WsClient.retarget", () => {
  test("reconnects at the next server with no token, room or queued message of the last one", () => {
    useFakeSockets();
    const client = new WsClient("wss://hub.example/api/ws").configure({ reconnect: { min: 60_000, jitter: 0 } });
    const lifecycle: string[] = [];
    client.on("connect", () => lifecycle.push("connect"));
    client.on("disconnect", () => lifecycle.push("disconnect"));
    client.setJwt("jwt-of-hub");
    client.subscribe({ key: "orgRoom", data: ["org-a"], handleEvent: () => undefined });
    client.connect();
    const hub = FakeSocket.opened[0];
    hub.open();
    hub.readyState = FakeSocket.CLOSING;
    client.emit("typing", ["queued while closing"]);

    client.retarget("wss://acme.hub.example/api/ws");
    expect(client.url).toBe("wss://acme.hub.example/api/ws");
    expect(hub.readyState).toBe(FakeSocket.CLOSED);
    const org = FakeSocket.opened[1];
    expect(org.url).toBe("wss://acme.hub.example/api/ws");
    org.open();
    expect(org.sent).toEqual([]);
    expect(lifecycle).toEqual(["connect", "connect"]);

    client.setJwt("jwt-of-acme");
    expect(org.sent).toEqual([{ key: "__auth", data: ["jwt-of-acme"], token: expect.any(Number) }]);
    expect(hub.sent.some((frame) => JSON.stringify(frame).includes("jwt-of-acme"))).toBe(false);
  });

  test("leaves a socket that was never asked to connect closed, and the same URL alone", () => {
    useFakeSockets();
    const idle = new WsClient("wss://hub.example/api/ws");
    idle.retarget("wss://acme.hub.example/api/ws");
    expect(FakeSocket.opened).toHaveLength(0);

    const live = new WsClient("wss://hub.example/api/ws");
    live.connect();
    live.retarget("wss://hub.example/api/ws");
    expect(FakeSocket.opened).toHaveLength(1);
    expect(FakeSocket.opened[0]?.readyState).toBe(FakeSocket.CONNECTING);

    const lazy = new WsClient("wss://hub.example/api/ws");
    lazy.connectOnUse();
    lazy.retarget("wss://acme.hub.example/api/ws");
    expect(FakeSocket.opened).toHaveLength(1);
    lazy.emit("typing", ["first use"]);
    expect(FakeSocket.opened.at(-1)?.url).toBe("wss://acme.hub.example/api/ws");
  });
});

describe("FetchTarget.configureWs", () => {
  test("sets how often every server is asked, on open sockets and on those opened later", () => {
    const scope = globalThis as { document?: unknown };
    const { document } = scope;
    useFakeSockets();
    jest.useFakeTimers();
    scope.document = { visibilityState: "visible", addEventListener: () => undefined };
    const target = new FetchTarget("https://app.example");
    const pings = () => FakeSocket.opened.map(({ sent }) => sent.filter(({ key }) => key === "__ping").length);
    try {
      target.ws.connect();
      FakeSocket.opened[0].open();
      target.configureWs({ heartbeat: { everyMs: 10_000, silenceMs: 15_000 } });
      target.wsOf("https://hub.example");
      FakeSocket.opened[1].open();
      jest.advanceTimersByTime(10_000);
      expect(pings()).toEqual([1, 1]);
      target.configureWs({ outboxLimit: 5 });
      jest.advanceTimersByTime(10_000);
      expect(pings()).toEqual([2, 2]);
      target.ws.configure({ heartbeat: undefined });
      jest.advanceTimersByTime(4_000);
      const asked = pings();
      jest.advanceTimersByTime(10_000);
      expect(pings()).toEqual([asked[0], asked[1] + 1]);
    } finally {
      target.disconnect();
      jest.useRealTimers();
      scope.document = document;
    }
  });
});

describe("FetchClient.setOrigin", () => {
  test("calls the next server without the last one's token, and abandons what it had out", async () => {
    useFakeSockets();
    const requests = hangingRequests();
    const client = new FetchClient("https://hub.example/api");
    client.http.setTimeout(30_000);
    client.setJwt("jwt-of-hub");
    client.connect();
    const before = client.http;
    const pending = before.get("/me", { headers: { authorization: "Bearer jwt-of-hub" } }).catch((e: unknown) => e);

    client.setOrigin("https://acme.hub.example/api");
    const abandoned = await pending;
    expect(AbortSignals.isAbort(abandoned)).toBe(true);
    expect(client.origin).toBe("https://acme.hub.example/api");
    expect(client.http).not.toBe(before);
    expect(client.http.baseUrl).toBe("https://acme.hub.example/api");
    expect(client.http.timeout).toBe(30_000);
    expect(client.jwt).toBeNull();
    expect(FakeSocket.opened.map(({ url }) => url)).toEqual([
      "wss://hub.example/api/ws",
      "wss://acme.hub.example/api/ws",
    ]);

    void client.http.get("/me").catch(() => undefined);
    expect(requests.at(-1)?.url).toBe("https://acme.hub.example/api/me");
    expect(requests.at(-1)?.headers.get("authorization")).toBeNull();

    client.setOrigin("https://acme.hub.example/api/");
    expect(FakeSocket.opened).toHaveLength(2);
  });

  test("a tab's shared client keeps serving builds made after the switch", () => {
    const { window } = globalThis as { window?: unknown };
    Object.assign(globalThis, { window: {} });
    try {
      const instanceOf = (origin: string) => FetchClient.build({}, {}, { origin }).fetch.instance as FetchClient;
      const shared = instanceOf("https://hub.example/api");
      shared.setOrigin("https://acme.hub.example/api");
      expect(instanceOf("https://acme.hub.example/api")).toBe(shared);
      expect(instanceOf("https://hub.example/api")).not.toBe(shared);
    } finally {
      Object.assign(globalThis, { window });
    }
  });
});
