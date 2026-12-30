import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import * as base from "akanjs/base";
import { AkanError, Any, DataList, getEnv, ID, Int, Upload } from "akanjs/base";
import {
  AbortSignals,
  Err,
  fileUploadContract,
  Logger,
  sessionTokenContract,
  websocketBinaryFrameContract,
  websocketBinaryMessageContract,
  websocketCredentialContract,
} from "akanjs/common";
import { ConstantRegistry, MAX_PAGE_SIZE, via } from "akanjs/constant";
import {
  buildEndpoint,
  type DatabaseSignal,
  type EndpointCls,
  type EndpointInfo,
  HostContext,
  HttpExecutionContext,
  isExceptionLike,
  type SerializedArg,
  type SerializedEndpoint,
  type SerializedSignal,
  SignalFailure,
  type SliceCls,
} from "akanjs/signal";
import { TraceContext } from "../common/TraceContext";
import { liveReadHeader } from "../common/websocketContract";
import { CallerHops } from "../signal/callerHops";
import { AppScope } from "./appScope";
import { type FetchBridgeCall, FetchClient, type FetchProxy } from "./client/fetchClient";
import { HttpClient } from "./client/httpClient";
import type { LiveRoomReads } from "./client/liveReads";
import { ReadRound } from "./client/readRound";
import { type ErrorResponsePayload, type RestoredError, restoreRemoteError } from "./client/remoteError";
import { WsClient } from "./client/wsClient";
import type { FetchClientType, FetchTypeOfSignal, MergeAllFetchTypes, SliceMeta } from "./fetchType";
import {
  cacheTag,
  cookies,
  createRequestStore,
  getRequest,
  getRequestDynamicUsage,
  getRequestPolicy,
  getRequestStore,
  getRequestTheme,
  headers,
  memoizeRequestQuery,
  requestStorage,
  setRequestTheme,
  untrackedCookies,
  untrackedHeaders,
  untrackedRequest,
  updateRequestPolicy,
} from "./requestStorage";
import { StaleReads } from "./staleReads";
import { StreamedRead } from "./streamedRead";

type Equal<Left, Right> =
  (<Type>() => Type extends Left ? 1 : 2) extends <Type>() => Type extends Right ? 1 : 2 ? true : false;
// What a type carries, where `Equal` (identity) would tell an intersection apart from the object it resolves to.
type Mutual<Left, Right> = [Left] extends [Right] ? ([Right] extends [Left] ? true : false) : false;
type Expect<Type extends true> = Type;
type TypeRegressionBaseFetch = {
  sharedEndpoint: () => "base";
  baseOnlyEndpoint: () => "base-only";
};
type TypeRegressionAppFetch = {
  sharedEndpoint: () => "app";
  appOnlyEndpoint: () => "app-only";
};
type TypeRegressionBaseSlice = {
  baseList: SliceMeta;
};
type TypeRegressionAppSlice = {
  appList: SliceMeta;
};
type TypeRegressionMergedFetch = MergeAllFetchTypes<
  readonly [
    FetchProxy<TypeRegressionBaseFetch, TypeRegressionBaseSlice>,
    FetchProxy<TypeRegressionAppFetch, TypeRegressionAppSlice>,
  ]
>;
type TypeRegressionFetchClient = FetchClientType<
  readonly [
    FetchProxy<TypeRegressionBaseFetch, TypeRegressionBaseSlice>,
    FetchProxy<TypeRegressionAppFetch, TypeRegressionAppSlice>,
  ]
>;
type _FetchProxyTypeMarkerRegression = Expect<
  Equal<FetchTypeOfSignal<FetchProxy<TypeRegressionBaseFetch>>, TypeRegressionBaseFetch>
>;
type _FetchProxyMergeOverrideRegression = Expect<Equal<ReturnType<TypeRegressionMergedFetch["sharedEndpoint"]>, "app">>;
type _FetchProxyMergeRetainsBaseRegression = Expect<
  Equal<ReturnType<TypeRegressionFetchClient["baseOnlyEndpoint"]>, "base-only">
>;
type _FetchProxySliceMetaRetainsBaseRegression = Expect<
  Equal<TypeRegressionFetchClient["slice"]["baseList"], SliceMeta>
>;
type _FetchProxySliceMetaRetainsAppRegression = Expect<Equal<TypeRegressionFetchClient["slice"]["appList"], SliceMeta>>;
type TypeRegressionSharedUser = { id: string };
type TypeRegressionAppUser = TypeRegressionSharedUser & { githubInfo: { login: string } };
type TypeRegressionUserEndpoint = EndpointCls<
  never,
  {
    // The trailing `false` is `Nullable`, whose `boolean` default would make this guard assert `… | null`.
    getSelf: EndpointInfo<
      "query",
      Record<string, unknown>,
      [],
      [],
      [],
      [],
      StringConstructor,
      TypeRegressionSharedUser,
      TypeRegressionSharedUser,
      false
    >;
  }
>;
type TypeRegressionUserSlice = SliceCls & {
  srv: {
    cnst: {
      _Full: TypeRegressionAppUser;
      _Light: Pick<TypeRegressionAppUser, "id">;
      _Insight: { count: number };
    };
  };
};
type TypeRegressionUserFetch = FetchTypeOfSignal<
  DatabaseSignal<never, TypeRegressionUserEndpoint, TypeRegressionUserSlice, never>
>;
type _DatabaseEndpointReturnExtendsToAppFullRegression = Expect<
  Mutual<Awaited<ReturnType<TypeRegressionUserFetch["getSelf"]>>, TypeRegressionAppUser>
>;
type TypeRegressionOpenEndpoint = EndpointCls<
  never,
  {
    iceServers: ReturnType<ReturnType<typeof buildEndpoint.query<typeof Any>>["exec"]>;
    iceServerList: ReturnType<ReturnType<typeof buildEndpoint.mutation<[typeof Any]>>["exec"]>;
  }
>;
type TypeRegressionOpenFetch = FetchTypeOfSignal<
  DatabaseSignal<never, TypeRegressionOpenEndpoint, TypeRegressionUserSlice, never>
>;
type _AnyEndpointReturnStaysOpenRegression = Expect<
  Equal<Awaited<ReturnType<TypeRegressionOpenFetch["iceServers"]>>, unknown>
>;
type _AnyListEndpointReturnStaysOpenRegression = Expect<
  Equal<Awaited<ReturnType<TypeRegressionOpenFetch["iceServerList"]>>, unknown[]>
>;

type FetchCall = { url: string; init?: RequestInit };
const originalFetch = globalThis.fetch;
const originalWebSocket = globalThis.WebSocket;
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;
const originalSetInterval = globalThis.setInterval;
const originalClearInterval = globalThis.clearInterval;
const originalEnv = {
  appName: process.env.AKAN_PUBLIC_APP_NAME,
  repoName: process.env.AKAN_PUBLIC_REPO_NAME,
  serveDomain: process.env.AKAN_PUBLIC_SERVE_DOMAIN,
  operationMode: process.env.AKAN_PUBLIC_OPERATION_MODE,
};
const fetchCalls: FetchCall[] = [];
const jsonResponses: unknown[] = [];
const responseStatuses: number[] = [];
const rawResponses: (Response | Error)[] = [];

const setMockFetch = () => {
  fetchCalls.length = 0;
  jsonResponses.length = 0;
  rawResponses.length = 0;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    fetchCalls.push({ url: String(url), init });
    if (rawResponses.length) {
      const next = rawResponses.shift();
      if (next instanceof Error) throw next;
      return next as Response;
    }
    const value = jsonResponses.length ? jsonResponses.shift() : { ok: true };
    const status = responseStatuses.length ? responseStatuses.shift() : 200;
    return Response.json(value, { status });
  }) as typeof fetch;
};
const setHangingFetch = () => {
  const signals: (AbortSignal | null | undefined)[] = [];
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    signals.push(init?.signal);
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject((init.signal as AbortSignal).reason));
    });
  }) as typeof globalThis.fetch;
  return signals;
};
const setAnsweringFetch = () => {
  const signals: (AbortSignal | null | undefined)[] = [];
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    signals.push(init?.signal);
    return Promise.resolve(new Response("{}", { headers: { "content-type": "application/json" } }));
  }) as typeof globalThis.fetch;
  return signals;
};
const setGatedFetch = () => {
  const requests: { url: string; signal?: AbortSignal | null; answer: (value: unknown) => void }[] = [];
  globalThis.fetch = ((url: string, init?: RequestInit) =>
    new Promise((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject((init.signal as AbortSignal).reason));
      requests.push({ url: String(url), signal: init?.signal, answer: (value) => resolve(Response.json(value)) });
    })) as typeof globalThis.fetch;
  return requests;
};
//? A fixed delay loses to a stalled event loop: the timers it outwaits fire in its pass and schedule theirs after it.
const waitUntil = async (done: () => boolean) => {
  for (let tries = 0; !done() && tries < 1000; tries += 1) {
    await new Promise((resolve) => originalSetTimeout(resolve, 1));
  }
};
const captureWarnings = async (run: (warnings: string[]) => Promise<void>) => {
  const originalConsoleWarn = console.warn;
  const warnings: string[] = [];
  console.warn = ((message: string) => {
    warnings.push(message);
  }) as typeof console.warn;
  try {
    await run(warnings);
  } finally {
    console.warn = originalConsoleWarn;
  }
};
const setAkanPublicEnv = () => {
  process.env.AKAN_PUBLIC_APP_NAME = "fetchTest";
  process.env.AKAN_PUBLIC_REPO_NAME = "akan";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.test";
  process.env.AKAN_PUBLIC_OPERATION_MODE = "local";
};

afterEach(() => {
  FetchClient.resetSharedRegistry();
  FetchClient.resetSharedClient();
  globalThis.fetch = originalFetch;
  globalThis.WebSocket = originalWebSocket;
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
  globalThis.setInterval = originalSetInterval;
  globalThis.clearInterval = originalClearInterval;
  setSystemTime();
  if (originalEnv.appName === undefined) delete process.env.AKAN_PUBLIC_APP_NAME;
  else process.env.AKAN_PUBLIC_APP_NAME = originalEnv.appName;
  if (originalEnv.repoName === undefined) delete process.env.AKAN_PUBLIC_REPO_NAME;
  else process.env.AKAN_PUBLIC_REPO_NAME = originalEnv.repoName;
  if (originalEnv.serveDomain === undefined) delete process.env.AKAN_PUBLIC_SERVE_DOMAIN;
  else process.env.AKAN_PUBLIC_SERVE_DOMAIN = originalEnv.serveDomain;
  if (originalEnv.operationMode === undefined) delete process.env.AKAN_PUBLIC_OPERATION_MODE;
  else process.env.AKAN_PUBLIC_OPERATION_MODE = originalEnv.operationMode;
  fetchCalls.length = 0;
  jsonResponses.length = 0;
  responseStatuses.length = 0;
  rawResponses.length = 0;
});

const arg = (type: SerializedArg["type"], name: string, extra: Partial<SerializedArg> = {}): SerializedArg => ({
  type,
  name,
  refName: "String",
  ...extra,
});

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;

  constructor(
    readonly url: string,
    readonly options?: { headers?: Record<string, string>; tls?: unknown },
  ) {
    FakeWebSocket.instances.push(this);
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.({});
  }

  receive(data: unknown) {
    this.onmessage?.({ data: typeof data === "string" ? data : JSON.stringify(data) });
  }

  receiveBinary(frame: Uint8Array) {
    this.onmessage?.({ data: frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength) });
  }

  close(code = 1000, reason = "closed") {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code, reason });
  }

  send(data: string) {
    this.sent.push(data);
  }
}

class TestErr extends Error {
  readonly error: string;
  readonly statusCode?: number;
  readonly data?: Record<string, unknown>;
  readonly details?: unknown;
  readonly path?: string;
  readonly timestamp?: string;

  constructor(
    key: string,
    data?: Record<string, unknown>,
    option: { statusCode?: number; details?: unknown; path?: string; timestamp?: string } = {},
  ) {
    super(key);
    this.error = key;
    this.statusCode = option.statusCode ?? 400;
    this.data = data;
    this.details = option.details;
    this.path = option.path;
    this.timestamp = option.timestamp;
  }

  static fromJSON(payload: {
    error: string;
    statusCode?: number;
    data?: Record<string, unknown>;
    details?: unknown;
    path?: string;
    timestamp?: string;
  }) {
    return new TestErr(payload.error, payload.data, payload);
  }
}

const setFakeWebSocket = () => {
  FakeWebSocket.instances = [];
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  Object.assign(globalThis.WebSocket, {
    CONNECTING: FakeWebSocket.CONNECTING,
    OPEN: FakeWebSocket.OPEN,
    CLOSING: FakeWebSocket.CLOSING,
    CLOSED: FakeWebSocket.CLOSED,
  });
};

const subscribeTokenOf = (ws: FakeWebSocket, data: unknown[]) =>
  ws.sent
    .map((frame) => JSON.parse(frame) as { data?: unknown[]; subscribe?: boolean; token?: number })
    .findLast((frame) => frame.subscribe && JSON.stringify(frame.data) === JSON.stringify(data))?.token;

const FetchTestNested = via((f) => ({
  label: f(String),
}));
ConstantRegistry.buildScalar("fetchTestNested", FetchTestNested, { FetchTestNested });
const FetchTestInput = via((f) => ({
  title: f(String),
  count: f(Int, { default: 0 }),
  nested: f(FetchTestNested),
}));
const FetchTestObject = via(FetchTestInput, (f) => ({
  memo: f(String).optional(),
}));
const FetchTestLight = via(FetchTestObject, ["title"] as const, () => ({}));
const FetchTestFull = via(FetchTestObject, FetchTestLight, () => ({}));
const FetchTestInsight = via(FetchTestFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
}));
ConstantRegistry.buildModel(
  "fetchTestItem",
  FetchTestInput,
  FetchTestObject,
  FetchTestFull,
  FetchTestLight,
  FetchTestInsight,
  {
    FetchTestInput,
    FetchTestObject,
    FetchTestLight,
    FetchTestFull,
    FetchTestInsight,
  },
);

const serviceSignal: SerializedSignal = {
  endpoint: {
    getThing: {
      type: "query",
      path: "/custom/:id",
      args: [
        arg("param", "id", { refName: "ID" }),
        arg("search", "tags", { arrDepth: 1 }),
        arg("search", "empty", { nullable: true }),
      ],
      returns: { refName: "String" },
    },
    createThing: {
      type: "mutation",
      args: [arg("body", "title"), arg("body", "count", { refName: "Int" })],
      returns: { refName: "fetchTestItem", modelType: "full" },
    },
    uploadThing: {
      type: "mutation",
      args: [arg("upload", "file", { refName: "Upload" }), arg("body", "title")],
      returns: { refName: "String" },
    },
    sendThing: {
      type: "message",
      args: [arg("msg", "text")],
      returns: { refName: "String" },
    },
    roomThing: {
      type: "pubsub",
      args: [arg("room", "roomId")],
      returns: { refName: "fetchTestItem", modelType: "light" },
    },
    streamThing: {
      type: "pubsub",
      args: [arg("room", "channel")],
      returns: { refName: "Binary" },
    },
  },
};

const databaseSignal: SerializedSignal = {
  prefix: "fetchTest",
  getGuards: ["Public"],
  cruGuards: ["Admin"],
  slice: {
    "": {
      args: [
        arg("search", "queryKey", { refName: "String", nullable: true, oneOf: ["any", "byTitle"] }),
        arg("search", "args", { refName: "Any", nullable: true }),
      ],
    },
    byOwner: { args: [arg("param", "ownerId", { refName: "ID" })], guards: ["Public"] },
    inRoot: {
      args: [arg("param", "rootId", { refName: "ID" })],
      guards: ["Public"],
      live: { sort: ["latest"] },
    },
  },
  filter: {
    sortKeys: ["latest", "oldest"],
    filter: {
      byTitle: [arg("param", "title")],
    },
  },
  endpoint: {
    custom: {
      type: "query",
      args: [arg("search", "q")],
      returns: { refName: "String" },
    },
  },
};

describe("HttpClient", () => {
  test("gives up on a request nothing answers, as the slow-server error rather than a bare abort", async () => {
    const client = new HttpClient("http://127.0.0.1:1");
    setHangingFetch();
    const failure = await client.get("/slow", { timeout: 10 }).catch((error: unknown) => error);
    expect((failure as { statusCode?: number }).statusCode).toBe(408);
    expect((failure as Error).message).toBe("base.error.gatewayTimeout");
  });

  test("leaves an upload without a deadline, since a large body on a slow uplink is working", async () => {
    const client = new HttpClient("http://127.0.0.1:1", { timeout: 10 });
    const signals = setHangingFetch();
    const form = new FormData();
    form.set("files", new Blob(["x"]));
    const upload = client.post("/upload", form).catch((error: unknown) => error);
    const plain = await client.post("/plain", { title: "x" }).catch((error: unknown) => error);
    expect((plain as RestoredError).statusCode).toBe(408);
    expect(signals[0]?.aborted).toBe(false);
    const reason = new DOMException("switched", "AbortError");
    client.abort(reason);
    expect(await upload).toBe(reason);
  });

  test("sends a record as a form where the caller's header says one, and as JSON elsewhere", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: async (req) => Response.json({ type: req.headers.get("content-type"), body: await req.text() }),
    });
    try {
      const client = new HttpClient(server.url.origin);
      const data = { grant_type: "client_credentials", scope: ["a b", "c"], state: null, count: 2 };
      const form = { headers: { "content-type": "application/x-www-form-urlencoded" } };

      expect(await client.post<unknown>("/token", data, form)).toEqual({
        type: "application/x-www-form-urlencoded",
        body: "grant_type=client_credentials&scope=a+b&scope=c&count=2",
      });
      expect(await client.post<unknown>("/json", { count: 2 })).toEqual({
        type: "application/json",
        body: '{"count":2}',
      });
    } finally {
      await server.stop(true);
    }
  });

  test("builds paths, urls, and bodies", () => {
    const argMap = new Map<string, unknown>([
      ["id", "id-1"],
      ["tags", ["a", "b"]],
      ["q", "hello"],
    ]);

    expect(HttpClient.makePath("getThing", [], undefined)).toBe("/getThing");
    expect(HttpClient.makePath("getThing", [arg("param", "id"), arg("param", "childId")], "api")).toBe(
      "/api/getThing/:id/:childId",
    );
    expect(
      HttpClient.makeUrl("/items/:id/:missing", [arg("search", "tags", { arrDepth: 1 }), arg("search", "q")], argMap),
    ).toBe("/items/id-1/:missing?tags=a&tags=b&q=hello");
    expect(HttpClient.makeUrl("/items", [arg("search", "empty", { nullable: true })], new Map())).toBe("/items");
    expect(
      HttpClient.makeUrl(
        "/search/:text",
        [arg("search", "q")],
        new Map([
          ["text", "a/b?c#d %"],
          ["q", "x"],
        ]),
      ),
    ).toBe("/search/a%2Fb%3Fc%23d%20%25?q=x");
    // `Any` has a structure the query string cannot spell, and `String(value)` would send "[object Object]".
    expect(
      HttpClient.makeUrl(
        "/items",
        [arg("search", "args", { refName: "Any", nullable: true })],
        new Map<string, unknown>([["args", ["a", 2, null]]]),
      ),
    ).toBe(`/items?args=${encodeURIComponent('["a",2,null]')}`);
    // Unspellable in JSON, it stringifies to `undefined`, which `set` would send as "undefined" and the reader 400s.
    expect(
      HttpClient.makeUrl(
        "/items",
        [arg("search", "args", { refName: "Any", nullable: true })],
        new Map<string, unknown>([["args", () => ["a"]]]),
      ),
    ).toBe("/items");
    expect(
      FetchClient.makeHttpUrl(
        "ping",
        { type: "query", args: [], returns: { refName: "String" } },
        undefined,
        new Map(),
      ),
    ).toBe("/ping");
    expect(
      FetchClient.makeHttpUrl(
        "createUser",
        { type: "mutation", args: [], returns: { refName: "String" } },
        "user",
        new Map(),
      ),
    ).toBe("/user/createUser");
    expect(
      HttpClient.makeBody(
        [arg("body", "title"), arg("body", "optional", { nullable: true })],
        [],
        new Map([["title", "T"]]),
      ),
    ).toEqual({
      title: "T",
      optional: undefined,
    });
    expect(() => HttpClient.makeBody([arg("body", "title")], [], new Map())).toThrow("Argument title is required");

    const blob = new Blob(["hello"]);
    const formData = HttpClient.makeBody([], [arg("upload", "file", { refName: "Upload" })], new Map([["file", blob]]));
    expect(formData).toBeInstanceOf(FormData);
    expect((formData as FormData).get("file")).toBeInstanceOf(Blob);

    // FileList is browser-only — Bun has no global for it, so stand one up to cover the array-like path.
    const files = [new File(["a"], "a.txt"), new File(["b"], "b.txt")];
    class FakeFileList {
      0 = files[0];
      1 = files[1];
      length = 2;
    }
    const globalWithFileList = globalThis as { FileList?: unknown };
    globalWithFileList.FileList = FakeFileList;
    const uploadArg = [arg("upload", "files", { refName: "Upload", arrDepth: 1 })];
    try {
      for (const value of [files, new FakeFileList()]) {
        const uploaded = HttpClient.makeBody([], uploadArg, new Map([["files", value]])) as FormData;
        expect(uploaded.getAll("files")).toHaveLength(2);
        expect(uploaded.getAll("files").every((file) => file instanceof File)).toBe(true);
      }
    } finally {
      delete globalWithFileList.FileList;
    }
  });

  test("quotes a multipart string bound for anything but a String or ID, so the server's JSON parse gives it back", async () => {
    const info = buildEndpoint
      .mutation(Boolean, { fileUpload: true })
      .body("file", [Upload])
      .body("payload", Any)
      .body("list", Any)
      .body("label", String)
      .body("ownerId", ID)
      .body("count", Int)
      .body("tags", [String]);
    const sent = new Map<string, unknown>([
      ["file", [new File(["x"], "x.txt")]],
      ["payload", "42"],
      ["list", "[1]"],
      ["label", "123"],
      ["ownerId", "64a0000000000000000000a1"],
      ["count", 3],
      ["tags", ["1", "x"]],
    ]);
    const form = HttpClient.makeBody(
      [
        arg("body", "payload", { refName: "Any" }),
        arg("body", "list", { refName: "Any" }),
        arg("body", "label"),
        arg("body", "ownerId", { refName: "ID" }),
        arg("body", "count", { refName: "Int" }),
        arg("body", "tags", { arrDepth: 1 }),
      ],
      [arg("body", "file", { refName: "Upload", arrDepth: 1 })],
      sent,
    ) as FormData;
    const request = {
      url: "http://localhost/api/upload",
      params: {},
      body: {},
      headers: new Headers({ "content-type": "multipart/form-data; boundary=x" }),
      formData: async () => form,
    } as unknown as Bun.BunRequest;

    const [files, ...values] = await new HttpExecutionContext(request).getArgs(info);

    expect((files as File[]).map((file) => file.name)).toEqual(["x.txt"]);
    expect(values).toEqual(["42", "[1]", "123", "64a0000000000000000000a1", 3, ["1", "x"]]);
  });

  test("retries a restart, an unreachable server and a 429, and a mutation under one minted Idempotency-Key", async () => {
    setMockFetch();
    const fast = { min: 1, jitter: 0 };
    rawResponses.push(
      new Response("<html>bad gateway</html>", { status: 502 }),
      new TypeError("fetch failed") as unknown as Response,
      Response.json({ ok: "query" }),
    );
    const client = new HttpClient("https://api.example");
    expect(await client.get<{ ok: string }>("/items", { retry: fast })).toEqual({ ok: "query" });
    expect(fetchCalls).toHaveLength(3);

    fetchCalls.length = 0;
    rawResponses.push(
      Response.json({ error: "base.error.gatewayTimeout", statusCode: 504 }, { status: 504 }),
      Response.json({ ok: "mutation" }),
    );
    expect(await client.post<{ ok: string }>("/ack", { id: "c1" }, { retry: fast })).toEqual({ ok: "mutation" });
    const keyOf = (call?: FetchCall) => new Headers(call?.init?.headers as HeadersInit).get("Idempotency-Key");
    const keys = fetchCalls.map(keyOf);
    expect(keys[0]).toBeString();
    expect(keys[1]).toBe(keys[0] ?? "");

    fetchCalls.length = 0;
    rawResponses.push(Response.json({ error: "base.error.notFound", statusCode: 404 }, { status: 404 }));
    await expect(client.get("/missing", { retry: fast })).rejects.toMatchObject({ statusCode: 404 });
    rawResponses.push(new Response("down", { status: 503 }));
    await expect(client.post("/ack", { id: "c2" })).rejects.toMatchObject({ statusCode: 503 });
    expect(fetchCalls).toHaveLength(2);
    expect(keyOf(fetchCalls[1])).toBeNull();
  });

  test("waits out a 429's Retry-After and stops after the attempts it was given", () => {
    const limited = Object.assign(new Error("limited"), { error: "base.error.tooManyRequests", data: { seconds: 2 } });
    expect(HttpClient.retryWait(limited, 1, { min: 10, jitter: 0 })).toBe(2_000);
    const restarting = Object.assign(new Error("restarting"), { error: "base.error.serverUnavailable" });
    expect(HttpClient.retryWait(restarting, 2, { min: 100, jitter: 0 })).toBe(200);
    expect(HttpClient.retryWait(restarting, 1, { min: undefined, jitter: 0 })).toBe(500);
    expect(HttpClient.retryWait(restarting, 3, { attempts: 3 })).toBeNull();
    expect(HttpClient.retryWait(new Error("caller aborted"), 1, {})).toBeNull();
  });

  test("spends one deadline across every try and wait, and gives up on a wait that would outlast it", async () => {
    const client = new HttpClient("http://127.0.0.1:1");
    const signals = setHangingFetch();
    const timedOut = await client.get("/slow", { timeout: 30, retry: { min: 1, jitter: 0 } }).catch((error) => error);
    expect((timedOut as RestoredError).statusCode).toBe(408);
    expect(signals).toHaveLength(1);

    setMockFetch();
    rawResponses.push(new Response("Too Many Requests", { status: 429, headers: { "retry-after": "60" } }));
    const limited = await client.get("/limited", { retry: { min: 1, jitter: 0 } }).catch((error) => error);
    expect(limited).toMatchObject({ statusCode: 429, data: { seconds: 60 } });
    expect(fetchCalls).toHaveLength(1);
  });

  test("retries a gateway's own JSON 503 and a Retry-After of 0 at once, but not an error the app keyed or coded", async () => {
    setMockFetch();
    const fast = { min: 1, jitter: 0 };
    const client = new HttpClient("https://api.example");
    rawResponses.push(
      Response.json({ message: "failure to get a peer from the ring-balancer" }, { status: 503 }),
      new Response("Too Many Requests", { status: 429, headers: { "retry-after": "0" } }),
      Response.json({ ok: true }),
    );
    expect(await client.get<{ ok: boolean }>("/items", { retry: fast })).toEqual({ ok: true });
    expect(fetchCalls).toHaveLength(3);

    rawResponses.push(Response.json({ message: "no peer" }, { status: 503 }));
    const unkeyed = (await client.get("/items").catch((error) => error)) as Err;
    expect(unkeyed.message).toBe("base.error.serverUnavailable");
    expect(unkeyed).toMatchObject({ statusCode: 503, data: { status: 503 }, details: '{"message":"no peer"}' });

    fetchCalls.length = 0;
    rawResponses.push(Response.json({ error: "thing.error.maintenance", statusCode: 503 }, { status: 503 }));
    const keyed = (await client.get("/items", { retry: fast }).catch((error) => error)) as Err;
    expect(keyed.message).toBe("thing.error.maintenance");
    expect(fetchCalls).toHaveLength(1);

    fetchCalls.length = 0;
    rawResponses.push(
      Response.json({ error: "Service Unavailable", code: "queueFull", statusCode: 503 }, { status: 503 }),
    );
    const coded = (await new HttpClient("https://api.example")
      .get("/items", { retry: fast })
      .catch((error) => error)) as {
      message: string;
      code?: string;
      statusCode?: number;
    };
    expect(coded).toMatchObject({ message: "Service Unavailable", code: "queueFull", statusCode: 503 });
    expect(fetchCalls).toHaveLength(1);

    fetchCalls.length = 0;
    rawResponses.push(
      Response.json({ code: "UPSTREAM_DOWN", message: "no healthy upstream" }, { status: 503 }),
      Response.json({ ok: true }),
    );
    expect(await client.get<{ ok: boolean }>("/items", { retry: fast })).toEqual({ ok: true });
    expect(fetchCalls).toHaveLength(2);
  });

  test("mints an Idempotency-Key where crypto.randomUUID is missing, as on a dev server reached over plain http", async () => {
    setMockFetch();
    const insecure = crypto as unknown as { randomUUID?: unknown };
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true, writable: true });
    try {
      await new HttpClient("http://192.168.0.10:8080").post("/ack", { id: "c1" }, { retry: { min: 1 } });
    } finally {
      delete insecure.randomUUID;
    }
    const key = new Headers(fetchCalls[0]?.init?.headers as HeadersInit).get("Idempotency-Key");
    expect(key ?? "").toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(typeof crypto.randomUUID).toBe("function");
  });

  test("calls fetch with expected methods, headers, and bodies", async () => {
    setMockFetch();
    jsonResponses.push({ value: "get" }, { value: "post" }, { value: "put" }, { value: "delete" });
    const client = new HttpClient("https://api.example");
    const formData = new FormData();
    formData.append("file", new Blob(["x"]));

    expect(await client.get<{ value: string }>("/items", { headers: { Authorization: "Bearer t" } })).toEqual({
      value: "get",
    });
    expect(await client.post<{ value: string }>("/items", { title: "A" })).toEqual({ value: "post" });
    expect(await client.put<{ value: string }>("/items/1", formData)).toEqual({ value: "put" });
    expect(await client.delete<{ value: string }>("/items/1")).toEqual({ value: "delete" });

    expect(fetchCalls[0]).toMatchObject({
      url: "https://api.example/items",
      init: { headers: { "Content-Type": "application/json", Authorization: "Bearer t" } },
    });
    expect(fetchCalls[1]?.init).toMatchObject({
      method: "POST",
      body: JSON.stringify({ title: "A" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(fetchCalls[2]?.init?.headers).toEqual({ Accept: "application/json" });
    expect(fetchCalls[3]?.init).toMatchObject({ method: "DELETE" });
    for (const call of fetchCalls) expect(call.init?.headers).toMatchObject({ Accept: "application/json" });
  });

  test("merges constructor headers under per-request headers", async () => {
    setMockFetch();
    jsonResponses.push({ value: "ok" });
    const client = new HttpClient("https://api.example", {
      headers: { Authorization: "Bearer default", "X-Client": "http" },
    });

    await client.get("/items", { headers: { Authorization: "Bearer override" } });

    expect(fetchCalls[0]?.init?.headers).toMatchObject({
      Accept: "application/json",
      Authorization: "Bearer override",
      "X-Client": "http",
    });
  });

  test("uses the constructor timeout when the call does not name one", async () => {
    const client = new HttpClient("http://127.0.0.1:1", { timeout: 10 });
    setHangingFetch();
    const failure = await client.get("/slow").catch((error: unknown) => error);
    expect((failure as { statusCode?: number }).statusCode).toBe(408);
  });

  test("constructor timeout false leaves a json call unbounded", async () => {
    const client = new HttpClient("http://127.0.0.1:1", { timeout: false });
    const signals = setHangingFetch();
    const pending = client.get("/items").catch((error: unknown) => error);
    await client.get("/bounded", { timeout: 10 }).catch(() => undefined);
    expect(signals[0]?.aborted).toBe(false);
    client.abort();
    expect(AbortSignals.isAbort(await pending)).toBe(true);
  });

  test("leaves a constructor timeout off an upload unless the call names one", async () => {
    const client = new HttpClient("http://127.0.0.1:1", { timeout: 10 });
    const signals = setHangingFetch();
    const form = new FormData();
    form.set("files", new Blob(["x"]));
    const unbounded = client.post("/upload", form).catch((error: unknown) => error);
    const bounded = await client.post("/upload", form, { timeout: 10 }).catch((error: unknown) => error);
    expect((bounded as RestoredError).statusCode).toBe(408);
    expect(signals[0]?.aborted).toBe(false);
    client.abort();
    expect(AbortSignals.isAbort(await unbounded)).toBe(true);
  });

  test("restores a non-ok response as an Err carrying every field the server sent", async () => {
    setMockFetch();
    responseStatuses.push(409);
    jsonResponses.push({
      error: "fetchTest.error.conflict",
      statusCode: 409,
      data: { id: "1" },
      path: "/items/1",
      timestamp: "2026-05-25T00:00:00.000Z",
    });
    const client = new HttpClient("https://api.example");

    const error = (await client.get("/items/1").catch((error) => error)) as Err;

    expect(error).toBeInstanceOf(Err);
    expect(error.message).toBe("fetchTest.error.conflict");
    expect(error).toMatchObject({
      error: "fetchTest.error.conflict",
      statusCode: 409,
      data: { id: "1" },
      path: "/items/1",
      timestamp: "2026-05-25T00:00:00.000Z",
    });
  });

  test("keeps a restored failure rethrowable", async () => {
    setMockFetch();
    responseStatuses.push(400);
    jsonResponses.push({
      error: "fetchTest.error.applyTimeout",
      statusCode: 400,
      data: { name: "drone-1", timeout: 3000 },
    });
    const client = new HttpClient("https://api.example");

    const error = (await client.get("/apply").catch((error: unknown) => error)) as RestoredError;

    expect(isExceptionLike(error)).toBe(true);
    expect(error.toJSON?.()).toEqual({
      error: "fetchTest.error.applyTimeout",
      statusCode: 400,
      data: { name: "drone-1", timeout: 3000 },
    });
  });

  test("restores a server's Err as the one Err class", async () => {
    setMockFetch();
    const thrown = new Err.NotFound("fetchTest.error.gone", { id: "1" });
    responseStatuses.push(404, 503);
    jsonResponses.push(isExceptionLike(thrown) ? thrown.toJSON() : null, {
      error: "Service Unavailable",
      statusCode: 503,
      code: "queueFull",
    });
    const client = new HttpClient("https://api.example");

    const restored = await client.get("/items").catch((error: unknown) => error);
    const generalized = await client.get("/items").catch((error: unknown) => error);

    expect(restored).toBeInstanceOf(Err);
    expect(Err.is(restored, "fetchTest.error.gone")).toBe(true);
    expect(AkanError.is(restored, "notFound")).toBe(true);
    expect((restored as Err).toJSON()).toEqual(thrown.toJSON());
    expect(generalized).toBeInstanceOf(Err);
    expect((generalized as Err).code).toBe("queueFull");
  });

  test("restores a failure its origin generalized as unforwarded, so it is generalized again to the same body", () => {
    const refused = restoreRemoteError({ error: "Forbidden", code: "fileGrantRefused", statusCode: 403 }, 403) as Err;
    const gone = restoreRemoteError(new Err.NotFound("fetchTest.error.gone").toJSON(), 404) as Err;
    const { timestamp: _timestamp, stack: _stack, ...body } = SignalFailure.body(refused);

    expect(refused.forwarded).toBe(false);
    expect(isExceptionLike(refused)).toBe(false);
    expect<object>(body).toEqual(refused.toJSON());
    expect(SignalFailure.generalized(refused)).toEqual(refused.toJSON());
    expect(gone.forwarded).toBe(true);
    expect(isExceptionLike(gone)).toBe(true);
  });

  test("restores a transport failure as rethrowable too, with the status the transport reported", async () => {
    setMockFetch();
    rawResponses.push(new TypeError("Unable to connect. Is the computer able to access the url?"));
    const client = new HttpClient("https://api.example");

    const error = (await client.get("/items").catch((error: unknown) => error)) as RestoredError;

    expect(isExceptionLike(error)).toBe(true);
    expect(error.toJSON?.()).toMatchObject({ error: "base.error.serverUnreachable", statusCode: 503 });
  });

  test("restores a proxy html page as a transport error instead of a parse failure", async () => {
    setMockFetch();
    const page = "<html>\n<head><title>504 Gateway Time-out</title></head>\n<body></body>\n</html>\n";
    rawResponses.push(new Response(page, { status: 504, headers: { "content-type": "text/html" } }));
    const client = new HttpClient("https://api.example");

    const error = (await client.get("/items").catch((error: unknown) => error)) as Err;

    expect(error).toBeInstanceOf(Err);
    expect(error.message).toBe("base.error.gatewayTimeout");
    expect(error).toMatchObject({ statusCode: 504, data: { status: 504 }, details: page });
  });

  test("restores a plain-text gateway 503 as a transport error", async () => {
    setMockFetch();
    rawResponses.push(new Response("No healthy federation child is ready", { status: 503 }));
    const client = new HttpClient("https://api.example");

    const error = (await client.post("/items", { title: "A" }).catch((error: unknown) => error)) as Err;

    expect(error.message).toBe("base.error.serverUnavailable");
    expect(error).toMatchObject({ statusCode: 503, details: "No healthy federation child is ready" });
  });

  test("restores a proxy's own 429 with the wait its Retry-After names, else a minute", async () => {
    setMockFetch();
    rawResponses.push(new Response("Too Many Requests", { status: 429, headers: { "retry-after": "30" } }));
    rawResponses.push(new Response("Too Many Requests", { status: 429 }));
    rawResponses.push(new Response("Too Many Requests", { status: 429, headers: { "retry-after": "0" } }));
    const client = new HttpClient("https://api.example");

    const named = (await client.get("/items").catch((error: unknown) => error)) as Err;
    const unnamed = (await client.get("/items").catch((error: unknown) => error)) as Err;
    const immediate = (await client.get("/items").catch((error: unknown) => error)) as Err;

    expect(named.message).toBe("base.error.tooManyRequests");
    expect(named).toMatchObject({ statusCode: 429, data: { status: 429, seconds: 30 } });
    expect(unnamed).toMatchObject({ statusCode: 429, data: { status: 429, seconds: 60 } });
    expect(immediate).toMatchObject({ statusCode: 429, data: { status: 429, seconds: 0 } });
  });

  test("restores a 429 the server generalized as the rate limit, keeping its code and the wait Retry-After names", async () => {
    setMockFetch();
    const generalized = (retryAfter: string) =>
      Response.json(
        { error: "Too Many Requests", code: "busy", statusCode: 429 },
        { status: 429, headers: { "retry-after": retryAfter } },
      );
    rawResponses.push(generalized("7"));
    const client = new HttpClient("https://api.example");

    const limited = (await client.get("/items").catch((error: unknown) => error)) as RestoredError & { code?: string };
    expect(limited.message).toBe("base.error.tooManyRequests");
    expect(limited).toMatchObject({ statusCode: 429, code: "busy", data: { seconds: 7 } });
    expect(HttpClient.retryWait(limited, 1, { min: 10, jitter: 0 })).toBe(7_000);

    fetchCalls.length = 0;
    rawResponses.push(generalized("0"), Response.json({ ok: true }));
    expect(await client.get<{ ok: boolean }>("/items", { retry: { min: 1, jitter: 0 } })).toEqual({ ok: true });
    expect(fetchCalls).toHaveLength(2);
  });

  test("restores a 503 that names its wait as a server unavailable for that long, keeping its code", async () => {
    setMockFetch();
    const locked = { error: "Service Unavailable", code: "databaseLocked", statusCode: 503 };
    const client = new HttpClient("https://api.example");
    rawResponses.push(Response.json(locked, { status: 503, headers: { "retry-after": "1" } }));
    const waited = (await client.get("/items").catch((error: unknown) => error)) as RestoredError & { code?: string };
    expect(waited.message).toBe("base.error.serverUnavailable");
    expect(waited).toMatchObject({ statusCode: 503, code: "databaseLocked", data: { seconds: 1 } });
    expect(HttpClient.retryWait(waited, 1, { min: 10, jitter: 0 })).toBe(1_000);

    rawResponses.push(Response.json(locked, { status: 503 }));
    const refused = (await client.get("/items").catch((error: unknown) => error)) as RestoredError;
    expect(HttpClient.retryWait(refused, 1, { min: 10, jitter: 0 })).toBeNull();
  });

  test("keeps the wait a proxy's own 503 page names, and guesses none where it names none", async () => {
    setMockFetch();
    const client = new HttpClient("https://api.example");
    const failed = async (headers: Record<string, string>) => {
      rawResponses.push(new Response("<html>Restarting</html>", { status: 503, headers }));
      return (await client.get("/items").catch((error: unknown) => error)) as RestoredError;
    };
    const named = await failed({ "retry-after": "5" });
    expect(named).toMatchObject({ error: "base.error.serverUnavailable", data: { status: 503, seconds: 5 } });
    expect(HttpClient.retryWait(named, 1, { min: 10, jitter: 0 })).toBe(5_000);
    const unnamed = await failed({});
    expect(unnamed.data).toEqual({ status: 503 });
    expect(HttpClient.retryWait(unnamed, 1, { min: 10, jitter: 0 })).toBe(10);
  });

  test("keeps a generalized 429 that names no wait a refusal, and does not send it again", async () => {
    setMockFetch();
    rawResponses.push(
      Response.json({ error: "Too Many Requests", code: "monthlyQuotaExceeded", statusCode: 429 }, { status: 429 }),
    );
    const client = new HttpClient("https://api.example");

    const refused = (await client
      .get("/items", { retry: { min: 1, jitter: 0 } })
      .catch((error: unknown) => error)) as RestoredError & { code?: string };
    expect(refused.message).not.toBe("base.error.tooManyRequests");
    expect(refused).toMatchObject({ statusCode: 429, code: "monthlyQuotaExceeded" });
    expect(HttpClient.retryWait(refused, 1, { min: 10, jitter: 0 })).toBeNull();
    expect(fetchCalls).toHaveLength(1);
  });

  test("restores a 413 as a request too large, and does not send it again", async () => {
    setMockFetch();
    rawResponses.push(new Response("Payload Too Large", { status: 413, headers: { "content-type": "text/plain" } }));
    const client = new HttpClient("https://api.example");

    const error = (await client.post("/uploads", { file: "x" }).catch((error: unknown) => error)) as Err;

    expect(error.message).toBe("base.error.payloadTooLarge");
    expect(error).toMatchObject({ statusCode: 413, data: { status: 413 } });
    expect(HttpClient.retryWait(error, 1, { attempts: 4 })).toBeNull();
  });

  test("caps the transport error detail so a page body never becomes the message", async () => {
    setMockFetch();
    rawResponses.push(new Response("x".repeat(5000), { status: 500, headers: { "content-type": "text/plain" } }));
    const client = new HttpClient("https://api.example");

    const error = (await client.get("/items").catch((error: unknown) => error)) as Err;

    expect(error.message).toBe("base.error.unexpectedResponse");
    expect(String(error.details)).toHaveLength(200);
  });

  test("reads a json body a proxy stripped the content-type from", async () => {
    setMockFetch();
    rawResponses.push(new Response(JSON.stringify({ value: "ok" }), { status: 200 }));
    const client = new HttpClient("https://api.example");

    expect(await client.get<{ value: string }>("/items")).toEqual({ value: "ok" });
  });

  test("restores a refused connection as an unreachable server", async () => {
    setMockFetch();
    rawResponses.push(new TypeError("Unable to connect. Is the computer able to access the url?"));
    const client = new HttpClient("https://api.example");

    const error = (await client.get("/items").catch((error: unknown) => error)) as Err;

    expect(error).toBeInstanceOf(Err);
    expect(error.message).toBe("base.error.serverUnreachable");
    expect(error.statusCode).toBe(503);
  });

  test("logs a transport failure's detail on the server and keeps it off the wire a rethrow answers with", async () => {
    setMockFetch();
    rawResponses.push(new TypeError("getaddrinfo ENOTFOUND orders.internal"));
    rawResponses.push(new Response("<html>upstream 10.0.3.7:8080 refused</html>", { status: 502 }));
    const lines: string[] = [];
    const removeSink = Logger.addSink((entry) => void lines.push(entry.plainMessage), { minLevel: "warn" });
    try {
      const unreachable = (await new HttpClient("http://orders.internal")
        .get("/getOrder?note=private")
        .catch((error: unknown) => error)) as RestoredError;
      const proxied = (await new HttpClient("http://orders.internal")
        .get("/getOrder")
        .catch((error: unknown) => error)) as RestoredError;

      expect(unreachable.details).toBe("TypeError: getaddrinfo ENOTFOUND orders.internal");
      expect(proxied.details).toBe("<html>upstream 10.0.3.7:8080 refused</html>");
      expect(isExceptionLike(unreachable) && isExceptionLike(proxied)).toBe(true);
      expect(unreachable.toJSON?.()).toEqual({ error: "base.error.serverUnreachable", statusCode: 503 });
      expect(proxied.toJSON?.()).toEqual({
        error: "base.error.serverUnavailable",
        statusCode: 502,
        data: { status: 502 },
      });
      expect(lines.join("\n")).toContain("getaddrinfo ENOTFOUND orders.internal");
      expect(lines.join("\n")).toContain("upstream 10.0.3.7:8080 refused");
      expect(lines.join("\n")).not.toContain("note=private");
    } finally {
      removeSink();
    }
  });

  test("rejects with the caller's own reason once its signal aborts, and the deadline still stands", async () => {
    const client = new HttpClient("http://127.0.0.1:1");
    const signals = setHangingFetch();
    const controller = new AbortController();
    const reason = new Error("superseded");
    const pending = client.get("/slow", { signal: controller.signal }).catch((error: unknown) => error);
    controller.abort(reason);
    expect(await pending).toBe(reason);

    const timedOut = await client
      .get("/slow", { signal: new AbortController().signal, timeout: 10 })
      .catch((error: unknown) => error);
    expect((timedOut as RestoredError).statusCode).toBe(408);
    expect(signals).toHaveLength(2);
    expect(await client.get("/never", { signal: controller.signal }).catch((error: unknown) => error)).toBe(reason);
    expect(signals).toHaveLength(2);
  });

  test("stops retrying once its caller aborts, in the wait between tries, and clears that wait's timer", async () => {
    setMockFetch();
    rawResponses.push(new Response("down", { status: 503 }), new Response("down", { status: 503 }));
    const waits = new Map<unknown, number>();
    const cleared = new Set<unknown>();
    globalThis.setTimeout = ((handler: () => void, ms?: number) => {
      const timer = originalSetTimeout(handler, ms);
      waits.set(timer, ms ?? 0);
      return timer;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((timer?: ReturnType<typeof setTimeout>) => {
      cleared.add(timer);
      originalClearTimeout(timer);
    }) as typeof clearTimeout;
    const client = new HttpClient("https://api.example");
    const controller = new AbortController();
    const pending = client
      .get("/items", { signal: controller.signal, timeout: false, retry: { min: 60_000, max: 60_000, jitter: 0 } })
      .catch((error: unknown) => error);
    await waitUntil(() => [...waits.values()].includes(60_000));
    controller.abort();
    expect(AbortSignals.isAbort(await pending)).toBe(true);
    expect(fetchCalls).toHaveLength(1);
    const retryTimer = [...waits.entries()].find(([, ms]) => ms === 60_000)?.[0];
    expect(cleared.has(retryTimer)).toBe(true);
  });

  test("answers a caller's own timeout signal with the slow-server error, as its own deadline does", async () => {
    setHangingFetch();
    const client = new HttpClient("https://api.example");
    const failure = (await client.get("/slow", { signal: AbortSignal.timeout(5) }).catch((error) => error)) as Err;
    expect(failure).toBeInstanceOf(Err);
    expect(failure.statusCode).toBe(408);
    expect(failure.message).toBe("base.error.gatewayTimeout");
  });

  test("leaves no listener on a long-lived caller signal across calls, where AbortSignal.any is missing", async () => {
    const any = AbortSignal.any;
    Reflect.deleteProperty(AbortSignal, "any");
    try {
      setAnsweringFetch();
      const long = new AbortController();
      let live = 0;
      const add = long.signal.addEventListener.bind(long.signal);
      const remove = long.signal.removeEventListener.bind(long.signal);
      long.signal.addEventListener = ((...args: Parameters<AbortSignal["addEventListener"]>) => {
        live += 1;
        add(...args);
      }) as AbortSignal["addEventListener"];
      long.signal.removeEventListener = ((...args: Parameters<AbortSignal["removeEventListener"]>) => {
        live -= 1;
        remove(...args);
      }) as AbortSignal["removeEventListener"];
      const client = new HttpClient("https://api.example");
      for (let idx = 0; idx < 50; idx += 1) await client.get("/x", { signal: long.signal });
      expect(live).toBe(0);
    } finally {
      Object.assign(AbortSignal, { any });
    }
  });

  test("leaves a caller-side abort untouched", async () => {
    setMockFetch();
    const abort = new Error("The operation was aborted.");
    abort.name = "AbortError";
    rawResponses.push(abort);
    const client = new HttpClient("https://api.example");

    const error = (await client.get("/items").catch((error: unknown) => error)) as Error;

    expect(error).toBe(abort);
  });
});

describe("requestStorage utilities", () => {
  test("returns empty request data outside context", () => {
    expect(headers()).toEqual(new Map());
    expect(cookies()).toEqual(new Map());
    expect(getRequestTheme()).toBeUndefined();
  });

  test("scopes headers, cookies, theme, and memoized queries per request", async () => {
    if (!requestStorage) return;
    const reqA = new Request("https://example.test/a", {
      headers: { authorization: "Bearer request", cookie: "jwt=requestJwt; theme=system" },
    });
    const reqB = new Request("https://example.test/b", {
      headers: { cookie: "jwt=otherJwt" },
    });
    let calls = 0;

    const first = await requestStorage.run(reqA, async () => {
      setRequestTheme("css");
      const a = await memoizeRequestQuery("same", async () => {
        calls += 1;
        return "a";
      });
      const b = await memoizeRequestQuery("same", async () => {
        calls += 1;
        return "b";
      });
      return {
        a,
        b,
        auth: headers().get("authorization"),
        jwt: cookies().get("jwt")?.value,
        theme: getRequestTheme(),
        request: getRequestStore()?.request,
      };
    });
    const second = await requestStorage.run(reqB, async () => {
      const value = await memoizeRequestQuery("same", async () => {
        calls += 1;
        return "b";
      });
      return { value, jwt: cookies().get("jwt")?.value, theme: getRequestTheme() };
    });
    const outsideA = await memoizeRequestQuery("outside", async () => {
      calls += 1;
      return "outside-a";
    });
    const outsideB = await memoizeRequestQuery("outside", async () => {
      calls += 1;
      return "outside-b";
    });

    expect(first).toEqual({
      a: "a",
      b: "a",
      auth: "Bearer request",
      jwt: "requestJwt",
      theme: "css",
      request: reqA,
    });
    expect(second).toEqual({ value: "b", jwt: "otherJwt", theme: undefined });
    expect(outsideA).toBe("outside-a");
    expect(outsideB).toBe("outside-b");
    expect(calls).toBe(4);
  });

  test("records dynamic usage and request policy without changing cache behavior", async () => {
    if (!requestStorage) return;
    const req = new Request("https://example.test/policy", {
      headers: { cookie: "theme=css", "x-locale": "ko" },
    });

    const result = await requestStorage.run(req, async () => {
      updateRequestPolicy({
        routeId: "/:lang/example",
        cacheable: true,
        revalidate: 60,
        tags: ["example"],
      });
      const before = { ...getRequestDynamicUsage() };
      headers();
      cookies();
      const after = getRequestDynamicUsage();
      const policy = getRequestPolicy();
      return {
        before,
        after,
        routeId: policy?.routeId,
        cacheable: policy?.cacheable,
        revalidate: policy?.revalidate,
        tags: [...(policy?.tags ?? [])],
      };
    });

    expect(result).toEqual({
      before: { headers: false, cookies: false },
      after: { headers: true, cookies: true },
      routeId: "/:lang/example",
      cacheable: true,
      revalidate: 60,
      tags: ["example"],
    });
  });

  test("combines request policy revalidate values with min lifetime semantics", async () => {
    if (!requestStorage) return;
    const req = new Request("https://example.test/revalidate");

    const result = await requestStorage.run(req, async () => {
      updateRequestPolicy({ revalidate: 60 });
      updateRequestPolicy({ revalidate: 120 });
      const afterLonger = getRequestPolicy()?.revalidate;
      updateRequestPolicy({ routeId: "/keep-existing" });
      const afterUndefinedPatch = getRequestPolicy()?.revalidate;
      updateRequestPolicy({ revalidate: false });
      const afterNoStore = getRequestPolicy()?.revalidate;
      updateRequestPolicy({ revalidate: 10 });
      return {
        afterLonger,
        afterUndefinedPatch,
        afterNoStore,
        afterShorterAfterNoStore: getRequestPolicy()?.revalidate,
      };
    });

    expect(result).toEqual({
      afterLonger: 60,
      afterUndefinedPatch: 60,
      afterNoStore: false,
      afterShorterAfterNoStore: false,
    });
  });

  test("accumulates cache tags on the active request policy", async () => {
    expect(cacheTag("outside")).toBeUndefined();
    if (!requestStorage) return;
    const req = new Request("https://example.test/tags");

    const tags = await requestStorage.run(req, async () => {
      cacheTag("docs", "", "intro");
      cacheTag("docs", "api");
      return [...(getRequestPolicy()?.tags ?? [])];
    });

    expect(tags).toEqual(["docs", "intro", "api"]);
  });

  test("runs with an explicit request store that remains observable after the callback", async () => {
    if (!requestStorage) return;
    const store = createRequestStore(new Request("https://example.test/explicit-store"));

    await requestStorage.run(store, async () => {
      headers();
      updateRequestPolicy({ revalidate: 30 });
    });

    expect(store.dynamicUsage).toEqual({ headers: true, cookies: false });
    expect(store.policy.revalidate).toBe(30);
  });

  test("marks public raw request access dynamic while keeping internal access untracked", async () => {
    if (!requestStorage) return;
    const req = new Request("https://example.test/raw", {
      headers: { cookie: "jwt=secret", authorization: "Bearer token" },
    });

    const result = await requestStorage.run(req, async () => {
      const internalReq = untrackedRequest();
      const afterInternalRead = { ...getRequestDynamicUsage() };
      const publicReq = getRequest();
      return {
        sameRequest: internalReq === req && publicReq === req,
        afterInternalRead,
        afterPublicRead: { ...getRequestDynamicUsage() },
      };
    });

    expect(result).toEqual({
      sameRequest: true,
      afterInternalRead: { headers: false, cookies: false },
      afterPublicRead: { headers: true, cookies: true },
    });
  });

  test("reads framework internals without marking the request dynamic", async () => {
    if (!requestStorage) return;
    const req = new Request("https://example.test/internal", {
      headers: { cookie: "theme=dark", "x-locale": "ko" },
    });

    const result = await requestStorage.run(req, async () => {
      const internal = {
        locale: untrackedHeaders().get("x-locale"),
        theme: untrackedCookies().get("theme")?.value,
        usage: { ...getRequestDynamicUsage() },
      };
      headers();
      cookies();
      return {
        internal,
        afterPublicRead: { ...getRequestDynamicUsage() },
      };
    });

    expect(result).toEqual({
      internal: {
        locale: "ko",
        theme: "dark",
        usage: { headers: false, cookies: false },
      },
      afterPublicRead: { headers: true, cookies: true },
    });
  });
});

describe("FetchClient over a bridge", () => {
  test("sends queries and mutations through the bridge, and opens nothing for a room or a message", async () => {
    setMockFetch();
    setFakeWebSocket();
    const sent: { key: string; type: string; args: Record<string, unknown> }[] = [];
    FetchClient.setBridge({
      call: async ({ key, type, args }) => {
        sent.push({ key, type, args });
        return key === "getThing" ? "bridged" : { title: "Made", count: 1, nested: { label: "N" } };
      },
    });
    try {
      const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
      expect(await client.handler.getThing("1234567890abcdef12345678", ["x"], null)).toBe("bridged");
      expect(await client.handler.createThing("Made", 1)).toBeInstanceOf(FetchTestFull);
      expect(sent.map(({ key, type }) => `${type}:${key}`)).toEqual(["query:getThing", "mutation:createThing"]);
      expect(fetchCalls).toEqual([]);
      const unsubscribe = client.handler.subscribeRoomThing("room-1", () => undefined) as () => void;
      client.handler.sendThing("hello");
      expect(client.ws.hasListeners("roomThing")).toBe(false);
      unsubscribe();
      expect(FakeWebSocket.instances).toEqual([]);
    } finally {
      FetchClient.setBridge(null);
    }
  });

  test("opens no socket for a room or a message in a bridged tab, even on a socket that opens on use", () => {
    setFakeWebSocket();
    FetchClient.setBridge({ call: async () => null });
    try {
      const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
      client.ws.connectOnUse();
      const unsubscribe = client.handler.subscribeRoomThing("room-1", () => undefined) as () => void;
      client.handler.sendThing("hello");
      unsubscribe();
      expect(FakeWebSocket.instances).toEqual([]);
    } finally {
      FetchClient.setBridge(null);
    }
  });

  test("hands the bridge each call's budget in the HTTP order: the call's, the endpoint's, then the client's", async () => {
    const budgets: unknown[] = [];
    FetchClient.setBridge({
      call: async ({ timeout }) => {
        budgets.push(timeout);
        return "ok";
      },
    });
    try {
      const signal: SerializedSignal = {
        endpoint: {
          provisionThing: { type: "mutation", args: [], returns: { refName: "String" }, timeout: 90_000 },
          readThing: { type: "query", args: [], returns: { refName: "String" } },
        },
      };
      const client = new FetchClient("https://api.example", {}, { service: signal });
      await client.handler.provisionThing();
      await client.handler.provisionThing({ timeout: false });
      await client.handler.readThing();
      client.setTimeout(45_000);
      await client.handler.readThing();
      expect(budgets).toEqual([90_000, false, undefined, 45_000]);
    } finally {
      FetchClient.setBridge(null);
    }
  });

  test("leaves a clone aimed at another server off the bridge, which reaches only the server behind the view", async () => {
    setMockFetch();
    jsonResponses.push("direct");
    const bridged: string[] = [];
    FetchClient.setBridge({
      call: async ({ key }) => {
        bridged.push(key);
        return "bridged";
      },
    });
    try {
      type Getter = { getThing: (id: string, tags: string[], empty: null) => Promise<unknown> };
      const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
      const cloud = client.clone({ origin: "https://cloud.example", connect: false }) as unknown as Getter;
      const sameServer = client.clone({ jwt: "same", connect: false }) as unknown as Getter;

      expect(await cloud.getThing("1234567890abcdef12345678", [], null)).toBe("direct");
      expect(await sameServer.getThing("1234567890abcdef12345678", [], null)).toBe("bridged");
      expect(bridged).toEqual(["getThing"]);
      expect(fetchCalls.map((call) => call.url)).toEqual(["https://cloud.example/custom/1234567890abcdef12345678"]);
    } finally {
      FetchClient.setBridge(null);
    }
  });

  test("refuses a file upload in a bridged view before it builds or sends anything", async () => {
    setMockFetch();
    const uploadSignal: SerializedSignal = {
      endpoint: {
        addFiles: {
          type: "mutation",
          fileUpload: true,
          args: [
            arg("body", "files", { refName: "Upload", arrDepth: 1 }),
            arg("body", "metas"),
            arg("body", "type"),
            arg("body", "parentId", { refName: "ID", nullable: true }),
          ],
          returns: { refName: "String" },
        },
      },
    };
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal, file: uploadSignal });
    const upload = () => client.handler.uploadFiles([new File(["x"], "x.txt")], "fetchTestItem") as Promise<unknown>;
    FetchClient.setBridge({ call: async () => "bridged" });
    try {
      await expect(upload()).rejects.toThrow("MCP App view");
      expect(fetchCalls).toEqual([]);
    } finally {
      FetchClient.setBridge(null);
    }
    await upload();
    expect(fetchCalls.map((call) => call.url)).toEqual(["https://api.example/addFiles"]);
  });

  const uploadEndpoint: SerializedSignal["endpoint"][string] = {
    type: "mutation",
    fileUpload: true,
    args: [arg("body", "files", { refName: "Upload", arrDepth: 1 }), arg("body", "metas"), arg("body", "type")],
    returns: { refName: "String" },
  };
  const sentForms = () =>
    fetchCalls.map(({ url, init }) => {
      const form = init?.body as FormData;
      const headers = new Headers(init?.headers);
      return [url, form.get("type"), form.get("parentId"), headers.get("authorization")];
    });

  test("uploads through the marked endpoint with the type it is named", async () => {
    setMockFetch();
    const client = new FetchClient("https://api.example", {}, { file: { endpoint: { addFiles: uploadEndpoint } } });
    client.applySignal({ fetchTestItem: databaseSignal });
    client.setJwt("own");
    const files = [new File(["x"], "x.txt")];
    await (client.handler.uploadFiles(files, "fetchTestItem", "parent-1") as Promise<unknown>);
    await (client
      .clone({ jwt: "cloned", connect: false })
      .instance.handler.uploadFiles(files, "user") as Promise<unknown>);
    expect(sentForms()).toEqual([
      ["https://api.example/addFiles", "fetchTestItem", "parent-1", "Bearer own"],
      ["https://api.example/addFiles", "user", null, "Bearer cloned"],
    ]);
  });

  test("refuses an upload as unavailable in an app with no fileUpload endpoint", async () => {
    setMockFetch();
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
    const upload = client.handler.uploadFiles([new File(["x"], "x.txt")], "fetchTestItem") as Promise<unknown>;
    await expect(upload).rejects.toMatchObject({ code: "uploadUnavailable" });
    expect(fetchCalls).toEqual([]);
  });

  test("leaves `uploadFiles` to an app's own endpoint of that name, and the form's upload working", async () => {
    setMockFetch();
    const own: SerializedSignal["endpoint"][string] = { type: "mutation", args: [], returns: { refName: "String" } };
    const client = new FetchClient(
      "https://api.example",
      {},
      { fetchTestItem: databaseSignal, file: { endpoint: { addFiles: uploadEndpoint, uploadFiles: own } } },
    );
    await (client.handler.uploadFiles() as Promise<unknown>);
    await (client.handler[fileUploadContract.handlerKey](
      "uploadFiles",
      [new File(["x"], "x.txt")],
      "fetchTestItem",
    ) as Promise<unknown>);
    expect(fetchCalls.map((call) => call.url)).toEqual([
      "https://api.example/uploadFiles",
      "https://api.example/addFiles",
    ]);
  });

  test("hands the bridge a query's signal, sends nothing once it is spent, and rejects on abort regardless", async () => {
    const calls: FetchBridgeCall[] = [];
    FetchClient.setBridge({
      call: (request) => {
        calls.push(request);
        if (request.type === "mutation") return Promise.resolve({ title: "Made", count: 1, nested: { label: "N" } });
        return new Promise<never>(() => undefined);
      },
    });
    try {
      const client = new FetchClient("https://api.example", {}, { service: serviceSignal }, TestErr);
      const ask = (signal: AbortSignal) =>
        client.handler.getThing("1234567890abcdef12345678", [], null, { signal }) as Promise<string>;
      const spent = new AbortController();
      spent.abort("gone");
      expect(await ask(spent.signal).catch((error: unknown) => error)).toBe("gone");
      const timedOut = (await ask(AbortSignal.abort(new DOMException("timed out", "TimeoutError"))).catch(
        (error: unknown) => error,
      )) as TestErr;
      expect(timedOut.error).toBe("base.error.gatewayTimeout");
      expect(calls).toEqual([]);

      const leaving = new AbortController();
      const asked = ask(leaving.signal).catch((error: unknown) => error);
      expect(calls[0]?.signal).toBe(leaving.signal);
      leaving.abort("left the page");
      expect(await asked).toBe("left the page");

      await client.handler.createThing("Made", 1, { signal: new AbortController().signal });
      expect(calls[1]?.type).toBe("mutation");
      expect(calls[1] && "signal" in calls[1]).toBe(false);
    } finally {
      FetchClient.setBridge(null);
    }
  });

  test("restores a refusal the bridge carried as the app's own error", async () => {
    FetchClient.setBridge({
      call: async () => {
        throw restoreRemoteError({ error: "thing.error.locked", data: { id: "1" } }, 409);
      },
    });
    try {
      const client = new FetchClient("https://api.example", {}, { service: serviceSignal }, TestErr);
      const asked = client.handler.getThing("1234567890abcdef12345678", [], null) as Promise<string>;
      const error = (await asked.catch((caught: unknown) => caught)) as TestErr;
      expect(error).toBeInstanceOf(TestErr);
      expect(error.error).toBe("thing.error.locked");
      expect(error.statusCode).toBe(409);
      expect(error.data).toEqual({ id: "1" });
    } finally {
      FetchClient.setBridge(null);
    }
  });
});

describe("FetchClient inside an app's load", () => {
  const refusalOf = (error: unknown) => {
    const refused = error as TestErr;
    return { error: refused.error, statusCode: refused.statusCode, data: refused.data };
  };

  test("refuses every write before it is built or sent, and lets the queries through", async () => {
    setMockFetch();
    setFakeWebSocket();
    jsonResponses.push("fetched");
    const uploadSignal: SerializedSignal = {
      endpoint: {
        addFiles: {
          type: "mutation",
          fileUpload: true,
          args: [arg("body", "files", { refName: "Upload", arrDepth: 1 }), arg("body", "metas"), arg("body", "type")],
          returns: { refName: "String" },
        },
      },
    };
    const client = new FetchClient(
      "https://api.example",
      {},
      { service: serviceSignal, fetchTestItem: databaseSignal, file: uploadSignal },
      TestErr,
    );
    const refusals = await AppScope.run("showThing", async () => {
      const fetched = await client.handler.getThing("1234567890abcdef12345678", [], null);
      //? Thrown as the call is made: a `void` write in a load must fail the load, not a promise nobody awaits.
      const thrown = (call: () => unknown) => {
        try {
          call();
        } catch (error) {
          return error;
        }
      };
      const created = thrown(() => client.handler.createThing("Made", 1));
      const uploaded = thrown(() => client.handler.uploadFiles([new File(["x"], "x.txt")], "fetchTestItem"));
      const subscribed = thrown(() => client.handler.subscribeRoomThing("room-1", () => undefined));
      const sent = thrown(() => client.handler.sendThing("hello"));
      return { fetched, created, uploaded, subscribed, sent };
    });

    expect(refusals.fetched).toBe("fetched");
    expect(refusalOf(refusals.created)).toEqual({
      error: "base.error.mutationInApp",
      statusCode: 400,
      data: { app: "showThing", endpoint: "createThing" },
    });
    expect(refusals.created).toBeInstanceOf(TestErr);
    expect(refusalOf(refusals.uploaded).data).toEqual({ app: "showThing", endpoint: "uploadFiles" });
    expect(refusalOf(refusals.subscribed).data).toEqual({ app: "showThing", endpoint: "roomThing" });
    expect(refusalOf(refusals.sent).data).toEqual({ app: "showThing", endpoint: "sendThing" });
    expect(fetchCalls.map((call) => call.url)).toEqual(["https://api.example/custom/1234567890abcdef12345678"]);
    expect(FakeWebSocket.instances.flatMap((socket) => socket.sent)).toEqual([]);

    await client.handler.createThing("Made", 1);
    expect(fetchCalls.map((call) => call.url).at(-1)).toBe("https://api.example/createThing");
  });

  test("refuses a write the load makes after an await, and none made beside it", async () => {
    setMockFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal }, TestErr);
    const late = AppScope.run("showThing", async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return await client.handler.createThing("Late", 1);
    }).catch((error: unknown) => error);
    const beside = await client.handler.createThing("Beside", 1);
    expect(beside).toBeInstanceOf(FetchTestFull);
    expect(refusalOf(await late).error).toBe("base.error.mutationInApp");
    expect(fetchCalls).toHaveLength(1);
  });
});

describe("FetchClient HTTP generation", () => {
  test("classifies args and registers service query/mutation handlers", async () => {
    setMockFetch();
    jsonResponses.push("ok", { title: "Created", count: 2, nested: { label: "N" } });
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    client.setJwt("jwt-token");

    expect(
      FetchClient.classifyHttpArgs([
        arg("param", "id"),
        arg("search", "q"),
        arg("body", "payload"),
        arg("upload", "file"),
      ]),
    ).toMatchObject({
      paramArgs: [{ name: "id" }],
      searchArgs: [{ name: "q" }],
      bodyArgs: [{ name: "payload" }],
      uploadArgs: [{ name: "file" }],
    });

    expect(await client.handler.getThing("1234567890abcdef12345678", ["x", "y"], null)).toBe("ok");
    const created = await client.handler.createThing("Created", 2);

    expect(created).toBeInstanceOf(FetchTestFull);
    expect((created as InstanceType<typeof FetchTestFull>).title).toBe("Created");
    expect(fetchCalls[0]).toMatchObject({
      url: "https://api.example/custom/1234567890abcdef12345678?tags=x&tags=y",
      init: { headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-token" } },
    });
    expect(fetchCalls[1]).toMatchObject({
      url: "https://api.example/createThing",
      init: {
        method: "POST",
        body: JSON.stringify({ title: "Created", count: 2 }),
        headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-token" },
      },
    });
  });

  test("names the endpoint and the declaration it lacks when a non-nullable return answers null", async () => {
    setMockFetch();
    jsonResponses.push(null, null, null);
    const lookupSignal: SerializedSignal = {
      endpoint: {
        species: { type: "query", args: [], returns: { refName: "Any" } },
        speciesOrNone: { type: "query", args: [], returns: { refName: "Any", nullable: true } },
        renameSpecies: { type: "mutation", args: [], returns: { refName: "String" } },
      },
    };
    const client = new FetchClient("https://api.example", {}, { service: lookupSignal });

    await expect(client.handler.species()).rejects.toThrow(
      "query species answered null, but its return is not nullable: answer a value, or declare { nullable: true } and answer null",
    );
    expect(await client.handler.speciesOrNone()).toBeNull();
    await expect(client.handler.renameSpecies()).rejects.toThrow("mutation renameSpecies answered null");
  });

  test("refuses an empty or absent path argument by name before anything is sent", async () => {
    setMockFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });

    for (const id of ["", undefined])
      await expect(client.handler.getThing(id as never, [], null)).rejects.toMatchObject({
        error: "base.error.requiredArgument",
        data: { name: "id" },
      });
    expect(fetchCalls).toHaveLength(0);
  });

  test("sends a mutation with the verb it declares", async () => {
    setMockFetch();
    jsonResponses.push("patched");
    const restSignal: SerializedSignal = {
      endpoint: {
        patchThing: {
          type: "mutation",
          method: "PATCH",
          args: [arg("body", "title")],
          returns: { refName: "String" },
        },
      },
    };
    const client = new FetchClient("https://api.example", {}, { service: restSignal });

    expect(await client.handler.patchThing("Renamed")).toBe("patched");
    expect(fetchCalls[0]).toMatchObject({
      url: "https://api.example/patchThing",
      init: { method: "PATCH", body: JSON.stringify({ title: "Renamed" }) },
    });
  });

  test("supports explicit auth token, request auth, crystalize false, upload bodies, and clone", async () => {
    setMockFetch();
    jsonResponses.push({ title: "Raw", count: 1, nested: { label: "N" } }, "RequestAuth", "uploaded", "cloned");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const file = new Blob(["file"]);

    const raw = await client.handler.createThing("Raw", 1, { token: "explicit", crystalize: false });
    const requestResult = requestStorage
      ? await requestStorage.run(
          new Request("https://example.test", { headers: { authorization: "Bearer request-token" } }),
          async () => {
            setAkanPublicEnv();
            return await client.handler.getThing("abcdefabcdefabcdefabcdef", [], null);
          },
        )
      : "RequestAuth";
    const uploaded = await client.handler.uploadThing(file, "file-title");
    const cloned = client.clone({ origin: "https://clone.example", connect: false, jwt: "clone-jwt" });
    const cloneResult = await (
      cloned as unknown as { getThing: (id: string, tags: string[], empty: null) => Promise<unknown> }
    ).getThing("bbbbbbbbbbbbbbbbbbbbbbbb", [], null);

    expect(raw).toEqual({ title: "Raw", count: 1, nested: { label: "N" } });
    expect(requestResult).toBe("RequestAuth");
    expect(uploaded).toBe("uploaded");
    expect(cloneResult).toBe("cloned");
    expect(fetchCalls[0]?.init?.headers).toMatchObject({ Authorization: "Bearer explicit" });
    expect(fetchCalls[1]?.init?.headers).toMatchObject({ Authorization: "Bearer request-token" });
    expect(fetchCalls[2]?.init?.body).toBeInstanceOf(FormData);
    expect(fetchCalls[2]?.init?.headers).toEqual({ Accept: "application/json", ...sessionTokenContract.makeHeaders() });
    expect(fetchCalls[3]).toMatchObject({
      url: "https://clone.example/custom/bbbbbbbbbbbbbbbbbbbbbbbb",
      init: { headers: { "Content-Type": "application/json", Authorization: "Bearer clone-jwt" } },
    });
  });

  test("asks its own server for body tokens from everywhere but a server-rendered page, which sends no token either", async () => {
    setMockFetch();
    jsonResponses.push("page", "csr", "server", "partner", "signed-in page");
    setAkanPublicEnv();
    const env = getEnv();
    const pinned = spyOn(base, "getEnv");
    const sent = (idx: number) => new Headers(fetchCalls[idx]?.init?.headers as HeadersInit);
    try {
      const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
      const callFrom = async (side: "client" | "server", renderMode: "ssr" | "csr", option?: { origin: string }) => {
        pinned.mockReturnValue({ ...env, side, renderMode });
        await client.handler.getThing("abcdefabcdefabcdefabcdef", [], null, option);
      };
      await callFrom("client", "ssr");
      await callFrom("client", "csr");
      await callFrom("server", "ssr");
      await callFrom("server", "ssr", { origin: "https://partner.example" });
      client.setJwt(null);
      await callFrom("client", "ssr");
    } finally {
      pinned.mockRestore();
    }
    expect([0, 1, 2, 3, 4].map((idx) => sent(idx).get(sessionTokenContract.header))).toEqual([
      null,
      sessionTokenContract.body,
      sessionTokenContract.body,
      null,
      null,
    ]);
    expect(sent(4).get("authorization")).toBeNull();
  });

  test("reads the SSR credential from one app-scoped cookie, never the bare key or a duplicated one", async () => {
    if (!requestStorage) return;
    const storage = requestStorage;
    setMockFetch();
    jsonResponses.push("Scoped", "Legacy", "Neighbour", "Duplicate", "Bearer");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    setAkanPublicEnv();
    // Read back: `getEnv()` caches on first call, and the workspace runner sets an `AKAN_PUBLIC_ENV` this does not.
    const { appName, environment } = getEnv();
    const jwtOf = (tokenApp: string) =>
      `header.${Buffer.from(JSON.stringify({ appName: tokenApp, environment })).toString("base64url")}.signature`;
    const own = jwtOf(appName);
    const neighbour = jwtOf(`${appName}-neighbour`);
    const call = async (cookie: string, authorization?: string) =>
      await storage.run(
        new Request("https://example.test", { headers: { cookie, ...(authorization ? { authorization } : {}) } }),
        async () => {
          setAkanPublicEnv();
          return await client.handler.getThing("abcdefabcdefabcdefabcdef", [], null);
        },
      );

    await call(`jwt:${appName}=${own}; jwt:${appName}-neighbour=${neighbour}`);
    await call(`jwt=${own}`);
    await call(`jwt=${neighbour}`);
    await call(`jwt:${appName}=${own}; jwt:${appName}=${neighbour}`);
    await call(`jwt:${appName}=${own}; jwt:${appName}=${neighbour}`, `Bearer ${own}`);

    expect(fetchCalls[0]?.init?.headers).toMatchObject({ Authorization: `Bearer ${own}` });
    expect(fetchCalls[1]?.init?.headers).not.toHaveProperty("Authorization");
    expect(fetchCalls[2]?.init?.headers).not.toHaveProperty("Authorization");
    expect(fetchCalls[3]?.init?.headers).not.toHaveProperty("Authorization");
    expect(fetchCalls[4]?.init?.headers).toMatchObject({ Authorization: `Bearer ${own}` });
  });

  test("sends requests to the FetchPolicy.origin host instead of the client origin", async () => {
    setMockFetch();
    jsonResponses.push("pong", { title: "Created", count: 2, nested: { label: "N" } });
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });

    // trailing slash on the override host must be normalized away
    const queried = await client.handler.getThing("1234567890abcdef12345678", [], null, {
      origin: "https://akan-debug.akanjs.com/",
    });
    const created = await client.handler.createThing("Created", 2, { origin: "https://akan-debug.akanjs.com" });

    expect(queried).toBe("pong");
    expect(created).toBeInstanceOf(FetchTestFull);
    expect(fetchCalls[0]?.url).toBe("https://akan-debug.akanjs.com/custom/1234567890abcdef12345678");
    expect(fetchCalls[1]?.url).toBe("https://akan-debug.akanjs.com/createThing");
  });

  test("uses FetchPolicy.origin verbatim, including the global api prefix supplied by the caller", async () => {
    setMockFetch();
    jsonResponses.push("pong", { title: "Created", count: 2, nested: { label: "N" } });
    const client = new FetchClient("https://api.example/api", {}, { service: serviceSignal });

    // the caller is responsible for including the server global prefix (e.g. "/api")
    const queried = await client.handler.getThing("1234567890abcdef12345678", [], null, {
      origin: "https://edge.example.com/api",
    });
    const created = await client.handler.createThing("Created", 2, { origin: "https://edge.example.com/api" });

    expect(queried).toBe("pong");
    expect(created).toBeInstanceOf(FetchTestFull);
    expect(fetchCalls[0]?.url).toBe("https://edge.example.com/api/custom/1234567890abcdef12345678");
    expect(fetchCalls[1]?.url).toBe("https://edge.example.com/api/createThing");
  });

  test("bypasses the request-query cache when FetchPolicy.origin is set", async () => {
    if (!requestStorage) return;
    setMockFetch();
    jsonResponses.push("origin", "override-1", "override-2");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });

    const result = await requestStorage.run(new Request("https://example.test"), async () => {
      const cachedA = await client.handler.getThing("1234567890abcdef12345678", [], null);
      const cachedB = await client.handler.getThing("1234567890abcdef12345678", [], null);
      const overrideA = await client.handler.getThing("1234567890abcdef12345678", [], null, {
        origin: "https://akan-debug.akanjs.com",
      });
      const overrideB = await client.handler.getThing("1234567890abcdef12345678", [], null, {
        origin: "https://akan-debug.akanjs.com",
      });
      return { cachedA, cachedB, overrideA, overrideB };
    });

    // origin requests share the memoized cache: the second call reuses the first response
    expect(result.cachedA).toBe("origin");
    expect(result.cachedB).toBe("origin");
    // url overrides skip the cache entirely: each call performs a fresh fetch
    expect(result.overrideA).toBe("override-1");
    expect(result.overrideB).toBe("override-2");
    expect(fetchCalls.map((call) => call.url)).toEqual([
      "https://api.example/custom/1234567890abcdef12345678",
      "https://akan-debug.akanjs.com/custom/1234567890abcdef12345678",
      "https://akan-debug.akanjs.com/custom/1234567890abcdef12345678",
    ]);
  });

  test("shares one request between identical queries a tab has in flight, and none once it settled", async () => {
    const requests = setGatedFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const ask = () => client.handler.getThing("1234567890abcdef12345678", [], null) as Promise<string>;

    const serverPair = [ask(), ask()];
    expect(requests).toHaveLength(2);
    for (const request of requests.splice(0)) request.answer("server");
    expect(await Promise.all(serverPair)).toEqual(["server", "server"]);

    Object.assign(globalThis, { window: {} });
    try {
      const tabPair = [ask(), ask()];
      const otherArgs = client.handler.getThing("1234567890abcdef12345678", ["x"], null) as Promise<string>;
      expect(requests).toHaveLength(2);
      requests[0]?.answer("shared");
      requests[1]?.answer("other");
      expect(await Promise.all([...tabPair, otherArgs])).toEqual(["shared", "shared", "other"]);

      const later = ask();
      expect(requests).toHaveLength(3);
      requests[2]?.answer("fresh");
      expect(await later).toBe("fresh");
    } finally {
      Reflect.deleteProperty(globalThis, "window");
    }
  });

  test("a query of a new round joins none sent before it, and each caller gets the answer it waits for", async () => {
    const requests = setGatedFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const ask = () => client.handler.getThing("1234567890abcdef12345678", [], null) as Promise<string>;
    Object.assign(globalThis, { window: {} });
    try {
      const before = ask();
      ReadRound.begin();
      const after = ask();
      expect(requests).toHaveLength(2);
      requests[0]?.answer("before");
      expect(await before).toBe("before");
      const joined = ask();
      expect(requests).toHaveLength(2);
      requests[1]?.answer("after");
      expect(await Promise.all([after, joined])).toEqual(["after", "after"]);
    } finally {
      Reflect.deleteProperty(globalThis, "window");
    }
  });

  test("keeps a shared query running while a caller still waits on it, and stops it when the last one aborts", async () => {
    const requests = setGatedFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const ask = (signal?: AbortSignal) =>
      client.handler.getThing("1234567890abcdef12345678", [], null, { signal }) as Promise<string>;
    Object.assign(globalThis, { window: {} });
    try {
      const first = new AbortController();
      const firstAnswer = ask(first.signal).catch((error: unknown) => error);
      const secondAnswer = ask();
      first.abort();
      expect(AbortSignals.isAbort(await firstAnswer)).toBe(true);
      expect(requests[0]?.signal?.aborted).toBe(false);
      requests[0]?.answer("kept");
      expect(await secondAnswer).toBe("kept");

      const [a, b] = [new AbortController(), new AbortController()];
      const answers = [ask(a.signal), ask(b.signal)].map((answer) => answer.catch((error: unknown) => error));
      a.abort();
      expect(requests[1]?.signal?.aborted).toBe(false);
      b.abort();
      expect(requests[1]?.signal?.aborted).toBe(true);
      expect((await Promise.all(answers)).every(AbortSignals.isAbort)).toBe(true);

      const again = ask();
      expect(requests).toHaveLength(3);
      requests[2]?.answer("again");
      expect(await again).toBe("again");
    } finally {
      Reflect.deleteProperty(globalThis, "window");
    }
  });

  test("sends a query of its own after a write or a credential change, never joining one sent before", async () => {
    const requests = setGatedFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const ask = () => client.handler.getThing("1234567890abcdef12345678", [], null) as Promise<string>;
    Object.assign(globalThis, { window: {} });
    try {
      const beforeWrite = ask();
      const created = client.handler.createThing("Created", 2);
      const duringWrite = ask();
      requests[1]?.answer({ title: "Created", count: 2, nested: { label: "N" } });
      await created;
      const afterWrite = ask();
      expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
        "/custom/1234567890abcdef12345678",
        "/createThing",
        "/custom/1234567890abcdef12345678",
        "/custom/1234567890abcdef12345678",
      ]);
      requests[0]?.answer("before");
      requests[2]?.answer("during");
      requests[3]?.answer("after");
      expect(await Promise.all([beforeWrite, duringWrite, afterWrite])).toEqual(["before", "during", "after"]);

      client.setJwt(null);
      const signedIn = ask();
      client.setJwt(null);
      const signedOut = ask();
      expect(requests).toHaveLength(6);
      requests[4]?.answer("alice");
      requests[5]?.answer("nobody");
      expect(await Promise.all([signedIn, signedOut])).toEqual(["alice", "nobody"]);
    } finally {
      Reflect.deleteProperty(globalThis, "window");
    }
  });

  test("sends a query of its own after a server push, never joining one sent before", async () => {
    setFakeWebSocket();
    const requests = setGatedFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const ask = () => client.handler.getThing("1234567890abcdef12345678", [], null) as Promise<string>;
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    client.handler.subscribeRoomThing("room-1", () => undefined);
    Object.assign(globalThis, { window: {} });
    try {
      const beforePush = ask();
      ws.receive({ type: "pub", roomId: "roomThing-room%2D1", data: { title: "Published" } });
      const afterPush = ask();
      expect(requests).toHaveLength(2);
      requests[0]?.answer("before");
      requests[1]?.answer("after");
      expect(await Promise.all([beforePush, afterPush])).toEqual(["before", "after"]);
    } finally {
      Reflect.deleteProperty(globalThis, "window");
      client.disconnect();
    }
  });

  test("tells the page its reads may be stale on a write, a message sent and a new credential, not on a push", async () => {
    setFakeWebSocket();
    const requests = setGatedFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    client.handler.subscribeRoomThing("room-1", () => undefined);
    let marks = 0;
    const unsubscribe = StaleReads.subscribe(() => {
      marks += 1;
    });
    try {
      const created = client.handler.createThing("Created", 2);
      expect(marks).toBe(1);
      requests[0]?.answer({ title: "Created", count: 2, nested: { label: "N" } });
      await created;
      expect(marks).toBe(2);

      client.handler.sendThing("hello");
      expect(marks).toBe(3);

      client.setJwt("alice");
      client.setJwt("alice");
      client.clone({ connect: false, jwt: "bob" });
      expect(marks).toBe(4);

      ws.receive({ type: "pub", roomId: "roomThing-room%2D1", data: { title: "Published" } });
      expect(marks).toBe(4);
    } finally {
      unsubscribe();
      client.disconnect();
    }
  });

  test("keeps reads across a write or a message that says it changes none, and marks the rest past a listener that throws", async () => {
    setFakeWebSocket();
    const requests = setGatedFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const ask = () => client.handler.getThing("1234567890abcdef12345678", [], null) as Promise<string>;
    client.connect();
    FakeWebSocket.instances[0].open();
    let marks = 0;
    const unsubscribeFailing = StaleReads.subscribe(() => {
      throw new Error("listener failed");
    });
    const unsubscribe = StaleReads.subscribe(() => {
      marks += 1;
    });
    const consoleError = spyOn(console, "error").mockImplementation(() => undefined);
    Object.assign(globalThis, { window: {} });
    try {
      const beforeWrite = ask();
      const created = client.handler.createThing("Created", 2, { keepsReads: true });
      client.handler.sendThing("typing", { keepsReads: true });
      const afterWrite = ask();
      expect(requests).toHaveLength(2);
      expect(marks).toBe(0);
      requests[1]?.answer({ title: "Created", count: 2, nested: { label: "N" } });
      await created;
      requests[0]?.answer("shared");
      expect(await Promise.all([beforeWrite, afterWrite])).toEqual(["shared", "shared"]);

      const again = client.handler.createThing("Again", 3);
      expect(marks).toBe(1);
      expect(consoleError).toHaveBeenCalledTimes(1);
      requests[2]?.answer({ title: "Again", count: 3, nested: { label: "N" } });
      await again;
      expect(marks).toBe(2);
    } finally {
      consoleError.mockRestore();
      unsubscribeFailing();
      unsubscribe();
      Reflect.deleteProperty(globalThis, "window");
      client.disconnect();
    }
  });

  test("hands a mutation's `keepalive` to the browser", async () => {
    const requests = setGatedFetch();
    const inits: (boolean | undefined)[] = [];
    const gated = globalThis.fetch;
    globalThis.fetch = ((url: string, init?: RequestInit) => {
      inits.push(init?.keepalive);
      return gated(url, init);
    }) as typeof fetch;
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const created = client.handler.createThing("Created", 2, { keepalive: true });
    requests[0]?.answer({ title: "Created", count: 2, nested: { label: "N" } });
    await created;
    expect(inits).toEqual([true]);
  });

  test("sends a query of its own after a file upload or a socket message, never joining one sent before", async () => {
    setFakeWebSocket();
    const requests = setGatedFetch();
    const uploadSignal: SerializedSignal = {
      endpoint: {
        addFiles: {
          type: "mutation",
          fileUpload: true,
          args: [arg("body", "files", { refName: "Upload", arrDepth: 1 }), arg("body", "metas"), arg("body", "type")],
          returns: { refName: "String" },
        },
      },
    };
    const client = new FetchClient(
      "https://api.example",
      {},
      { service: serviceSignal, fetchTestItem: databaseSignal, file: uploadSignal },
    );
    const ask = () => client.handler.getThing("1234567890abcdef12345678", [], null) as Promise<string>;
    Object.assign(globalThis, { window: {} });
    try {
      const beforeUpload = ask();
      const uploading = client.handler.uploadFiles([new File(["x"], "x.txt")], "fetchTestItem") as Promise<unknown>;
      const uploaded = uploading.catch(() => undefined);
      const afterUpload = ask();
      client.handler.sendThing("hello");
      const afterMessage = ask();
      expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
        "/custom/1234567890abcdef12345678",
        "/addFiles",
        "/custom/1234567890abcdef12345678",
        "/custom/1234567890abcdef12345678",
      ]);
      requests[0]?.answer("before upload");
      requests[1]?.answer([]);
      requests[2]?.answer("after upload");
      requests[3]?.answer("after message");
      await uploaded;
      expect(await Promise.all([beforeUpload, afterUpload, afterMessage])).toEqual([
        "before upload",
        "after upload",
        "after message",
      ]);
    } finally {
      Reflect.deleteProperty(globalThis, "window");
      client.disconnect();
    }
  });

  test("in a request, a caller's abort rejects that caller alone and leaves the memoized query to the rest", async () => {
    if (!requestStorage) return;
    const memo = requestStorage;
    const requests = setGatedFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal }, TestErr);
    const ask = (signal?: AbortSignal, id = "1234567890abcdef12345678") =>
      client.handler.getThing(id, [], null, { signal }) as Promise<string>;
    await memo.run(new Request("https://example.test"), async () => {
      const leaving = new AbortController();
      const left = ask(leaving.signal).catch((error: unknown) => error);
      const staying = ask();
      const reason = new Error("left the page");
      leaving.abort(reason);
      expect(await left).toBe(reason);
      expect(requests).toHaveLength(1);
      expect(requests[0]?.signal?.aborted).toBe(false);
      requests[0]?.answer("kept");
      expect(await staying).toBe("kept");

      const spent = new AbortController();
      spent.abort("gone");
      expect(await ask(spent.signal).catch((error: unknown) => error)).toBe("gone");
      expect(await ask(spent.signal, "abcdefabcdefabcdef123456").catch((error: unknown) => error)).toBe("gone");
      const timedOut = (await ask(AbortSignal.abort(new DOMException("timed out", "TimeoutError"))).catch(
        (error: unknown) => error,
      )) as TestErr;
      expect(timedOut).toBeInstanceOf(TestErr);
      expect(timedOut.error).toBe("base.error.gatewayTimeout");
      expect(await ask()).toBe("kept");
      expect(requests).toHaveLength(1);
    });
  });

  test("in a request, a page's capped query keeps its deadline beside a layout's uncapped one, and alike calls share", async () => {
    if (!requestStorage) return;
    const memo = requestStorage;
    const requests = setGatedFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal }, TestErr);
    const ask = (policy?: { timeout?: number; retry?: { attempts: number } | false }) =>
      client.handler.getThing("1234567890abcdef12345678", [], null, policy) as Promise<string>;
    await memo.run(new Request("https://example.test"), async () => {
      const layout = ask();
      const page = ask({ timeout: 20 }).catch((error: unknown) => error) as Promise<TestErr>;
      const pageAgain = ask({ timeout: 20 }).catch((error: unknown) => error) as Promise<TestErr>;
      const layoutAgain = ask();
      const unretried = ask({ retry: false });
      const retried = ask({ retry: { attempts: 2 } });
      expect(requests).toHaveLength(3);

      expect((await page).error).toBe("base.error.gatewayTimeout");
      expect((await pageAgain).error).toBe("base.error.gatewayTimeout");
      expect(requests[0]?.signal?.aborted).toBe(false);
      requests[0]?.answer("layout");
      requests[2]?.answer("retried");
      const answers = await Promise.all([layout, layoutAgain, unretried, retried]);
      expect(answers).toEqual(["layout", "layout", "layout", "retried"]);
      expect(requests).toHaveLength(3);
    });
  });

  test("in a request, a query naming the default timeout, or a retry with its fields in another order, shares", async () => {
    if (!requestStorage) return;
    const memo = requestStorage;
    const requests = setGatedFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal }, TestErr);
    const ask = (policy?: { timeout?: number; retry?: { attempts: number; min: number } }) =>
      client.handler.getThing("1234567890abcdef12345678", [], null, policy) as Promise<string>;
    await memo.run(new Request("https://example.test"), async () => {
      const answers = [
        ask(),
        ask({ timeout: 30_000 }),
        ask({ retry: { attempts: 2, min: 100 } }),
        ask({ retry: { min: 100, attempts: 2 } }),
      ];
      expect(requests).toHaveLength(2);
      requests[0]?.answer("plain");
      requests[1]?.answer("retried");
      expect(await Promise.all(answers)).toEqual(["plain", "plain", "retried", "retried"]);
    });
  });

  test("in a request, a retry field left undefined shares as if absent, and one set to null does not", async () => {
    if (!requestStorage) return;
    const memo = requestStorage;
    const requests = setGatedFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal }, TestErr);
    const ask = (retry: { attempts?: number | null; min?: number }) =>
      client.handler.getThing("1234567890abcdef12345678", [], null, { retry }) as Promise<string>;
    await memo.run(new Request("https://example.test"), async () => {
      const answers = [
        ask({ attempts: 2 }),
        ask({ attempts: 2, min: undefined }),
        ask({ attempts: undefined }),
        ask({ attempts: null }),
      ];
      expect(requests).toHaveLength(3);
      requests[0]?.answer("twice");
      requests[1]?.answer("default");
      requests[2]?.answer("once");
      expect(await Promise.all(answers)).toEqual(["twice", "twice", "default", "once"]);
    });
  });

  test("hands a joiner its copy as the answer lands, before the starter's caller can change it", async () => {
    const requests = setGatedFetch();
    const blobSignal: SerializedSignal = {
      endpoint: { getBlob: { type: "query", args: [], returns: { refName: "Any" } } },
    };
    const client = new FetchClient("https://api.example", {}, { blob: blobSignal });
    Object.assign(globalThis, { window: {} });
    try {
      const starter = (client.handler.getBlob() as Promise<{ x: string }>).then((blob) => {
        blob.x = "changed by the starter";
        return blob;
      });
      const joiner = client.handler.getBlob({ signal: new AbortController().signal }) as Promise<{ x: string }>;
      expect(requests).toHaveLength(1);
      requests[0]?.answer({ x: "server" });
      expect((await starter).x).toBe("changed by the starter");
      expect((await joiner).x).toBe("server");
    } finally {
      Reflect.deleteProperty(globalThis, "window");
    }
  });

  test("never hands a mutation its caller's signal, since one already sent may have run", async () => {
    const requests = setGatedFetch();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const controller = new AbortController();
    const created = client.handler.createThing("Created", 2, { signal: controller.signal });
    controller.abort();
    expect(requests[0]?.signal?.aborted).toBe(false);
    requests[0]?.answer({ title: "Created", count: 2, nested: { label: "N" } });
    expect(((await created) as InstanceType<typeof FetchTestFull>).title).toBe("Created");
  });

  test("clone targets the new origin for queries and mutations while leaving the original intact", async () => {
    setMockFetch();
    jsonResponses.push({ title: "Created", count: 2, nested: { label: "N" } }, "clone-query", "origin-query");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    client.setJwt("origin-jwt");
    const cloned = client.clone({ origin: "https://clone.example", connect: false, jwt: "clone-jwt" }) as unknown as {
      getThing: (id: string, tags: string[], empty: null) => Promise<unknown>;
      createThing: (title: string, count: number) => Promise<unknown>;
    };

    const created = await cloned.createThing("Created", 2);
    const cloneQuery = await cloned.getThing("1234567890abcdef12345678", [], null);
    const originQuery = await client.handler.getThing("1234567890abcdef12345678", [], null);

    expect(created).toBeInstanceOf(FetchTestFull);
    expect(cloneQuery).toBe("clone-query");
    expect(originQuery).toBe("origin-query");
    // clone routes mutations and queries to the new origin with its own jwt
    expect(fetchCalls[0]).toMatchObject({
      url: "https://clone.example/createThing",
      init: { headers: { Authorization: "Bearer clone-jwt" } },
    });
    expect(fetchCalls[1]).toMatchObject({ url: "https://clone.example/custom/1234567890abcdef12345678" });
    // original client keeps its own origin and jwt, unaffected by the clone
    expect(fetchCalls[2]).toMatchObject({
      url: "https://api.example/custom/1234567890abcdef12345678",
      init: { headers: { Authorization: "Bearer origin-jwt" } },
    });
  });

  test("forwards the page request's x-real-ip on a same-origin call made while rendering, never to another origin", async () => {
    if (!requestStorage) return;
    setMockFetch();
    jsonResponses.push("same", "other");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const page = new Request("https://example.test", { headers: { "x-real-ip": "203.0.113.5" } });

    await requestStorage.run(page, async () => {
      setAkanPublicEnv();
      await client.handler.getThing("abcdefabcdefabcdefabcdef", [], null);
      await client.handler.getThing("abcdefabcdefabcdefabcdef", [], null, { origin: "https://edge.example" });
    });

    const forwarded = (idx: number) => new Headers(fetchCalls[idx]?.init?.headers as HeadersInit).get("x-real-ip");
    expect(forwarded(0)).toBe("203.0.113.5");
    expect(forwarded(1)).toBeNull();
  });

  test("forwards the host and scheme the person opened on a same-origin call made while rendering, never elsewhere", async () => {
    if (!requestStorage) return;
    setMockFetch();
    jsonResponses.push("gateway", "edge", "solo", "stranger");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const id = "abcdefabcdefabcdefabcdef";
    const behindGateway = new Request("https://example.test", {
      headers: {
        host: "akan-child",
        "x-forwarded-host": "alpha.tenant.test, edge.internal",
        "x-forwarded-proto": "https",
      },
    });
    const solo = new Request("https://example.test", { headers: { host: "beta.tenant.test" } });

    await requestStorage.run(behindGateway, async () => {
      setAkanPublicEnv();
      await client.handler.getThing(id, [], null);
      await client.handler.getThing(id, [], null, { origin: "https://edge.example" });
    });
    await requestStorage.run(solo, async () => {
      setAkanPublicEnv();
      await client.handler.getThing(id, [], null);
      await client.handler.getThing(id, [], null, { forwardVisitor: false });
    });

    const sent = (idx: number) => {
      const headers = new Headers(fetchCalls[idx]?.init?.headers as HeadersInit);
      return [headers.get("x-forwarded-host"), headers.get("x-forwarded-proto")];
    };
    expect(sent(0)).toEqual(["alpha.tenant.test", "https"]);
    expect(sent(1)).toEqual([null, null]);
    expect(sent(2)).toEqual(["beta.tenant.test", null]);
    expect(sent(3)).toEqual([null, null]);
  });

  test("forwards the hops that led to a page on a same-origin call made while rendering, never elsewhere", async () => {
    if (!requestStorage) return;
    setMockFetch();
    jsonResponses.push("own", "edge", "opted-out", "unknown");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const id = "abcdefabcdefabcdefabcdef";
    const page = new Request("https://example.test", { headers: { [CallerHops.header]: "sealed" } });

    await requestStorage.run(page, async () => {
      setAkanPublicEnv();
      await client.handler.getThing(id, [], null);
      await client.handler.getThing(id, [], null, { origin: "https://edge.example" });
      await client.handler.getThing(id, [], null, { forwardVisitor: false });
    });
    await requestStorage.run(new Request("https://example.test"), async () => {
      await client.handler.getThing(id, [], null);
    });

    const sent = fetchCalls.map(({ init }) => new Headers(init?.headers as HeadersInit).get(CallerHops.header));
    expect(sent).toEqual(["sealed", null, null, null]);
  });

  test("forwards the host's token and context on a same-origin call made while rendering, never invents or leaks them", async () => {
    if (!requestStorage) return;
    setMockFetch();
    jsonResponses.push("own", "edge", "clone", "opted-out", "unhosted");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const id = "abcdefabcdefabcdefabcdef";
    type Getter = { getThing: (id: string, tags: string[], empty: null) => Promise<unknown> };
    const hosted = new Request("https://example.test", {
      headers: { [HostContext.tokenHeader]: "host-secret", [HostContext.valueHeader]: "eyJvcmciOiJhIn0" },
    });

    await requestStorage.run(hosted, async () => {
      setAkanPublicEnv();
      await client.handler.getThing(id, [], null);
      await client.handler.getThing(id, [], null, { origin: "https://edge.example" });
      await (client.clone({ origin: "https://edge.example", connect: false }) as unknown as Getter).getThing(
        id,
        [],
        null,
      );
      await client.handler.getThing(id, [], null, { forwardVisitor: false });
    });
    await requestStorage.run(new Request("https://example.test"), async () => {
      setAkanPublicEnv();
      await client.handler.getThing(id, [], null);
    });

    const sent = (idx: number) => {
      const headers = new Headers(fetchCalls[idx]?.init?.headers as HeadersInit);
      return [headers.get(HostContext.tokenHeader), headers.get(HostContext.valueHeader)];
    };
    expect(fetchCalls.map((call) => new URL(call.url).origin)).toEqual([
      "https://api.example",
      "https://edge.example",
      "https://edge.example",
      "https://api.example",
      "https://api.example",
    ]);
    expect(sent(0)).toEqual(["host-secret", "eyJvcmciOiJhIn0"]);
    for (const idx of [1, 2, 3, 4]) expect(sent(idx)).toEqual([null, null]);
  });

  test("sends a forwardVisitor: false query made while rendering without the visitor, leaving the page cacheable", async () => {
    if (!requestStorage) return;
    setMockFetch();
    jsonResponses.push("stranger", "visitor");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const page = createRequestStore(
      new Request("https://example.test", {
        headers: { authorization: "Bearer visitor", cookie: "jwt=session", "x-real-ip": "203.0.113.5" },
      }),
    );
    const id = "abcdefabcdefabcdefabcdef";

    const usageAfterStrangerCall = await requestStorage.run(page, async () => {
      setAkanPublicEnv();
      await client.handler.getThing(id, [], null, { forwardVisitor: false });
      const usage = { ...page.dynamicUsage };
      await client.handler.getThing(id, [], null);
      return usage;
    });

    const sent = (idx: number) => new Headers(fetchCalls[idx]?.init?.headers as HeadersInit);
    expect([sent(0).get("authorization"), sent(0).get("x-real-ip")]).toEqual([null, null]);
    expect(usageAfterStrangerCall).toEqual({ headers: false, cookies: false });
    expect([sent(1).get("authorization"), sent(1).get("x-real-ip")]).toEqual(["Bearer visitor", "203.0.113.5"]);
    expect(page.dynamicUsage).toEqual({ headers: true, cookies: false });
  });

  test("hands the visitor's credential only to this server: another origin gets the token its caller gave or none", async () => {
    if (!requestStorage) return;
    setMockFetch();
    jsonResponses.push("same", "per-call", "machine", "bare", "same-clone");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const page = new Request("https://example.test", { headers: { authorization: "Bearer visitor" } });
    type Getter = { getThing: (id: string, tags: string[], empty: null) => Promise<unknown> };

    await requestStorage.run(page, async () => {
      setAkanPublicEnv();
      const id = "abcdefabcdefabcdefabcdef";
      await client.handler.getThing(id, [], null);
      await client.handler.getThing(id, [], null, { origin: "https://cloud.example" });
      const machine = client.clone({ origin: "https://cloud.example", jwt: "machine", connect: false });
      await (machine as unknown as Getter).getThing(id, [], null);
      await (client.clone({ origin: "https://cloud.example", connect: false }) as unknown as Getter).getThing(
        id,
        [],
        null,
      );
      await (client.clone({ connect: false }) as unknown as Getter).getThing("bcdefabcdefabcdefabcdefa", [], null);
    });

    const sent = (idx: number) => new Headers(fetchCalls[idx]?.init?.headers as HeadersInit).get("authorization");
    expect([sent(0), sent(1), sent(2), sent(3), sent(4)]).toEqual([
      "Bearer visitor",
      null,
      "Bearer machine",
      null,
      "Bearer visitor",
    ]);
  });

  test("continues the open trace on a server's own calls, to this server and to one a clone names, and sends nothing else", async () => {
    setMockFetch();
    jsonResponses.push("outside", "own", "clone", "per-call");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    type Getter = { getThing: (id: string, tags: string[], empty: null) => Promise<unknown> };
    const id = "abcdefabcdefabcdefabcdef";
    const traceparent = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-00";
    let open: string | undefined;
    TraceContext.registerOutboundReader(() => open);
    try {
      await client.handler.getThing(id, [], null);
      open = traceparent;
      await client.handler.getThing(id, [], null);
      await (client.clone({ origin: "https://cloud.example", connect: false }) as unknown as Getter).getThing(
        id,
        [],
        null,
      );
      await client.handler.getThing(id, [], null, { origin: "https://cloud.example" });
    } finally {
      TraceContext.registerOutboundReader(null);
    }

    const sent = fetchCalls.map((call) => new Headers(call.init?.headers as HeadersInit));
    expect(sent.map((headers) => headers.get("traceparent"))).toEqual([null, traceparent, traceparent, traceparent]);
    expect(sent.map((headers) => [headers.get("x-request-id"), headers.get("x-akan-trace-link")])).toEqual(
      sent.map(() => [null, null]),
    );
    expect(HttpClient.traceHeaders()).toEqual({});
  });

  test("shows a call to be this server's own on the way to this server, and to no other", async () => {
    setMockFetch();
    jsonResponses.push("own", "clone", "per-call", "outside client");
    const own = getEnv().serverHttpUri;
    expect(own).toStartWith("http://localhost");
    type Getter = { getThing: (id: string, tags: string[], empty: null) => Promise<unknown> };
    const client = new FetchClient(own, {}, { service: serviceSignal });
    const clone = client.clone({ origin: "https://cloud.example", connect: false }) as unknown as Getter;
    const outside = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const id = "abcdefabcdefabcdefabcdef";
    TraceContext.registerOwnCallReader(() => "mark");
    try {
      await client.handler.getThing(id, [], null);
      await clone.getThing(id, [], null);
      await client.handler.getThing(id, [], null, { origin: "https://cloud.example" });
      await outside.handler.getThing(id, [], null);
    } finally {
      TraceContext.registerOwnCallReader(null);
    }

    const sent = fetchCalls.map((call) => new Headers(call.init?.headers as HeadersInit).get("x-akan-own-call"));
    expect(sent).toEqual(["mark", null, null, null]);
  });

  test("sends the token setJwt holds only to this client's origin: another origin gets the token its caller gave or none", async () => {
    setMockFetch();
    setFakeWebSocket();
    jsonResponses.push("own", "policy", "token", "clone", "machine", "same-clone", "machine-again");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    client.setJwt("visitor");
    type Getter = { getThing: (id: string, tags: string[], empty: null) => Promise<unknown> };
    const id = "abcdefabcdefabcdefabcdef";

    await client.handler.getThing(id, [], null);
    await client.handler.getThing(id, [], null, { origin: "https://partner.example" });
    await client.handler.getThing(id, [], null, { origin: "https://partner.example", token: "given" });
    await (client.clone({ origin: "https://partner.example", connect: false }) as unknown as Getter).getThing(
      id,
      [],
      null,
    );
    const machine = client.clone({ origin: "https://partner.example", jwt: "machine", connect: false });
    await (machine as unknown as Getter).getThing(id, [], null);
    await (client.clone({ origin: "https://api.example/", connect: false }) as unknown as Getter).getThing(
      id,
      [],
      null,
    );
    await (machine.clone({ connect: false }) as unknown as Getter).getThing(id, [], null);

    const sent = (idx: number) => new Headers(fetchCalls[idx]?.init?.headers as HeadersInit).get("authorization");
    expect([sent(0), sent(1), sent(2), sent(3), sent(4), sent(5), sent(6)]).toEqual([
      "Bearer visitor",
      null,
      "Bearer given",
      null,
      "Bearer machine",
      "Bearer visitor",
      "Bearer machine",
    ]);

    client.handler.subscribeRoomThing("r1", () => undefined, { origin: "https://partner.example" });
    client.setJwt("rotated");
    const partnerSocket = FakeWebSocket.instances.find((ws) => ws.url.startsWith("wss://partner.example"));
    expect(partnerSocket).toBeDefined();
    expect(partnerSocket?.options?.headers).not.toHaveProperty("authorization");
    partnerSocket?.open();
    expect(partnerSocket?.sent.some((frame) => frame.includes("rotated") || frame.includes("visitor"))).toBe(false);
    client.disconnect();
  });

  test("in a signal test each clone names its own client address, unless given one", async () => {
    setMockFetch();
    jsonResponses.push("root", "a", "b", "named");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    FetchClient.useTestClientIps();
    try {
      const [agentA, agentB] = [client.clone({ connect: false }), client.clone({ connect: false })] as unknown as {
        getThing: (id: string, tags: string[], empty: null) => Promise<unknown>;
      }[];
      const named = client.clone({ connect: false, clientIp: "203.0.113.9" }) as unknown as typeof agentA;
      await client.handler.getThing("1234567890abcdef12345678", [], null);
      await agentA?.getThing("1234567890abcdef12345678", [], null);
      await agentB?.getThing("1234567890abcdef12345678", [], null);
      await named.getThing("1234567890abcdef12345678", [], null);
    } finally {
      FetchClient.useTestClientIps(false);
    }

    const sentIp = (idx: number) => new Headers(fetchCalls[idx]?.init?.headers as HeadersInit).get("x-real-ip");
    expect([sentIp(0), sentIp(1), sentIp(2), sentIp(3)]).toEqual([null, "198.18.0.1", "198.18.0.2", "203.0.113.9"]);
  });

  test("a server clone toward another origin opens no socket unless asked, a same-origin one still does", () => {
    setFakeWebSocket();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });

    const cloud = client.clone({ origin: "https://edge.example" });
    cloud.clone({ jwt: "per-request" });
    expect(FakeWebSocket.instances.map((ws) => ws.url)).toEqual([]);

    client.clone({ origin: "https://edge.example", connect: true });
    client.clone({ jwt: "same-origin" });
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[0]?.url.startsWith("wss://edge.example")).toBe(true);
  });

  test("a clone keeps its parent's socket options, retry and budget unless it names its own", async () => {
    setFakeWebSocket();
    setMockFetch();
    type Getter = { getThing: (id: string, tags: string[], empty: null) => Promise<unknown> };
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const cloud = client.clone({
      origin: "https://cloud.example",
      connect: false,
      retry: { min: 1, jitter: 0 },
      ws: { headers: { "x-edge-version": "3" }, tls: { ca: "edge-ca" } },
    });
    cloud.setTimeout(12_345);

    const perRequest = cloud.clone({ jwt: "per-request", connect: true });
    expect(FakeWebSocket.instances[0]?.options).toEqual({
      headers: { "x-edge-version": "3", authorization: "Bearer per-request" },
      tls: { ca: "edge-ca" },
    });
    expect(perRequest.instance.http.timeout).toBe(12_345);
    rawResponses.push(new Response("down", { status: 503 }), Response.json("recovered"));
    expect(await (perRequest as unknown as Getter).getThing("1234567890abcdef12345678", [], null)).toBe("recovered");
    expect(fetchCalls).toHaveLength(2);

    fetchCalls.length = 0;
    const once = cloud.clone({ jwt: "once", connect: false, retry: false }) as unknown as Getter;
    rawResponses.push(new Response("down", { status: 503 }));
    await expect(once.getThing("1234567890abcdef12345678", [], null)).rejects.toMatchObject({ statusCode: 503 });
    expect(fetchCalls).toHaveLength(1);
    perRequest.disconnect();
  });

  test("clone with a different origin does not share the request-query cache with the original", async () => {
    if (!requestStorage) return;
    setMockFetch();
    jsonResponses.push("origin-resp", "clone-resp");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const cloned = client.clone({ origin: "https://clone.example", connect: false }) as unknown as {
      getThing: (id: string, tags: string[], empty: null) => Promise<unknown>;
    };

    const result = await requestStorage.run(new Request("https://example.test"), async () => {
      const originA = await client.handler.getThing("1234567890abcdef12345678", [], null);
      const cloneA = await cloned.getThing("1234567890abcdef12345678", [], null);
      const originB = await client.handler.getThing("1234567890abcdef12345678", [], null);
      const cloneB = await cloned.getThing("1234567890abcdef12345678", [], null);
      return { originA, cloneA, originB, cloneB };
    });

    // the cache key is scoped by origin, so origin and clone resolve to different responses
    expect(result.originA).toBe("origin-resp");
    expect(result.cloneA).toBe("clone-resp");
    // repeated calls reuse each client's own cached response, so no extra fetches happen
    expect(result.originB).toBe("origin-resp");
    expect(result.cloneB).toBe("clone-resp");
    expect(fetchCalls.map((call) => call.url)).toEqual([
      "https://api.example/custom/1234567890abcdef12345678",
      "https://clone.example/custom/1234567890abcdef12345678",
    ]);
  });

  test("in a request, a same-origin clone with its own retry or budget queries alone, and a plain clone shares", async () => {
    if (!requestStorage) return;
    const memo = requestStorage;
    const requests = setGatedFetch();
    type Getter = { getThing: (id: string, tags: string[], empty: null) => Promise<string> };
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    const plain = client.clone({ connect: false });
    const retrying = client.clone({ connect: false, retry: { attempts: 4 } });
    const budgeted = client.clone({ connect: false });
    budgeted.setTimeout(12_345);
    await memo.run(new Request("https://example.test"), async () => {
      const answers = [client.handler, plain, retrying, budgeted].map((fetch) =>
        (fetch as unknown as Getter).getThing("1234567890abcdef12345678", [], null),
      );
      expect(requests).toHaveLength(3);
      requests[0]?.answer("layout");
      requests[1]?.answer("retrying");
      requests[2]?.answer("budgeted");
      expect(await Promise.all(answers)).toEqual(["layout", "layout", "retrying", "budgeted"]);
    });
  });

  test("materializes handlers lazily from local and shared serialized signals", async () => {
    setMockFetch();
    jsonResponses.push("local", "shared");

    const local = new FetchClient("https://local.example", {}, { service: serviceSignal });
    expect(Object.keys(local.handler)).toEqual([]);

    const localResult = await local.handler.getThing("1234567890abcdef12345678", [], null);
    expect(localResult).toBe("local");
    expect(Object.keys(local.handler)).toContain("getThing");

    const shared = new FetchClient("https://shared.example");
    expect(Object.keys(shared.handler)).toEqual([]);

    const sharedResult = await shared.handler.getThing("abcdefabcdefabcdefabcdef", [], null);
    expect(sharedResult).toBe("shared");
    expect(Object.keys(shared.handler)).toContain("getThing");
    expect(fetchCalls.map((call) => call.url)).toEqual([
      "https://local.example/custom/1234567890abcdef12345678",
      "https://shared.example/custom/abcdefabcdefabcdefabcdef",
    ]);
  });

  test("calls a globalPrefix: false endpoint at the origin's root, and every other endpoint under the API prefix", async () => {
    setMockFetch();
    jsonResponses.push("token", "revoked", "item");
    const client = new FetchClient(
      "https://api.example/api",
      {},
      {
        oauth: {
          endpoint: {
            oauthMetadata: {
              type: "query",
              path: "/.well-known/oauth",
              globalPrefix: false,
              args: [],
              returns: { refName: "String" },
            },
            exchangeToken: {
              type: "mutation",
              path: "/oauth/token",
              globalPrefix: false,
              args: [],
              returns: { refName: "String" },
            },
            getItem: { type: "query", path: "/itemDrop/itemDrop", args: [], returns: { refName: "String" } },
          },
        },
      },
    );

    await client.handler.oauthMetadata();
    await client.handler.exchangeToken();
    await client.handler.getItem();
    await client.handler.exchangeToken({ origin: "https://other.example/api/" });

    expect(fetchCalls.map((call) => call.url)).toEqual([
      "https://api.example/.well-known/oauth",
      "https://api.example/oauth/token",
      "https://api.example/api/itemDrop/itemDrop",
      "https://other.example/oauth/token",
    ]);
  });

  test("refreshes cached handlers when a serialized signal is applied again", async () => {
    setMockFetch();
    jsonResponses.push("before", "after");
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });

    expect(await client.handler.getThing("1234567890abcdef12345678", [], null)).toBe("before");

    client.applySignal({
      service: {
        endpoint: {
          getThing: {
            type: "query",
            path: "/changed/:id",
            args: [arg("param", "id", { refName: "ID" }), arg("search", "version")],
            returns: { refName: "String" },
          },
        },
      },
    });

    expect(await client.handler.getThing("1234567890abcdef12345678", "v2")).toBe("after");
    expect(fetchCalls.map((call) => call.url)).toEqual([
      "https://api.example/custom/1234567890abcdef12345678",
      "https://api.example/changed/1234567890abcdef12345678?version=v2",
    ]);
  });

  test("does not require database constants while only indexing shared database signals", () => {
    const missingConstantSignal: SerializedSignal = {
      prefix: "missingConstant",
      getGuards: ["Public"],
      cruGuards: ["Admin"],
      slice: {
        "": { args: [] },
      },
      endpoint: {},
    };

    expect(() => new FetchClient("https://api.example", {}, { missingConstant: missingConstantSignal })).not.toThrow();
    expect(() => new FetchClient("https://shared.example")).not.toThrow();
    expect(() =>
      FetchClient.build<{ fetch: unknown }>({}, { missingConstant: missingConstantSignal }, { connect: false }),
    ).not.toThrow();
  });

  test("offers view and edit exactly when the get handler they read through exists", () => {
    const readOnly: SerializedSignal = {
      prefix: "readOnly",
      getGuards: ["Public"],
      slice: { "": { args: [] } },
      endpoint: {},
    };
    const writeOnly: SerializedSignal = {
      prefix: "writeOnly",
      cruGuards: ["Admin"],
      slice: { "": { args: [] } },
      endpoint: {},
    };
    const handler = new FetchClient("https://api.example", {}, { readOnly, writeOnly }).handler as Record<
      string,
      unknown
    >;

    expect(typeof handler.viewReadOnly).toBe("function");
    expect(handler.editReadOnly).toBeUndefined();
    expect(handler.viewWriteOnly).toBeUndefined();
    expect(handler.editWriteOnly).toBeUndefined();
    expect(typeof handler.mergeWriteOnly).toBe("function");
  });

  test("shares one browser client across app and lib builds so a lib subscribe lands on the connected socket", () => {
    setFakeWebSocket();
    Object.assign(globalThis, { window: {} });
    try {
      const appSignal: SerializedSignal = {
        prefix: "appThing",
        endpoint: { appQuery: { type: "query", args: [], returns: { refName: "String" } } },
      };
      const libSignal: SerializedSignal = {
        prefix: "libThing",
        endpoint: { libRoom: { type: "pubsub", args: [arg("room", "roomId")], returns: { refName: "String" } } },
      };
      const app = FetchClient.build<{ fetch: unknown }>({}, { appThing: appSignal }, { origin: "https://api.example" });
      const lib = FetchClient.build<{ fetch: unknown }>({}, { libThing: libSignal }, { origin: "https://api.example" });

      expect(lib.fetch).toBe(app.fetch);
      const proxy = app.fetch as FetchProxy;
      expect(Object.keys(proxy.instance.serializedSignal)).toEqual(["appThing", "libThing"]);

      proxy.instance.connect();
      const ws = FakeWebSocket.instances[0];
      ws.open();
      (lib.fetch as Record<string, (...args: unknown[]) => unknown>).subscribeLibRoom("r1", () => undefined);
      expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toEqual({
        key: "libRoom",
        data: ["r1"],
        subscribe: true,
        token: expect.any(Number),
      });
    } finally {
      Reflect.deleteProperty(globalThis, "window");
    }
  });

  test("a client's own signals are what it was built from, whatever another client applied since", () => {
    const appSignal: SerializedSignal = {
      prefix: "appThing",
      endpoint: { appQuery: { type: "query", args: [], returns: { refName: "String" } } },
    };
    const input = (serializedSignal: Record<string, SerializedSignal>) =>
      ({ handler: {}, serializedSignal, _FetchType: undefined, _SliceMetaObj: {} }) as const;
    const lib = FetchClient.from(input({ service: serviceSignal }));
    FetchClient.from(lib, input({ appThing: appSignal }));

    expect(Object.keys(lib.serializedSignal)).toEqual(["service", "appThing"]);
    expect(Object.keys(lib.ownSerializedSignal)).toEqual(["service"]);
    expect(Object.keys(FetchClient.from(lib).ownSerializedSignal)).toEqual(["service"]);
    const twice = FetchClient.from(lib, lib).ownSerializedSignal.service ?? {};
    expect(Object.entries(twice).filter(([, value]) => value === undefined)).toEqual([]);
  });

  test("keeps one client per package on the server", () => {
    const serverSignal: SerializedSignal = {
      prefix: "serverThing",
      endpoint: { serverQuery: { type: "query", args: [], returns: { refName: "String" } } },
    };
    const app = FetchClient.build<{ fetch: unknown }>(
      {},
      { serverThing: serverSignal },
      { origin: "https://api.example" },
    );
    const lib = FetchClient.build<{ fetch: unknown }>(
      {},
      { serverThing: serverSignal },
      { origin: "https://api.example" },
    );

    expect(lib.fetch).not.toBe(app.fetch);
  });

  test("runs a method called on the proxy against the instance, so its private fields stay reachable", async () => {
    setMockFetch();
    jsonResponses.push("ok");
    const { fetch: built } = FetchClient.build<{ fetch: unknown }>(
      {},
      { service: serviceSignal },
      { origin: "https://api.example" },
    );
    const proxy = built as FetchProxy & {
      setJwt: (jwt: string | null) => void;
      getThing: (id: string, tags: string[], empty: null) => Promise<unknown>;
    };

    expect(() => proxy.setJwt("proxy-jwt")).not.toThrow();
    expect(proxy.instance.jwt).toBe("proxy-jwt");
    await proxy.getThing("1234567890abcdef12345678", [], null);
    expect(fetchCalls[0]).toMatchObject({ init: { headers: { Authorization: "Bearer proxy-jwt" } } });
  });
});

describe("FetchClient database signal helpers", () => {
  test("registers database base model, slice, and filter metadata", async () => {
    setMockFetch();
    jsonResponses.push(
      { title: "Full", count: 1, nested: { label: "N" } },
      { title: "Light", count: 1, nested: { label: "N" } },
      { title: "Created", count: 2, nested: { label: "N" } },
      { title: "Updated", count: 3, nested: { label: "N" } },
      { title: "Removed", count: 4, nested: { label: "N" } },
      [{ title: "List", count: 1, nested: { label: "N" } }],
      { count: 1 },
      [{ title: "Init", count: 1, nested: { label: "N" } }],
      { count: 1 },
      [{ title: "DefaultInit", count: 1, nested: { label: "N" } }],
      { count: 1 },
    );
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
    expect(Object.keys(client.handler)).toEqual([]);

    const full = await client.handler.fetchTestItem("1234567890abcdef12345678");
    const light = await client.handler.lightFetchTestItem("1234567890abcdef12345678");
    const created = await client.handler.createFetchTestItem({ title: "Created", count: 2, nested: { label: "N" } });
    const updated = await client.handler.updateFetchTestItem("1234567890abcdef12345678", {
      title: "Updated",
      count: 3,
      nested: { label: "N" },
    });
    const removed = await client.handler.removeFetchTestItem("1234567890abcdef12345678");
    const list = (await client.handler.fetchTestItemListByOwner(
      "abcdefabcdefabcdefabcdef",
      0,
      10,
      "latest",
    )) as unknown[];
    const insight = await client.handler.fetchTestItemInsightByOwner("abcdefabcdefabcdefabcdef");
    const init = (await client.handler.initFetchTestItemByOwner("abcdefabcdefabcdefabcdef", {
      page: 1,
      limit: 10,
      sort: "latest",
    })) as Record<string, unknown>;
    const defaultInit = (await client.handler.initFetchTestItem()) as Record<string, Record<string, unknown>>;

    expect(full).toBeInstanceOf(FetchTestFull);
    expect(light).toBeInstanceOf(FetchTestLight);
    expect(created).toBeInstanceOf(FetchTestFull);
    expect(updated).toBeInstanceOf(FetchTestFull);
    expect(removed).toBeInstanceOf(FetchTestFull);
    expect(list[0]).toBeInstanceOf(FetchTestLight);
    expect(insight).toBeInstanceOf(FetchTestInsight);
    expect(init.fetchTestItemListByOwner).toBeInstanceOf(DataList);
    expect(init.fetchTestItemListByOwner).toBe(init.fetchTestItemListByOwner);
    expect(init.fetchTestItemInsightByOwner).toBeInstanceOf(FetchTestInsight);
    expect(defaultInit.fetchTestItemInit.queryArgsOfFetchTestItem).toEqual([]);
    expect(Object.keys(client.handler)).toEqual(
      expect.arrayContaining([
        "fetchTestItem",
        "lightFetchTestItem",
        "createFetchTestItem",
        "updateFetchTestItem",
        "removeFetchTestItem",
        "fetchTestItemListByOwner",
        "fetchTestItemInsightByOwner",
        "initFetchTestItemByOwner",
      ]),
    );
    expect(client.slice.fetchTestItemByOwner).toEqual({
      refName: "fetchTestItem",
      sliceName: "fetchTestItemByOwner",
      argLength: 1,
    });
    expect(client.sortKeyMap.get("fetchTestItem")).toEqual(["latest", "oldest"]);
    expect(client.filterQueryMap.get("fetchTestItem")).toEqual({ byTitle: [arg("param", "title")] });
    expect(fetchCalls.map((call) => call.url)).toEqual([
      "https://api.example/fetchTest/fetchTestItem/1234567890abcdef12345678",
      "https://api.example/fetchTest/lightFetchTestItem/1234567890abcdef12345678",
      "https://api.example/fetchTest/createFetchTestItem",
      "https://api.example/fetchTest/updateFetchTestItem/1234567890abcdef12345678",
      "https://api.example/fetchTest/removeFetchTestItem/1234567890abcdef12345678",
      "https://api.example/fetchTest/fetchTestItemListByOwner/abcdefabcdefabcdefabcdef?skip=0&limit=10&sort=latest",
      "https://api.example/fetchTest/fetchTestItemInsightByOwner/abcdefabcdefabcdefabcdef",
      "https://api.example/fetchTest/fetchTestItemListByOwner/abcdefabcdefabcdefabcdef?skip=0&limit=10&sort=latest",
      "https://api.example/fetchTest/fetchTestItemInsightByOwner/abcdefabcdefabcdefabcdef",
      "https://api.example/fetchTest/fetchTestItemList?skip=0&limit=20&sort=latest",
      "https://api.example/fetchTest/fetchTestItemInsight",
    ]);
  });

  test("creates view/edit helpers and merge helper from base model endpoints", async () => {
    setMockFetch();
    jsonResponses.push(
      { title: "View", count: 1, nested: { label: "N" } },
      { title: "ViewRaw", count: 1, nested: { label: "N" } },
      { title: "Updated", count: 2, nested: { label: "N" } },
    );
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
    expect(Object.keys(client.handler)).toEqual([]);

    const view = (await client.handler.viewFetchTestItem("1234567890abcdef12345678")) as {
      fetchTestItem: unknown;
      fetchTestItemView: { fetchTestItemObj: unknown };
    };
    const edit = (await client.handler.getFetchTestItemEdit("abcdefabcdefabcdefabcdef")) as {
      fetchTestItemObj: unknown;
    };
    const merged = await client.handler.mergeFetchTestItem(
      { id: "bbbbbbbbbbbbbbbbbbbbbbbb" },
      { title: "Merged", count: 2, nested: { label: "N" } },
    );

    expect(view.fetchTestItem).toBeInstanceOf(FetchTestFull);
    expect(view.fetchTestItemView.fetchTestItemObj).toMatchObject({ title: "View" });
    expect(edit.fetchTestItemObj).toMatchObject({ title: "ViewRaw" });
    expect(merged).toBeInstanceOf(FetchTestFull);
    expect(Object.keys(client.handler)).toEqual(
      expect.arrayContaining(["viewFetchTestItem", "fetchTestItem", "getFetchTestItemEdit", "mergeFetchTestItem"]),
    );
    expect(fetchCalls.at(-1)?.url).toBe("https://api.example/fetchTest/updateFetchTestItem/bbbbbbbbbbbbbbbbbbbbbbbb");
  });

  test("parses the response in place for the caller that started it, and a copy for the next", async () => {
    setMockFetch();
    setAkanPublicEnv();
    if (!requestStorage) return;
    jsonResponses.push({ title: "Shared", count: 1, nested: { label: "N" } });
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });

    const [first, second] = await requestStorage.run(new Request("https://example.test/page"), async () => {
      const owner = (await client.handler.getFetchTestItemView("1234567890abcdef12345678")) as {
        fetchTestItemObj: object;
      };
      const later = (await client.handler.getFetchTestItemView("1234567890abcdef12345678")) as {
        fetchTestItemObj: object;
      };
      return [owner.fetchTestItemObj, later.fetchTestItemObj];
    });

    expect(fetchCalls).toHaveLength(1);
    expect(second).toEqual(first);
    expect(second).not.toBe(first);
  });

  test("hands out one promise per init field, and awaiting reuses the same instances", async () => {
    setMockFetch();
    jsonResponses.push([{ title: "Row", count: 1, nested: { label: "N" } }], { count: 1 });
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
    const handle = client.handler.initFetchTestItemByOwner("abcdefabcdefabcdefabcdef") as unknown as PromiseLike<
      Record<string, unknown>
    > & {
      fetchTestItemInitByOwner: Promise<Record<string, unknown>>;
      fetchTestItemListByOwner: Promise<DataList<{ id: string }>>;
      fetchTestItemInsightByOwner: Promise<unknown>;
    };

    const list = await handle.fetchTestItemListByOwner;
    const serverInit = await handle.fetchTestItemInitByOwner;
    expect(list).toBeInstanceOf(DataList);
    expect(serverInit.lastPageOfFetchTestItem).toBe(1);

    const awaited = await handle;
    expect(awaited.fetchTestItemListByOwner).toBe(list);
    expect(awaited.fetchTestItemInitByOwner).toBe(serverInit);
    // Reading fields and then awaiting is one round of requests, not two.
    expect(fetchCalls).toHaveLength(2);
  });

  test("an init names the live cursors its list and insight came with, to a caller that shares the queries too", async () => {
    if (!requestStorage) return;
    const memo = requestStorage;
    let stamped = true;
    globalThis.fetch = (async (url: string | URL | Request) => {
      const insight = String(url).includes("Insight");
      const headers = stamped ? { [liveReadHeader]: insight ? "of-insight" : "of-list" } : undefined;
      return Response.json(insight ? { count: 1 } : [{ title: "Row", count: 1, nested: { label: "N" } }], { headers });
    }) as unknown as typeof globalThis.fetch;
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
    const initOf = async () => {
      const handle = client.handler.initFetchTestItemByOwner("abcdefabcdefabcdefabcdef") as unknown as {
        fetchTestItemInitByOwner: Promise<Record<string, unknown>>;
      };
      return await handle.fetchTestItemInitByOwner;
    };
    const twoReads = () =>
      memo.run(new Request("https://example.test"), async () => [await initOf(), await initOf()] as const);
    for (const init of await twoReads()) expect(init.liveReads).toEqual(["of-list", "of-insight"]);
    stamped = false;
    for (const init of await twoReads()) expect(init).not.toHaveProperty("liveReads");
  });

  test("resolves the list without waiting for the aggregate", async () => {
    setMockFetch();
    const mockFetch = globalThis.fetch;
    let releaseInsight!: () => void;
    const insightHeld = new Promise<void>((resolve) => {
      releaseInsight = resolve;
    });
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes("Insight")) await insightHeld;
      return await mockFetch(url as string, init);
    }) as typeof fetch;
    jsonResponses.push([{ title: "Row", count: 1, nested: { label: "N" } }], { count: 1 });
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
    const handle = client.handler.initFetchTestItemByOwner("abcdefabcdefabcdefabcdef") as unknown as {
      fetchTestItemInitByOwner: Promise<Record<string, unknown>>;
      fetchTestItemListByOwner: Promise<DataList<{ id: string }>>;
    };

    let initSettled = false;
    void handle.fetchTestItemInitByOwner.then(() => {
      initSettled = true;
    });
    expect(await handle.fetchTestItemListByOwner).toBeInstanceOf(DataList);
    await new Promise((resolve) => originalSetTimeout(resolve, 5));
    expect(initSettled).toBe(false);

    releaseInsight();
    expect((await handle.fetchTestItemInitByOwner).lastPageOfFetchTestItem).toBe(1);
  });

  test("skips the aggregate query when the caller opts out of the insight", async () => {
    setMockFetch();
    jsonResponses.push([{ title: "Row", count: 1, nested: { label: "N" } }]);
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
    const handle = client.handler.initFetchTestItemByOwner("abcdefabcdefabcdefabcdef", {
      limit: 0,
      insight: false,
    }) as unknown as {
      fetchTestItemInitByOwner: Promise<Record<string, unknown>>;
      fetchTestItemInsightByOwner: Promise<unknown>;
    };

    const serverInit = await handle.fetchTestItemInitByOwner;
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]?.url).toContain("fetchTestItemListByOwner");
    expect(serverInit.fetchTestItemObjInsight).toBeNull();
    expect(serverInit.lastPageOfFetchTestItem).toBe(1);
    expect(await handle.fetchTestItemInsightByOwner).toBeInstanceOf(FetchTestInsight);
  });

  test("a first page of as many rows as one answer holds says that more may follow, as the store does", async () => {
    setMockFetch();
    const rowsOf = (count: number) =>
      Array.from({ length: count }, (_, idx) => ({ title: `Row ${idx}`, count: 1, nested: { label: "N" } }));
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
    const hasMore = async (limit: number, served: number) => {
      jsonResponses.push(rowsOf(served));
      const handle = client.handler.initFetchTestItemByOwner("abcdefabcdefabcdefabcdef", {
        limit,
        insight: false,
      }) as unknown as { fetchTestItemInitByOwner: Promise<Record<string, unknown>> };
      return (await handle.fetchTestItemInitByOwner).hasMoreOfFetchTestItem;
    };

    expect(await hasMore(0, MAX_PAGE_SIZE)).toBe(true);
    expect(await hasMore(MAX_PAGE_SIZE + 100, MAX_PAGE_SIZE)).toBe(true);
    expect(await hasMore(2, 2)).toBe(true);
    expect(await hasMore(0, 3)).toBe(false);
    expect(await hasMore(2, 1)).toBe(false);
  });

  test("hands out the view payload and the model as separate promises", async () => {
    setMockFetch();
    jsonResponses.push({ title: "View", count: 1, nested: { label: "N" } });
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
    const handle = client.handler.viewFetchTestItem("1234567890abcdef12345678") as unknown as PromiseLike<
      Record<string, unknown>
    > & {
      fetchTestItem: Promise<unknown>;
      fetchTestItemView: Promise<Record<string, unknown>>;
    };

    const view = await handle.fetchTestItemView;
    expect(view.fetchTestItemObj).toMatchObject({ title: "View" });
    const awaited = await handle;
    expect(awaited.fetchTestItemView).toBe(view);
    expect(awaited.fetchTestItem).toBeInstanceOf(FetchTestFull);
    expect(fetchCalls).toHaveLength(1);
  });

  test("does not leave an unhandled rejection when nothing reads a field", async () => {
    setMockFetch();
    rawResponses.push(new Error("list down"), new Error("insight down"));
    const rejections: unknown[] = [];
    const collect = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", collect);
    try {
      const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
      client.handler.initFetchTestItemByOwner("abcdefabcdefabcdefabcdef");
      await new Promise((resolve) => originalSetTimeout(resolve, 10));
      expect(rejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", collect);
    }
  });

  test("does not leave an unhandled rejection for a field read and never handed on, as by a render that threw first", async () => {
    setMockFetch();
    rawResponses.push(new Error("list down"), new Error("insight down"));
    const rejections: unknown[] = [];
    const collect = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", collect);
    try {
      const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
      const handle = client.handler.initFetchTestItemByOwner("abcdefabcdefabcdefabcdef") as unknown as {
        fetchTestItemInitByOwner: Promise<unknown>;
      };
      const { fetchTestItemInitByOwner } = handle;
      await new Promise((resolve) => originalSetTimeout(resolve, 10));
      expect(rejections).toEqual([]);
      await expect(fetchTestItemInitByOwner).rejects.toThrow();
    } finally {
      process.off("unhandledRejection", collect);
    }
  });

  test("reports a failed request to whoever awaits the handle", async () => {
    setMockFetch();
    rawResponses.push(new Error("list down"), new Error("insight down"));
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
    const handle = client.handler.initFetchTestItemByOwner("abcdefabcdefabcdefabcdef") as unknown as PromiseLike<
      Record<string, unknown>
    >;

    await expect(Promise.resolve(handle)).rejects.toThrow();
  });

  test("marks a field's failure as a streamed read that keeps its render out of the cache, and an awaited one's not", async () => {
    setMockFetch();
    setAkanPublicEnv();
    if (!requestStorage) return;
    rawResponses.push(
      new Error("list down"),
      new Error("insight down"),
      new Error("list down"),
      new Error("insight down"),
    );
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
    const ownerId = "abcdefabcdefabcdefabcdef";

    const streamed = await requestStorage.run(new Request("https://example.test/streamed"), async () => {
      const handle = client.handler.initFetchTestItemByOwner(ownerId) as unknown as {
        fetchTestItemInitByOwner: Promise<unknown>;
      };
      const reason = await handle.fetchTestItemInitByOwner.then(
        () => null,
        (error: unknown) => error,
      );
      return { reason, cacheable: getRequestPolicy()?.cacheable };
    });
    expect(streamed.reason).toBeInstanceOf(Error);
    expect(StreamedRead.is(streamed.reason)).toBe(true);
    expect(streamed.cacheable).toBe(false);

    const awaited = await requestStorage.run(new Request("https://example.test/awaited"), async () => {
      const reason = await (client.handler.getFetchTestItemInitByOwner(ownerId) as Promise<unknown>).then(
        () => null,
        (error: unknown) => error,
      );
      return { reason, cacheable: getRequestPolicy()?.cacheable };
    });
    expect(awaited.reason).toBeInstanceOf(Error);
    expect(StreamedRead.is(awaited.reason)).toBe(false);
    expect(awaited.cacheable).not.toBe(false);
  });
});

describe("WsClient", () => {
  test("a URL the WebSocket constructor refuses is logged, not thrown into the caller's effect", () => {
    const client = new WsClient("app://localhost:80/api/ws");
    const errors: string[] = [];
    client.logger.error = ((message: string) => errors.push(message)) as typeof client.logger.error;

    expect(() => client.connect()).not.toThrow();
    expect(errors).toEqual([expect.stringContaining("app://localhost:80/api/ws")]);
    expect(client.connected).toBe(false);
    expect(client.state).toBe("closed");
    client.destroy();
  });

  test("counts a socket its constructor refuses as a failed attempt, retried and then given up on", async () => {
    const states: string[] = [];
    const client = new WsClient("app://localhost:80/api/ws").configure({
      reconnect: { min: 1, jitter: 0, maxAttempts: 1 },
      onStateChange: (state) => states.push(state),
    });
    client.logger.error = (() => undefined) as typeof client.logger.error;
    client.connect();
    await waitUntil(() => client.state === "gaveUp");
    expect(states).toEqual(["connecting", "closed", "connecting", "closed", "gaveUp"]);

    // A hook that reconnects on close would otherwise call the throwing constructor again from inside its own catch.
    const hooked: WsClient = new WsClient("app://localhost:80/api/ws").configure({
      reconnect: false,
      onStateChange: (state) => {
        if (state === "closed") hooked.connect();
      },
    });
    hooked.logger.error = (() => undefined) as typeof hooked.logger.error;
    expect(() => hooked.connect()).not.toThrow();
    expect(hooked.state).toBe("gaveUp");
  });

  test("counts a socket dropped right after the upgrade as a failed attempt, and one that stayed up as a recovery", async () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws").configure({ reconnect: { min: 1, jitter: 0, maxAttempts: 1 } });
    client.connect();
    FakeWebSocket.instances[0].open();
    setSystemTime(new Date(Date.now() + WsClient.stableMs));
    FakeWebSocket.instances[0].close();
    await waitUntil(() => FakeWebSocket.instances.length > 1);

    FakeWebSocket.instances[1].open();
    FakeWebSocket.instances[1].close();
    await waitUntil(() => client.state === "gaveUp");
    expect(client.state).toBe("gaveUp");
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  test("keeps the socket a state hook opens on close, instead of orphaning it for a reconnect of its own", async () => {
    for (const reconnect of [false, { min: 1, jitter: 0 }] as const) {
      setFakeWebSocket();
      let reconnecting = true;
      const client: WsClient = new WsClient("ws://example/ws").configure({
        reconnect,
        onStateChange: (state) => {
          if (state === "closed" && reconnecting) client.connect();
        },
      });
      client.subscribe({ key: "roomKey", data: ["r1"], handleEvent: () => undefined });
      client.connect();
      FakeWebSocket.instances[0].open();
      FakeWebSocket.instances[0].close();
      await new Promise((resolve) => originalSetTimeout(resolve, 20));

      expect(FakeWebSocket.instances).toHaveLength(2);
      const second = FakeWebSocket.instances[1];
      second.open();
      expect(client.state).toBe("open");
      expect(JSON.parse(second.sent[0] ?? "{}")).toEqual({
        key: "roomKey",
        data: ["r1"],
        subscribe: true,
        token: expect.any(Number),
      });
      client.emit("send", ["hello"]);
      expect(JSON.parse(second.sent.at(-1) ?? "{}")).toEqual({ key: "send", data: ["hello"] });
      reconnecting = false;
      client.destroy();
    }
  });

  test("renews the credential, then reconnects at once and resubscribes, when the server closes at its expiry", async () => {
    setFakeWebSocket();
    const states: string[] = [];
    let renewals = 0;
    let finishRenewal = () => {};
    const client = new WsClient("ws://example/ws").configure({
      reconnect: { min: 60_000, jitter: 0 },
      onStateChange: (state) => states.push(state),
      onCredentialExpired: () => {
        renewals += 1;
        return new Promise<void>((resolve) => {
          finishRenewal = resolve;
        });
      },
    });
    client.subscribe({ key: "roomKey", data: ["r1"], handleEvent: () => undefined });
    client.connect();
    FakeWebSocket.instances[0].open();
    FakeWebSocket.instances[0].close(websocketCredentialContract.expiredCode, "credential expired");
    await new Promise((resolve) => originalSetTimeout(resolve, 5));
    expect(renewals).toBe(1);
    expect(FakeWebSocket.instances).toHaveLength(1);

    finishRenewal();
    await waitUntil(() => FakeWebSocket.instances.length > 1);
    expect(FakeWebSocket.instances).toHaveLength(2);
    FakeWebSocket.instances[1].open();
    expect(JSON.parse(FakeWebSocket.instances[1].sent[0] ?? "{}")).toMatchObject({ key: "roomKey", subscribe: true });
    expect(states).toEqual(["connecting", "open", "closed", "connecting", "open"]);
    client.destroy();
  });

  test("reconnects after a credential renewal that throws or never answers, and not after a destroy", async () => {
    const renewTimeoutMs = WsClient.renewTimeoutMs;
    WsClient.renewTimeoutMs = 10;
    try {
      for (const onCredentialExpired of [
        () => {
          throw new Error("refresh refused");
        },
        () => new Promise<void>(() => undefined),
      ]) {
        setFakeWebSocket();
        const client = new WsClient("ws://example/ws").configure({
          reconnect: { min: 60_000, jitter: 0 },
          onCredentialExpired,
        });
        client.logger.warn = (() => undefined) as typeof client.logger.warn;
        client.connect();
        FakeWebSocket.instances[0].open();
        FakeWebSocket.instances[0].close(websocketCredentialContract.expiredCode, "credential expired");
        await waitUntil(() => FakeWebSocket.instances.length > 1);
        expect(FakeWebSocket.instances).toHaveLength(2);
        client.destroy();
      }

      setFakeWebSocket();
      const destroyed = new WsClient("ws://example/ws").configure({ reconnect: { min: 60_000, jitter: 0 } });
      destroyed.connect();
      FakeWebSocket.instances[0].open();
      FakeWebSocket.instances[0].close(websocketCredentialContract.expiredCode, "credential expired");
      destroyed.destroy();
      await new Promise((resolve) => originalSetTimeout(resolve, 30));
      expect(FakeWebSocket.instances).toHaveLength(1);
    } finally {
      WsClient.renewTimeoutMs = renewTimeoutMs;
    }
  });

  test("reconnects as soon as the tab is back online or in view, instead of sitting out the backoff", () => {
    setFakeWebSocket();
    const browser = globalThis as { window?: unknown; document?: unknown };
    const tab = new EventTarget();
    const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    browser.window = tab;
    browser.document = page;
    try {
      const client = new WsClient("ws://example/ws").configure({ reconnect: { min: 60_000, jitter: 0 } });
      client.connect();
      FakeWebSocket.instances[0].open();
      FakeWebSocket.instances[0].close();
      expect(FakeWebSocket.instances).toHaveLength(1);

      tab.dispatchEvent(new Event("online"));
      expect(FakeWebSocket.instances).toHaveLength(2);
      FakeWebSocket.instances[1].close();
      page.visibilityState = "hidden";
      page.dispatchEvent(new Event("visibilitychange"));
      expect(FakeWebSocket.instances).toHaveLength(2);
      page.visibilityState = "visible";
      page.dispatchEvent(new Event("visibilitychange"));
      expect(FakeWebSocket.instances).toHaveLength(3);

      client.destroy();
      tab.dispatchEvent(new Event("online"));
      expect(FakeWebSocket.instances).toHaveLength(3);
    } finally {
      delete browser.window;
      delete browser.document;
    }
  });

  test("a tab back in view asks a quiet socket whether it is still there, and replaces one that does not answer", async () => {
    setFakeWebSocket();
    const browser = globalThis as { window?: unknown; document?: unknown };
    const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    browser.window = new EventTarget();
    browser.document = page;
    const waits: number[] = [];
    globalThis.setTimeout = ((handler: TimerHandler, wait?: number, ...args: unknown[]) => {
      waits.push(wait ?? 0);
      return originalSetTimeout(handler, 0, ...args);
    }) as typeof setTimeout;
    const pingsOf = (ws: FakeWebSocket) => ws.sent.filter((frame) => JSON.parse(frame).key === "__ping").length;
    const comeBack = () => page.dispatchEvent(new Event("visibilitychange"));
    const client = new WsClient("ws://example/ws").configure({ reconnect: { min: 0, jitter: 0 } });
    client.logger.warn = (() => undefined) as typeof client.logger.warn;
    try {
      setSystemTime(new Date("2026-12-24T00:00:00Z"));
      client.connect();
      const ws = FakeWebSocket.instances[0];
      ws.open();
      comeBack();
      expect(pingsOf(ws)).toBe(0);

      setSystemTime(new Date("2026-12-24T00:01:00Z"));
      comeBack();
      comeBack();
      expect(pingsOf(ws)).toBe(1);
      ws.receive({ type: "pong" });
      await new Promise((resolve) => originalSetTimeout(resolve, 10));
      expect(FakeWebSocket.instances).toHaveLength(1);

      setSystemTime(new Date("2026-12-24T00:02:00Z"));
      waits.length = 0;
      ws.close = () => {
        ws.readyState = FakeWebSocket.CLOSING;
      };
      comeBack();
      await waitUntil(() => FakeWebSocket.instances.length > 1);
      expect(waits[0]).toBeLessThanOrEqual(5_000);
      expect(client.state).toBe("connecting");
      ws.receive({ type: "pub", roomId: "late", data: 1 });
      ws.onclose?.({ code: 1006, reason: "" });
      expect(FakeWebSocket.instances).toHaveLength(2);
    } finally {
      client.destroy();
      delete browser.window;
      delete browser.document;
    }
  });

  test("a listener that throws keeps neither the frame nor the refetch after a hole from the room's others", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws");
    client.logger.error = (() => undefined) as typeof client.logger.error;
    client.logger.warn = (() => undefined) as typeof client.logger.warn;
    const heard: unknown[] = [];
    let resyncs = 0;
    client.subscribe({
      key: "roomChat",
      data: ["c1"],
      handleEvent: () => {
        throw new Error("this one is broken");
      },
    });
    client.subscribe({
      key: "roomChat",
      data: ["c1"],
      handleEvent: (data) => heard.push(data),
      handleResync: () => {
        resyncs += 1;
      },
    });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    ws.receive({ type: "pub", roomId: "roomChat-c1", data: "one", seq: 1 });
    ws.receive({ type: "pub", roomId: "roomChat-c1", data: "three", seq: 3 });
    expect(heard).toEqual(["one", "three"]);
    expect(resyncs).toBe(1);
    client.destroy();
  });

  test("warns when realtime APIs are used and nothing ever connects", async () => {
    setFakeWebSocket();
    await captureWarnings(async (warnings) => {
      const client = new WsClient("ws://example/ws");
      client.emit("send", ["hello"]);
      client.subscribe({ key: "roomKey", data: ["r1"], handleEvent: () => undefined });

      expect(warnings).toEqual([]);
      await new Promise((resolve) => originalSetTimeout(resolve, 5));
      expect(warnings).toEqual([
        expect.stringContaining('before emit "send"'),
        expect.stringContaining('before subscribe "roomKey"'),
      ]);
    });
  });

  test("queues a subscribe issued before connect and replays it on open without warning", async () => {
    setFakeWebSocket();
    await captureWarnings(async (warnings) => {
      const client = new WsClient("ws://example/ws");
      const events: unknown[] = [];
      client.subscribe({ key: "roomKey", data: ["r1"], handleEvent: (data) => events.push(data) });
      client.connect();
      const ws = FakeWebSocket.instances[0];
      ws.open();

      expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toEqual({
        key: "roomKey",
        data: ["r1"],
        subscribe: true,
        token: expect.any(Number),
      });
      ws.receive({ type: "pub", roomId: "roomKey-r1", data: { title: "event" } });
      expect(events).toEqual([{ title: "event" }]);
      await new Promise((resolve) => originalSetTimeout(resolve, 5));
      expect(warnings).toEqual([]);
    });
  });

  test("a fresh connect replaces the open socket with a new handshake and subscribes its rooms again", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws").configure({ reconnect: { min: 60_000, jitter: 0 } });
    const events: unknown[] = [];
    const lifecycle: string[] = [];
    client.on("connect", () => lifecycle.push("connect"));
    client.on("disconnect", () => lifecycle.push("disconnect"));
    client.subscribe({ key: "roomKey", data: ["r1"], handleEvent: (data) => events.push(data) });
    client.connect();
    const first = FakeWebSocket.instances[0];
    first.open();
    client.connect();
    expect(FakeWebSocket.instances).toHaveLength(1);

    client.connect({ fresh: true });
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(first.readyState).toBe(FakeWebSocket.CLOSED);
    expect(client.connected).toBe(false);
    expect(client.state).toBe("connecting");
    const second = FakeWebSocket.instances[1];
    second.open();
    expect(client.connected).toBe(true);
    expect(second.sent.map((frame) => JSON.parse(frame))).toContainEqual(
      expect.objectContaining({ key: "roomKey", data: ["r1"], subscribe: true }),
    );
    first.receive({ type: "pub", roomId: "roomKey-r1", data: { title: "from the replaced socket" } });
    second.receive({ type: "pub", roomId: "roomKey-r1", data: { title: "event" } });
    expect(events).toEqual([{ title: "event" }]);
    expect(lifecycle).toEqual(["connect", "connect"]);
    expect(FakeWebSocket.instances).toHaveLength(2);

    const idle = new WsClient("ws://example/ws");
    idle.connect({ fresh: true });
    expect(FakeWebSocket.instances).toHaveLength(3);
  });

  test("queues an emit issued before connect and replays it on open without warning", async () => {
    setFakeWebSocket();
    await captureWarnings(async (warnings) => {
      const client = new WsClient("ws://example/ws");
      client.emit("send", ["hello"]);
      client.connect();
      const ws = FakeWebSocket.instances[0];
      ws.open();

      expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toEqual({ key: "send", data: ["hello"] });
      client.emit("send", ["again"]);
      expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toEqual({ key: "send", data: ["again"] });
      await new Promise((resolve) => originalSetTimeout(resolve, 5));
      expect(warnings).toEqual([]);
    });
  });

  test("keeps the newest outboxLimit messages while disconnected, says how many it dropped, and resubscribes", () => {
    setFakeWebSocket();
    const warnings: string[] = [];
    const warn = Logger.prototype.warn;
    Logger.prototype.warn = ((message: string) => {
      warnings.push(message);
    }) as typeof Logger.prototype.warn;
    try {
      const client = new WsClient("ws://example/ws").configure({ outboxLimit: 3 });
      client.subscribe({ key: "roomKey", data: ["r1"], handleEvent: () => undefined });
      client.connect();
      for (const idx of [1, 2, 3, 4, 5]) client.emit("send", [`m${idx}`]);
      const ws = FakeWebSocket.instances[0];
      ws.open();

      expect(ws.sent.map((frame) => JSON.parse(frame))).toEqual([
        { key: "roomKey", data: ["r1"], subscribe: true, token: expect.any(Number) },
        { key: "send", data: ["m3"] },
        { key: "send", data: ["m4"] },
        { key: "send", data: ["m5"] },
      ]);
      expect(warnings).toEqual(["WebSocket dropped 2 oldest queued message(s) while disconnected"]);

      ws.close(1006, "gone");
      client.connect();
      const next = FakeWebSocket.instances[1];
      client.emit("send", ["after"]);
      next.open();
      expect(next.sent.map((frame) => JSON.parse(frame))).toEqual([
        { key: "roomKey", data: ["r1"], subscribe: true, token: expect.any(Number) },
        { key: "send", data: ["after"] },
      ]);
      expect(warnings).toHaveLength(1);
      client.destroy();

      const sentAfter = (outboxLimit: number) => {
        const bounded = new WsClient("ws://example/ws").configure({ outboxLimit });
        bounded.connect();
        for (let idx = 0; idx < 120; idx += 1) bounded.emit("send", [idx]);
        const socket = FakeWebSocket.instances.at(-1);
        socket?.open();
        bounded.destroy();
        return socket?.sent.length;
      };
      expect(sentAfter(Number.NaN)).toBe(WsClient.defaultOutboxLimit);
      expect(sentAfter(0)).toBe(0);
      expect(warnings.at(-1)).toBe("WebSocket dropped 120 oldest queued message(s) while disconnected");
      const warned = warnings.length;
      expect(sentAfter(Number.POSITIVE_INFINITY)).toBe(120);
      expect(sentAfter(-1)).toBe(120);
      expect(warnings).toHaveLength(warned);
      expect(sentAfter(2.5)).toBe(2);
      expect(warnings.at(-1)).toBe("WebSocket dropped 118 oldest queued message(s) while disconnected");

      const keepsNone = new WsClient("ws://example/ws").configure({ outboxLimit: 0 });
      const warnedBefore = warnings.length;
      for (const round of [1, 2, 3]) {
        keepsNone.connect();
        keepsNone.emit("send", [round]);
        const socket = FakeWebSocket.instances.at(-1);
        socket?.open();
        expect(socket?.sent).toEqual([]);
        socket?.close(1006, "gone");
      }
      expect(warnings).toHaveLength(warnedBefore + 1);
      keepsNone.configure({ outboxLimit: 1 });
      keepsNone.connect();
      for (const idx of [1, 2, 3]) keepsNone.emit("send", [`late${idx}`]);
      const reconfigured = FakeWebSocket.instances.at(-1);
      reconfigured?.open();
      expect(reconfigured?.sent.map((frame) => JSON.parse(frame))).toEqual([{ key: "send", data: ["late3"] }]);
      expect(warnings.slice(warnedBefore + 1)).toEqual([
        "WebSocket dropped 2 oldest queued message(s) while disconnected",
      ]);
      keepsNone.destroy();
    } finally {
      Logger.prototype.warn = warn;
    }
  });

  test("connectOnUse opens nothing until the first emit, then opens and sends it without warning", async () => {
    setFakeWebSocket();
    await captureWarnings(async (warnings) => {
      const client = new WsClient("ws://example/ws");
      client.connectOnUse();
      expect(FakeWebSocket.instances).toHaveLength(0);

      client.emit("send", ["hello"]);
      client.emit("send", ["again"]);
      expect(FakeWebSocket.instances).toHaveLength(1);
      const ws = FakeWebSocket.instances[0];
      ws.open();
      expect(ws.sent.map((frame) => JSON.parse(frame))).toEqual([
        { key: "send", data: ["hello"] },
        { key: "send", data: ["again"] },
      ]);
      await new Promise((resolve) => originalSetTimeout(resolve, 5));
      expect(warnings).toEqual([]);
      client.destroy();
    });
  });

  test("connectOnUse opens at the first subscribe, and at once for a subscribe already waiting", () => {
    setFakeWebSocket();
    const onUse = new WsClient("ws://example/ws");
    onUse.connectOnUse();
    onUse.subscribe({ key: "roomKey", data: ["r1"], handleEvent: () => undefined });
    expect(FakeWebSocket.instances).toHaveLength(1);
    FakeWebSocket.instances[0].open();
    expect(JSON.parse(FakeWebSocket.instances[0].sent.at(-1) ?? "{}")).toEqual({
      key: "roomKey",
      data: ["r1"],
      subscribe: true,
      token: expect.any(Number),
    });
    onUse.destroy();

    const waiting = new WsClient("ws://example/ws");
    waiting.subscribe({ key: "roomKey", data: ["r2"], handleEvent: () => undefined });
    expect(FakeWebSocket.instances).toHaveLength(1);
    waiting.connectOnUse();
    expect(FakeWebSocket.instances).toHaveLength(2);
    waiting.destroy();
  });

  test("tells connect and disconnect listeners when the socket opens and drops, and nothing on destroy", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws").configure({ reconnect: { min: 5, jitter: 0 } });
    const events: unknown[] = [];
    client.on("connect", () => events.push("connect"));
    client.on("disconnect", (data) => events.push(data));
    client.connect();
    FakeWebSocket.instances[0].open();
    FakeWebSocket.instances[0].close();
    expect(events).toEqual(["connect", { code: 1000, reason: "closed" }]);
    expect(client.state).toBe("closed");

    client.connect();
    FakeWebSocket.instances[1].open();
    client.destroy();
    expect(events).toEqual(["connect", { code: 1000, reason: "closed" }, "connect"]);
  });

  test("a destroyed client no longer opens on use", async () => {
    setFakeWebSocket();
    await captureWarnings(async (warnings) => {
      const client = new WsClient("ws://example/ws");
      client.connectOnUse();
      client.destroy();
      client.emit("send", ["hello"]);
      expect(FakeWebSocket.instances).toHaveLength(0);
      await new Promise((resolve) => originalSetTimeout(resolve, 5));
      expect(warnings).toEqual([]);
    });
  });

  test("tells a room to resync when the server says it may have missed events, by the id the server names", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws");
    let resyncs = 0;
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    client.subscribe({
      key: "taskLiveInOrg",
      data: ["o1"],
      handleEvent: () => undefined,
      handleResync: () => {
        resyncs += 1;
      },
    });
    ws.receive({ type: "sub", roomId: "taskLiveInOrg-o1::u1", requestRoomId: "taskLiveInOrg-o1", subscribe: true });
    ws.receive({ type: "resync", roomId: "taskLiveInOrg-o1::u1" });
    expect(resyncs).toBe(1);
    ws.receive({ type: "resync", roomId: "someoneElse-o1::u2" });
    expect(resyncs).toBe(1);
    client.destroy();
  });

  test("counts a numbered resync among the room's frames, so the next frame finds no hole and a repeat runs nothing", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws");
    let resyncs = 0;
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    client.subscribe({
      key: "roomChat",
      data: ["c1"],
      handleEvent: () => undefined,
      handleResync: () => {
        resyncs += 1;
      },
    });
    ws.receive({ type: "pub", roomId: "roomChat-c1", data: { n: 1 }, seq: 1 });
    ws.receive({ type: "resync", roomId: "roomChat-c1", seq: 2 });
    ws.receive({ type: "pub", roomId: "roomChat-c1", data: { n: 2 }, seq: 3 });
    expect(resyncs).toBe(1);
    ws.receive({ type: "resync", roomId: "roomChat-c1", seq: 2 });
    expect(resyncs).toBe(1);
    client.destroy();
  });

  test("re-keys a live room to the id the server names and matches its frames", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws");
    const events: unknown[] = [];
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    client.subscribe({ key: "taskLiveInOrg", data: ["o1"], handleEvent: (data) => events.push(data) });
    ws.receive({
      type: "sub",
      roomId: "taskLiveInOrg-o1::u1",
      requestRoomId: "taskLiveInOrg-o1",
      subscribe: true,
    });

    // The server's room carries internal args the client never learns; without the ack's pairing this frame drops.
    ws.receive({ type: "pub", roomId: "taskLiveInOrg-o1::u1", data: { op: "enter", id: "t1" } });
    expect(events).toEqual([{ op: "enter", id: "t1" }]);
    ws.receive({ type: "pub", roomId: "someoneElse-o1::u2", data: { op: "enter", id: "t2" } });
    expect(events).toHaveLength(1);
  });

  test("tells a resubscribed room it is behind once a server that numbers nothing acks, and not on the first connect", async () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws").configure({ reconnect: { min: 5, jitter: 0 } });
    let resyncs = 0;
    client.subscribe({
      key: "taskLiveInOrg",
      data: ["o1"],
      handleEvent: () => undefined,
      handleResync: () => {
        resyncs += 1;
      },
    });
    client.connect();
    FakeWebSocket.instances[0].open();
    expect(resyncs).toBe(0);

    FakeWebSocket.instances[0].close();
    await new Promise((resolve) => originalSetTimeout(resolve, 30));
    FakeWebSocket.instances[1].open();
    expect(resyncs).toBe(0);
    FakeWebSocket.instances[1].receive({
      type: "sub",
      roomId: "taskLiveInOrg-o1",
      requestRoomId: "taskLiveInOrg-o1",
      subscribe: true,
    });
    expect(resyncs).toBe(1);
    client.destroy();
  });

  const watchLiveRoom = (client: WsClient, cursors: () => string[] | undefined) => {
    const seen = { resyncs: 0, verdicts: [] as (boolean | undefined)[] };
    client.subscribe({
      key: "taskLiveInOrg",
      data: ["o1"],
      handleEvent: () => undefined,
      handleResync: () => {
        seen.resyncs += 1;
      },
      reads: { cursors, subscribed: (current) => seen.verdicts.push(current) },
    });
    return seen;
  };
  const lastFrame = (ws: FakeWebSocket) =>
    JSON.parse(ws.sent.at(-1) ?? "{}") as { token: number; reads?: string[]; since?: object };
  const ackLiveRoom = (ws: FakeWebSocket, ack: object = {}) =>
    ws.receive({
      type: "sub",
      roomId: "taskLiveInOrg-o1::digest",
      requestRoomId: "taskLiveInOrg-o1",
      subscribe: true,
      ...ack,
    });

  test("a first subscribe hands over the cursors of the rows shown, and only a server that calls them behind has them refetched", () => {
    for (const [current, resyncs] of [
      [true, 0],
      [false, 1],
      [undefined, 0],
    ] as const) {
      setFakeWebSocket();
      const client = new WsClient("ws://example/ws");
      const seen = watchLiveRoom(client, () => ["list-1", "insight-1"]);
      client.connect();
      const ws = FakeWebSocket.instances[0];
      ws.open();
      expect(lastFrame(ws).reads).toEqual(["list-1", "insight-1"]);
      ackLiveRoom(ws, current === undefined ? {} : { current });
      expect(seen).toEqual({ resyncs, verdicts: [current] });
      client.destroy();
    }
  });

  test("rows without a cursor send none, as a client that knows none does", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws");
    watchLiveRoom(client, () => undefined);
    client.connect();
    FakeWebSocket.instances[0].open();
    expect(JSON.parse(FakeWebSocket.instances[0].sent[0] ?? "{}")).toEqual({
      key: "taskLiveInOrg",
      data: ["o1"],
      subscribe: true,
      token: expect.any(Number),
    });
    client.destroy();
  });

  test("an ack of an earlier subscribe of the room is not taken for the last one's", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws");
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const first = watchLiveRoom(client, () => ["list-1"]);
    const { token } = lastFrame(ws);
    const second = watchLiveRoom(client, () => ["list-2"]);
    expect(lastFrame(ws).reads).toEqual(["list-1", "list-2"]);
    ackLiveRoom(ws, { token, current: true });
    expect([first, second].map(({ verdicts }) => verdicts)).toEqual([[], []]);
    ackLiveRoom(ws, { token: lastFrame(ws).token, current: false });
    expect([first, second]).toEqual([
      { resyncs: 1, verdicts: [false] },
      { resyncs: 1, verdicts: [false] },
    ]);
    client.destroy();
  });

  test("a return after a drop spares the refetch only when every subscriber's rows were asked about", async () => {
    for (const [plainToo, resyncs] of [
      [false, 0],
      [true, 1],
    ] as const) {
      setFakeWebSocket();
      const client = new WsClient("ws://example/ws").configure({ reconnect: { min: 1, jitter: 0 } });
      const seen = watchLiveRoom(client, () => ["list-1"]);
      if (plainToo)
        client.subscribe({
          key: "taskLiveInOrg",
          data: ["o1"],
          handleEvent: () => undefined,
          handleResync: () => undefined,
        });
      client.connect();
      FakeWebSocket.instances[0].open();
      FakeWebSocket.instances[0].close();
      await new Promise((resolve) => originalSetTimeout(resolve, 20));
      const second = FakeWebSocket.instances[1];
      second.open();
      expect(lastFrame(second).reads).toEqual(["list-1"]);
      ackLiveRoom(second, { current: true });
      expect(seen.resyncs).toBe(resyncs);
      client.destroy();
    }
  });

  test("gives up after maxAttempts in a row and says so, and every state change is reported", async () => {
    setFakeWebSocket();
    const states: string[] = [];
    const client = new WsClient("ws://example/ws").configure({
      reconnect: { min: 1, jitter: 0, maxAttempts: 2 },
      onStateChange: (state) => states.push(state),
    });
    client.connect();
    FakeWebSocket.instances[0].open();
    FakeWebSocket.instances[0].close();
    for (const idx of [1, 2]) {
      await new Promise((resolve) => originalSetTimeout(resolve, 20));
      FakeWebSocket.instances[idx].close();
    }
    await new Promise((resolve) => originalSetTimeout(resolve, 20));
    expect(FakeWebSocket.instances).toHaveLength(3);
    expect(client.state).toBe("gaveUp");
    expect(states).toEqual(["connecting", "open", "closed", "connecting", "closed", "connecting", "closed", "gaveUp"]);
  });

  test("asks a resubscribe for what it missed, and calls a room behind only when the server could not replay it", async () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws").configure({ reconnect: { min: 1, jitter: 0 } });
    const events: unknown[] = [];
    let resyncs = 0;
    client.subscribe({
      key: "commandOfPc",
      data: ["pc-7"],
      handleEvent: (data) => events.push(data),
      handleResync: () => {
        resyncs += 1;
      },
    });
    client.connect();
    const first = FakeWebSocket.instances[0];
    first.open();
    const roomId = "commandOfPc-pc-7";
    first.receive({ type: "sub", roomId, requestRoomId: roomId, subscribe: true, cursor: { epoch: "e1", seq: 4 } });
    first.receive({ type: "pub", roomId, data: { n: 5 }, seq: 5 });
    first.close();

    await new Promise((resolve) => originalSetTimeout(resolve, 20));
    const second = FakeWebSocket.instances[1];
    second.open();
    expect(JSON.parse(second.sent.at(-1) ?? "{}")).toEqual({
      key: "commandOfPc",
      data: ["pc-7"],
      subscribe: true,
      token: expect.any(Number),
      since: { epoch: "e1", seq: 5 },
    });
    second.receive({ type: "pub", roomId, data: { n: 6 }, seq: 6 });
    second.receive({ type: "pub", roomId, data: { n: 7 }, seq: 7 });
    second.receive({
      type: "sub",
      roomId,
      requestRoomId: roomId,
      subscribe: true,
      cursor: { epoch: "e1", seq: 7 },
      replayed: true,
    });
    expect(events).toEqual([{ n: 5 }, { n: 6 }, { n: 7 }]);
    expect(resyncs).toBe(0);

    second.close();
    await new Promise((resolve) => originalSetTimeout(resolve, 20));
    const third = FakeWebSocket.instances[2];
    third.open();
    third.receive({
      type: "sub",
      roomId,
      requestRoomId: roomId,
      subscribe: true,
      cursor: { epoch: "e2", seq: 0 },
      replayed: false,
    });
    expect(resyncs).toBe(1);
    client.destroy();
  });

  test("drops a frame it already took and calls the room behind at a hole in the numbering", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws");
    const events: unknown[] = [];
    let resyncs = 0;
    client.subscribe({
      key: "commandOfPc",
      data: ["pc-7"],
      handleEvent: (data) => events.push(data),
      handleResync: () => {
        resyncs += 1;
      },
    });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const roomId = "commandOfPc-pc-7";
    ws.receive({ type: "sub", roomId, requestRoomId: roomId, subscribe: true, cursor: { epoch: "e1", seq: 0 } });
    ws.receive({ type: "pub", roomId, data: { n: 1 }, seq: 1 });
    ws.receive({ type: "pub", roomId, data: { n: 1 }, seq: 1 });
    expect(resyncs).toBe(0);
    ws.receive({ type: "pub", roomId, data: { n: 3 }, seq: 3 });
    expect(events).toEqual([{ n: 1 }, { n: 3 }]);
    expect(resyncs).toBe(1);
    client.destroy();
  });

  test("a room left and joined again at once shows what follows, though a late frame of the room it left comes first", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws");
    const events: unknown[] = [];
    let resyncs = 0;
    const room = {
      key: "commandOfPc",
      data: ["pc-7"],
      handleEvent: (data: unknown) => events.push(data),
      handleResync: () => {
        resyncs += 1;
      },
    };
    client.subscribe(room);
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const roomId = "commandOfPc-pc%2D7";
    const ackOf = (epoch: string) => ({
      type: "sub",
      roomId,
      requestRoomId: "commandOfPc-pc-7",
      subscribe: true,
      cursor: { epoch, seq: 0 },
    });
    ws.receive(ackOf("e1"));
    ws.receive({ type: "pub", roomId, data: "first", seq: 1 });
    client.unsubscribe(room);
    client.subscribe(room);
    ws.receive({ type: "pub", roomId, data: "late", seq: 2 });
    ws.receive({ type: "sub", roomId, requestRoomId: "commandOfPc-pc-7", subscribe: false });
    ws.receive(ackOf("e2"));
    ws.receive({ type: "pub", roomId, data: "second", seq: 1 });
    ws.receive({ type: "pub", roomId, data: "third", seq: 2 });
    expect(events).toEqual(["first", "late", "second", "third"]);
    expect(resyncs).toBe(0);
    client.destroy();
  });

  test("names a room the server took back and an error frame's key to their hooks", () => {
    setFakeWebSocket();
    const revoked: string[] = [];
    const errors: [string, string | undefined][] = [];
    const client = new WsClient("ws://example/ws").configure({
      onRevoked: (roomId) => revoked.push(roomId),
      onError: (error, key) => errors.push([(error as Error).message, key]),
    });
    client.logger.warn = (() => undefined) as typeof client.logger.warn;
    client.subscribe({ key: "commandOfPc", data: ["pc-7"], handleEvent: () => undefined });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    ws.receive({ type: "auth", revokedRooms: ["commandOfPc-pc-7"] });
    ws.receive({ error: "Access denied by guard: Device", statusCode: 403, key: "pcConfigOfSelf" });
    expect(revoked).toEqual(["commandOfPc-pc-7"]);
    expect(errors).toEqual([[expect.stringContaining("Access denied"), "pcConfigOfSelf"]]);
    client.destroy();
  });

  test("drops a room the server refused with 429 and tells its subscriber once, so a reconnect does not send it again", async () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws").configure({ reconnect: { min: 1, jitter: 0 } });
    client.logger.warn = (() => undefined) as typeof client.logger.warn;
    const refusals: unknown[] = [];
    const refusedRoom = {
      key: "commandOfPc",
      data: ["pc-7"],
      handleEvent: () => undefined,
      handleRefused: (error: unknown) => refusals.push(error),
    };
    client.subscribe(refusedRoom);
    client.subscribe({ key: "commandOfPc", data: ["pc-8"], handleEvent: () => undefined });
    client.subscribe({ key: "commandOfPc", data: ["pc-9"], handleEvent: () => undefined });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    ws.receive({
      error: "base.error.liveRoomLimit",
      code: "liveRoomLimit",
      statusCode: 429,
      data: { limit: 2, per: "socket" },
      key: "commandOfPc",
      requestRoomId: "commandOfPc-pc-7",
      token: subscribeTokenOf(ws, ["pc-7"]),
    });
    ws.receive({
      error: "Access denied",
      statusCode: 403,
      key: "commandOfPc",
      requestRoomId: "commandOfPc-pc-9",
      token: subscribeTokenOf(ws, ["pc-9"]),
    });
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({ code: "liveRoomLimit", statusCode: 429, data: { limit: 2, per: "socket" } });

    setSystemTime(new Date(Date.now() + WsClient.stableMs));
    ws.close();
    await waitUntil(() => FakeWebSocket.instances.length > 1);
    const reconnected = FakeWebSocket.instances[1];
    reconnected.open();
    const resubscribed = reconnected.sent.map(
      (frame) => JSON.parse(frame) as { data?: unknown[]; subscribe?: boolean },
    );
    expect(resubscribed.filter((frame) => frame.subscribe).map((frame) => frame.data)).toEqual([["pc-8"], ["pc-9"]]);

    client.subscribe(refusedRoom);
    expect(JSON.parse(reconnected.sent.at(-1) ?? "{}")).toMatchObject({ data: ["pc-7"], subscribe: true });
    client.unsubscribe(refusedRoom);
    client.destroy();
    setSystemTime();
  });

  test("sends a subscribe refused for a budget again after the wait the server named, and drops it past five tries", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws");
    client.logger.warn = (() => undefined) as typeof client.logger.warn;
    const refusals: unknown[] = [];
    client.subscribe({
      key: "commandOfPc",
      data: ["pc-7"],
      handleEvent: () => undefined,
      handleRefused: (error: unknown) => refusals.push(error),
    });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const timers: { run: () => void; ms: number }[] = [];
    const timeout = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => {
      timers.push({ run, ms });
      return { unref: () => undefined };
    }) as never);
    const random = spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const refuse = () =>
        ws.receive({
          error: "base.error.tooManyRequests",
          statusCode: 429,
          data: { seconds: 3 },
          key: "commandOfPc",
          requestRoomId: "commandOfPc-pc-7",
          token: subscribeTokenOf(ws, ["pc-7"]),
        });
      const subscribes = () => ws.sent.filter((frame) => (JSON.parse(frame) as { subscribe?: boolean }).subscribe);
      for (let attempt = 1; attempt <= 5; attempt++) {
        refuse();
        expect(timers.at(-1)?.ms).toBe(3_000 + 500 * attempt);
        expect(refusals).toEqual([]);
        timers.at(-1)?.run();
        expect(subscribes()).toHaveLength(1 + attempt);
      }
      refuse();
      expect(timers).toHaveLength(5);
      expect(refusals).toHaveLength(1);
      expect(refusals[0]).toMatchObject({ statusCode: 429 });
    } finally {
      timeout.mockRestore();
      random.mockRestore();
      client.destroy();
    }
  });

  test("keeps asking for a room that was live when the server it moved to is full of the caller's others", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws").configure({ reconnect: { min: 1, jitter: 0 } });
    client.logger.warn = (() => undefined) as typeof client.logger.warn;
    const refusals: unknown[] = [];
    let resyncs = 0;
    client.subscribe({
      key: "commandOfPc",
      data: ["pc-7"],
      handleEvent: () => undefined,
      handleResync: () => {
        resyncs += 1;
      },
      handleRefused: (error: unknown) => refusals.push(error),
    });
    client.connect();
    const accept = { type: "sub", roomId: "commandOfPc-pc-7", requestRoomId: "commandOfPc-pc-7", subscribe: true };
    FakeWebSocket.instances[0].open();
    expect(JSON.parse(FakeWebSocket.instances[0].sent.at(-1) ?? "{}")).not.toHaveProperty("rejoin");
    FakeWebSocket.instances[0].receive(accept);
    const timers: { run: () => void; ms: number }[] = [];
    const timeout = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => {
      timers.push({ run, ms });
      return { unref: () => undefined };
    }) as never);
    const random = spyOn(Math, "random").mockReturnValue(0);
    try {
      FakeWebSocket.instances[0].close();
      timers.at(-1)?.run();
      const ws = FakeWebSocket.instances[1];
      ws.open();
      const refuse = (per: "caller" | "socket") =>
        ws.receive({
          error: "base.error.liveRoomLimit",
          code: "liveRoomLimit",
          statusCode: 429,
          data: { limit: 2_000, per },
          key: "commandOfPc",
          requestRoomId: "commandOfPc-pc-7",
          token: subscribeTokenOf(ws, ["pc-7"]),
        });
      const waits: (number | undefined)[] = [];
      for (let attempt = 0; attempt < 7; attempt++) {
        refuse("caller");
        waits.push(timers.at(-1)?.ms);
        timers.at(-1)?.run();
        expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toMatchObject({ data: ["pc-7"], subscribe: true, rejoin: true });
      }
      expect(waits).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
      expect([refusals.length, resyncs]).toEqual([0, 0]);
      ws.receive(accept);
      expect(resyncs).toBe(1);
      refuse("socket");
      expect(refusals).toHaveLength(1);
    } finally {
      timeout.mockRestore();
      random.mockRestore();
      client.destroy();
    }
  });

  test("resyncs a room accepted only on a retry after a budget refusal, so a row written meanwhile reaches the list", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws");
    client.logger.warn = (() => undefined) as typeof client.logger.warn;
    const stored = ["row-1"];
    let list: string[] = [];
    const load = () => {
      list = [...stored];
    };
    client.subscribe({ key: "commandOfPc", data: ["pc-7"], handleEvent: () => undefined, handleResync: load });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    load();
    const timers: { run: () => void }[] = [];
    const timeout = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) => {
      timers.push({ run });
      return { unref: () => undefined };
    }) as never);
    try {
      ws.receive({
        error: "base.error.tooManyRequests",
        statusCode: 429,
        data: { seconds: 1 },
        key: "commandOfPc",
        requestRoomId: "commandOfPc-pc-7",
        token: subscribeTokenOf(ws, ["pc-7"]),
      });
      stored.push("row-2");
      timers.at(-1)?.run();
      ws.receive({ type: "sub", roomId: "commandOfPc-pc-7", requestRoomId: "commandOfPc-pc-7", subscribe: true });
      expect(list).toEqual(["row-1", "row-2"]);
    } finally {
      timeout.mockRestore();
      client.destroy();
    }
  });

  test("ignores a refusal answering an earlier subscribe of a room since subscribed again", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws");
    client.logger.warn = (() => undefined) as typeof client.logger.warn;
    const refusals: unknown[] = [];
    const room = {
      key: "commandOfPc",
      data: ["pc-7"],
      handleEvent: () => undefined,
      handleRefused: (error: unknown) => refusals.push(error),
    };
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const refuse = (token: number | undefined) =>
      ws.receive({
        error: "base.error.liveRoomLimit",
        code: "liveRoomLimit",
        statusCode: 429,
        data: { limit: 256, per: "socket" },
        key: "commandOfPc",
        requestRoomId: "commandOfPc-pc-7",
        token,
      });
    client.subscribe(room);
    const earlier = subscribeTokenOf(ws, ["pc-7"]);
    client.unsubscribe(room);
    client.subscribe(room);
    expect(subscribeTokenOf(ws, ["pc-7"])).not.toBe(earlier);

    refuse(earlier);
    expect(refusals).toEqual([]);
    client.unsubscribe(room);
    expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toEqual({ key: "commandOfPc", data: ["pc-7"], subscribe: false });

    client.subscribe(room);
    refuse(subscribeTokenOf(ws, ["pc-7"]));
    expect(refusals).toHaveLength(1);
    client.destroy();
  });

  describe("a refused room on an open socket", () => {
    const heard = { resyncs: [] as string[], refused: [] as string[], errors: 0 };
    const holdClock = () => {
      let now = performance.now();
      const timers: { at: number; run: () => void }[] = [];
      const spies = [
        spyOn(performance, "now").mockImplementation(() => now),
        spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms = 0) => {
          timers.push({ at: now + ms, run });
          return { unref: () => undefined };
        }) as never),
      ];
      const pass = (ms: number) => {
        const end = now + ms;
        for (;;) {
          const [next] = timers.sort((a, b) => a.at - b.at);
          if (!next || next.at > end) break;
          timers.shift();
          now = Math.max(now, next.at);
          next.run();
        }
        now = end;
      };
      const sleep = (ms: number) => {
        now += ms;
        pass(0);
      };
      const waiting = () => timers.length;
      return { pass, sleep, waiting, [Symbol.dispose]: () => spies.map((spy) => spy.mockRestore()) };
    };
    const join = (client: WsClient, room: string) =>
      client.subscribe({
        key: "commandOfPc",
        data: [room],
        handleEvent: () => undefined,
        handleResync: () => heard.resyncs.push(room),
        handleRefused: () => heard.refused.push(room),
      });
    const openWith = (...rooms: string[]) => {
      Object.assign(heard, { resyncs: [], refused: [], errors: 0 });
      setFakeWebSocket();
      const client = new WsClient("ws://example/ws").configure({
        onError: () => {
          heard.errors += 1;
        },
      });
      client.logger.warn = (() => undefined) as typeof client.logger.warn;
      client.setJwt("ended");
      for (const room of rooms) join(client, room);
      client.connect();
      const ws = FakeWebSocket.instances[0];
      ws.open();
      return { client, ws };
    };
    const reopen = (client: WsClient) => {
      client.connect({ fresh: true });
      const ws = FakeWebSocket.instances.at(-1) as FakeWebSocket;
      ws.open();
      return ws;
    };
    const accept = (ws: FakeWebSocket, room: string, token = subscribeTokenOf(ws, [room])) => {
      const roomId = `commandOfPc-${room}`;
      ws.receive({ type: "sub", roomId, requestRoomId: roomId, subscribe: true, token });
    };
    const refuse = (ws: FakeWebSocket, room: string, option: object = {}) =>
      ws.receive({
        error: "Access denied by guard: Device",
        statusCode: 403,
        key: "commandOfPc",
        requestRoomId: `commandOfPc-${room}`,
        token: subscribeTokenOf(ws, [room]),
        ...option,
      });
    const sentBy = (ws: FakeWebSocket, act: () => void) => {
      const before = ws.sent.length;
      act();
      return ws.sent.slice(before).map((frame) => {
        const { key, data } = JSON.parse(frame) as { key: string; data: unknown[] };
        return `${key} ${data[0]}`;
      });
    };

    test("asks again, behind it, for every room not accepted, and has a room that was live read what it missed", () => {
      const { client, ws: first } = openWith("live", "refused", "unanswered");
      for (const room of ["live", "refused", "unanswered"]) accept(first, room);
      const ws = reopen(client);
      accept(ws, "live");
      refuse(ws, "refused");
      expect(heard).toEqual({ resyncs: ["live"], refused: [], errors: 1 });

      expect(sentBy(ws, () => client.setJwt("renewed"))).toEqual([
        "__auth renewed",
        "commandOfPc refused",
        "commandOfPc unanswered",
      ]);
      for (const room of ["refused", "unanswered"]) accept(ws, room);
      expect(heard.resyncs).toEqual(["live", "refused", "unanswered"]);
      expect(sentBy(ws, () => client.setJwt("renewed once more"))).toEqual(["__auth renewed once more"]);
      client.destroy();
    });

    test("a room refused from the start reads what was published before it was accepted", () => {
      const { client, ws } = openWith("refused", "unanswered");
      refuse(ws, "refused");
      client.setJwt("renewed");
      for (const room of ["refused", "unanswered"]) accept(ws, room);
      expect(heard.resyncs).toEqual(["refused"]);
      client.destroy();
    });

    test("asks for nothing when the token is taken away or is the one it has", () => {
      const { client, ws } = openWith("refused");
      refuse(ws, "refused");
      expect(sentBy(ws, () => client.setJwt("ended"))).toEqual([]);
      expect(sentBy(ws, () => client.setJwt(null))).toEqual(["__auth null"]);
      expect(sentBy(ws, () => client.setJwt(""))).toEqual(["__auth "]);
      expect(sentBy(ws, () => client.setJwt("renewed"))).toEqual(["__auth renewed", "commandOfPc refused"]);
      client.destroy();
    });

    test("asks once for each token, though it is refused as well and the answers to the frames before come late", () => {
      using clock = holdClock();
      const { client, ws } = openWith("refused");
      const first = subscribeTokenOf(ws, ["refused"]);
      client.setJwt("ended too");
      const second = subscribeTokenOf(ws, ["refused"]);
      expect(sentBy(ws, () => refuse(ws, "refused", { token: first }))).toEqual([]);
      expect(sentBy(ws, () => refuse(ws, "refused", { token: second }))).toEqual([]);
      clock.pass(1_000);
      expect(sentBy(ws, () => client.setJwt("renewed"))).toEqual(["__auth renewed", "commandOfPc refused"]);
      accept(ws, "refused");
      refuse(ws, "refused", { token: second });
      expect(heard).toEqual({ resyncs: ["refused"], refused: [], errors: 3 });
      expect(sentBy(ws, () => client.setJwt("renewed once more"))).toEqual(["__auth renewed once more"]);
      client.destroy();
    });

    test("an app that renews its token on every refusal goes round after a pause that grows, up to a minute", () => {
      using clock = holdClock();
      const rooms = Array.from({ length: 50 }, (_, idx) => `pc-${idx}`);
      const { client, ws } = openWith(...rooms);
      let renewals = 0;
      client.configure({ onError: () => client.setJwt(`renewed ${++renewals}`) });
      const refuseAll = (socket = ws) => {
        for (const room of rooms) refuse(socket, room);
      };
      const asks = (act: () => void) => sentBy(ws, act).filter((frame) => frame.startsWith("commandOfPc")).length;

      expect(asks(refuseAll)).toBe(50);
      for (const seconds of [1, 2, 4, 8, 16, 32, 60, 60]) {
        expect(asks(refuseAll)).toBe(0);
        expect(asks(() => clock.pass(seconds * 1_000 - 1))).toBe(0);
        expect(asks(() => clock.pass(1))).toBe(50);
      }
      for (const room of rooms) accept(ws, room);
      expect(asks(() => clock.pass(60_000))).toBe(0);

      const next = reopen(client);
      refuseAll(next);
      expect(next.sent.filter((frame) => frame.includes("commandOfPc"))).toHaveLength(100);
      client.destroy();
    });

    test.each([
      ["a record", (id: string, name: string) => ({ self: { id, name } })],
      ["a claim", (sub: string, name: string) => ({ sub, name })],
    ])(
      "the pause begins anew for another person, named by %s, and on a new socket, not for a sign-out between",
      (_, naming) => {
        using clock = holdClock();
        let issued = 0;
        const tokenOf = (id: string) => {
          issued += 1;
          const claims = { ...naming(id, `name ${issued}`), roles: ["user"], iat: issued, nonce: issued };
          return `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
        };
        const { client, ws: first } = openWith("room");
        const asksFor = (ws: FakeWebSocket, id: string) => {
          refuse(ws, "room");
          return sentBy(ws, () => client.setJwt(tokenOf(id))).filter((frame) => frame.startsWith("commandOfPc")).length;
        };
        const wearOut = (ws: FakeWebSocket) => {
          expect(asksFor(ws, "ann")).toBe(1);
          for (const seconds of [1, 2, 4]) {
            expect(asksFor(ws, "ann")).toBe(0);
            clock.pass(seconds * 1_000);
          }
        };
        wearOut(first);
        client.setJwt(null);
        expect(asksFor(first, "ann")).toBe(0);
        expect(asksFor(first, "bob")).toBe(1);
        expect(asksFor(first, "bob")).toBe(0);

        const ws = reopen(client);
        wearOut(ws);
        expect(asksFor(reopen(client), "ann")).toBe(1);
        client.destroy();
      },
    );

    test("a token that names another person at every renewal begins the pause anew three times on a socket", () => {
      using clock = holdClock();
      const { client, ws } = openWith("room");
      let issued = 0;
      const renew = () => {
        issued += 1;
        const claims = { self: { id: "ann" }, session: { id: `session ${issued}` } };
        client.setJwt(`h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`);
      };
      client.configure({ onError: renew });
      const asks = (socket: FakeWebSocket, act: () => void) =>
        sentBy(socket, act).filter((frame) => frame.startsWith("commandOfPc")).length;

      for (const isReopened of [false, true]) {
        const socket = isReopened ? reopen(client) : ws;
        const asked = Array.from({ length: 6 }, () => asks(socket, () => refuse(socket, "room")));
        expect(asked).toEqual([1, 1, 1, 1, 0, 0]);
        for (const seconds of [1, 2, 4, 8]) {
          expect(asks(socket, () => clock.pass(seconds * 1_000 - 1))).toBe(0);
          expect(asks(socket, () => clock.pass(1))).toBe(1);
          expect(asks(socket, () => refuse(socket, "room"))).toBe(0);
        }
      }
      client.destroy();
    });

    test("a room accepted while it waits is not asked for again", () => {
      using clock = holdClock();
      const { client, ws } = openWith("held");
      for (const jwt of ["first", "second"]) client.setJwt(jwt);
      accept(ws, "held");
      expect(sentBy(ws, () => clock.pass(60_000))).toEqual([]);
      client.destroy();
    });

    test("a room waiting to be asked for again is let be once it is left, asked for elsewhere, or has no token to be asked with", () => {
      using clock = holdClock();
      const { client, ws } = openWith("waiting");
      for (const jwt of ["first", "second"]) {
        refuse(ws, "waiting");
        client.setJwt(jwt);
      }
      expect(sentBy(ws, () => client.setJwt(null))).toEqual(["__auth null"]);
      expect(sentBy(ws, () => clock.pass(1_000))).toEqual([]);
      expect(sentBy(ws, () => client.setJwt("third"))).toEqual(["__auth third", "commandOfPc waiting"]);

      refuse(ws, "waiting");
      client.setJwt("fourth");
      const next = reopen(client);
      expect(sentBy(next, () => clock.pass(60_000))).toEqual([]);
      expect(clock.waiting()).toBe(0);

      refuse(next, "waiting");
      expect(sentBy(next, () => client.setJwt("fifth"))).toEqual(["__auth fifth", "commandOfPc waiting"]);
      client.destroy();
    });

    test("the late answer to a token taken away leaves a room asked for since to the answer of its own", () => {
      const { client, ws } = openWith("held", "left alone");
      const revoked: string[] = [];
      client.configure({ onRevoked: (room) => revoked.push(room) });
      const authOf = (act: () => void) => {
        act();
        const { token } = JSON.parse(ws.sent.findLast((frame) => frame.includes("__auth")) as string) as {
          token: number;
        };
        return { type: "auth", token };
      };
      accept(ws, "left alone");
      const takenAway = authOf(() => client.setJwt(null));
      const renewed = authOf(() => client.setJwt("renewed"));
      accept(ws, "held");
      ws.receive({ ...renewed, revokedRooms: [] });
      ws.receive({ ...takenAway, revokedRooms: ["commandOfPc-held", "commandOfPc-left alone"] });
      expect(revoked).toEqual(["commandOfPc-left alone"]);

      expect(sentBy(reopen(client), () => undefined)).toEqual([]);
      const next = FakeWebSocket.instances.at(-1) as FakeWebSocket;
      expect(next.sent.filter((frame) => frame.includes("commandOfPc"))).toHaveLength(1);
      accept(next, "held");
      next.receive({ type: "auth", revokedRooms: ["commandOfPc-held"] });
      expect(revoked).toEqual(["commandOfPc-left alone", "commandOfPc-held"]);
      client.destroy();
    });

    test("a token taken away and given again twice at once has a waiting room asked for, whatever the answers say", () => {
      using clock = holdClock();
      const { client, ws } = openWith("held");
      const revoked: string[] = [];
      client.configure({ onRevoked: (room) => revoked.push(room) });
      for (const jwt of ["first", "second"]) {
        client.setJwt(null);
        client.setJwt(jwt);
      }
      const auths = ws.sent
        .map((frame) => JSON.parse(frame) as { key: string; token: number })
        .filter(({ key }) => key === "__auth");
      for (const { token } of auths) ws.receive({ type: "auth", token, revokedRooms: ["commandOfPc-held"] });
      expect(revoked).toEqual([]);
      expect(sentBy(ws, () => clock.pass(1_000))).toEqual(["commandOfPc held"]);

      client.setJwt("third");
      client.setJwt(null);
      const { token } = JSON.parse(ws.sent.at(-1) as string) as { token: number };
      ws.receive({ type: "auth", token, revokedRooms: ["commandOfPc-held"] });
      expect(revoked).toEqual(["commandOfPc-held"]);
      expect(sentBy(ws, () => clock.pass(60_000))).toEqual([]);
      client.destroy();
    });

    test("leaves a room refused for a budget to its own wait, which then asks once", () => {
      const { client, ws } = openWith("busy", "full");
      const waits: (() => void)[] = [];
      const timeout = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) => {
        waits.push(run);
        return { unref: () => undefined };
      }) as never);
      try {
        const busy = { error: "base.error.tooManyRequests", statusCode: 429, data: { seconds: 3 } };
        refuse(ws, "busy", busy);
        refuse(ws, "full", { code: "liveRoomLimit", statusCode: 429, data: { limit: 1, per: "socket" } });
        expect(heard.refused).toEqual(["full"]);
        expect(sentBy(ws, () => client.setJwt("renewed"))).toEqual(["__auth renewed"]);
        expect(sentBy(ws, () => waits[0]?.())).toEqual(["commandOfPc busy"]);

        refuse(ws, "busy", busy);
        ws.close();
        client.connect();
        const next = FakeWebSocket.instances.at(-1) as FakeWebSocket;
        next.open();
        refuse(next, "busy");
        expect(sentBy(next, () => client.setJwt("renewed once more"))).toEqual([
          "__auth renewed once more",
          "commandOfPc busy",
        ]);
        for (const wait of waits) expect(sentBy(next, wait)).toEqual([]);
      } finally {
        timeout.mockRestore();
        client.destroy();
      }
    });

    test("a token set while the socket is away or opening is sent once, ahead of each room's one subscribe", () => {
      const { client, ws: first } = openWith("refused");
      refuse(first, "refused");
      client.connect({ fresh: true });
      const ws = FakeWebSocket.instances[1];
      expect(sentBy(ws, () => client.setJwt("renewed"))).toEqual([]);
      expect(sentBy(ws, () => ws.open())).toEqual(["__auth renewed", "commandOfPc refused"]);

      refuse(ws, "refused");
      client.configure({ onStateChange: (state) => state === "open" && client.setJwt("set by the hook") });
      client.connect({ fresh: true });
      const hooked = FakeWebSocket.instances[2];
      expect(sentBy(hooked, () => hooked.open()).filter((frame) => frame.endsWith("refused"))).toHaveLength(1);
      client.destroy();
    });

    test("a server of 4.0.0, whose answers name no subscribe, is not asked again for what it accepted", () => {
      const { client, ws } = openWith("live", "refused");
      ws.receive({ type: "sub", roomId: "commandOfPc-live", requestRoomId: "commandOfPc-live", subscribe: true });
      refuse(ws, "refused");
      expect(sentBy(ws, () => client.setJwt("renewed"))).toEqual(["__auth renewed", "commandOfPc refused"]);
      client.destroy();
    });

    describe("for a failure of the server", () => {
      const pauses = [1, 2, 4, 8, 16, 32, 60, 60];
      const fail = (ws: FakeWebSocket, room: string, option: object = {}) =>
        refuse(ws, room, { error: "Internal Server Error", statusCode: 500, ...option });
      const tokenOf = (id: string, name: string) =>
        `h.${Buffer.from(JSON.stringify({ self: { id, name } })).toString("base64url")}.s`;
      /** Asked again within the pause and the quarter it is spread over. */
      const expectAsked = (
        clock: ReturnType<typeof holdClock>,
        ws: FakeWebSocket,
        seconds: number,
        frames: string[],
      ) => {
        expect(sentBy(ws, () => clock.pass(seconds * 1_000 - 1))).toEqual([]);
        expect(sentBy(ws, () => clock.pass(seconds * 250 + 1))).toEqual(frames);
      };

      test.each([
        ["with a token", "held"],
        ["with a cookie, or nobody's", null],
      ])(
        "is asked for again after a pause that grows, up to a minute, on a socket %s, and reads what it missed",
        (_, jwt) => {
          using clock = holdClock();
          const { client, ws } = openWith("room");
          client.setJwt(jwt);
          clock.pass(60_000);
          accept(ws, "room");
          for (const streak of [1, 2]) {
            const closed = { type: "sub", roomId: "commandOfPc-room", requestRoomId: "commandOfPc-room" };
            const token = subscribeTokenOf(ws, ["room"]);
            expect(sentBy(ws, () => ws.receive({ ...closed, subscribe: false, token }))).toEqual(["commandOfPc room"]);
            for (const seconds of pauses) {
              expect(sentBy(ws, () => fail(ws, "room"))).toEqual([]);
              expectAsked(clock, ws, seconds, ["commandOfPc room"]);
            }
            expect(heard).toEqual({ resyncs: Array(streak - 1).fill("room"), refused: [], errors: streak });
            accept(ws, "room");
            expect(heard.resyncs).toHaveLength(streak);
            expect(sentBy(ws, () => clock.pass(3_600_000))).toEqual([]);
          }
          client.destroy();
        },
      );

      test("reads what was written before a room refused from the start was accepted", () => {
        using clock = holdClock();
        const { client, ws } = openWith("room");
        for (const option of [{}, { code: "unexpected" }, { statusCode: 503 }, { statusCode: undefined }]) {
          fail(ws, "room", option);
          expect(sentBy(ws, () => clock.pass(75_000))).toEqual(["commandOfPc room"]);
        }
        accept(ws, "room");
        expect(heard).toEqual({ resyncs: ["room"], refused: [], errors: 1 });
        client.destroy();
      });

      test("waits from the answer on, however long the server took over it", () => {
        using clock = holdClock();
        const { client, ws } = openWith("room");
        for (const seconds of pauses) {
          expect(sentBy(ws, () => clock.pass(90_000))).toEqual([]);
          fail(ws, "room");
          expectAsked(clock, ws, seconds, ["commandOfPc room"]);
        }
        client.destroy();
      });

      test("twenty rooms are asked for in the same moment, once a minute, by a page whose server fails without end", () => {
        using clock = holdClock();
        const rooms = Array.from({ length: 20 }, (_, idx) => `pc-${idx}`);
        const { client, ws } = openWith(...rooms);
        const failAll = () => {
          for (const room of rooms) fail(ws, room);
        };
        const askedAt: number[] = [];
        spyOn(ws, "send").mockImplementation((frame) => {
          ws.sent.push(frame);
          askedAt.push(performance.now());
          if (askedAt.length % 20 === 0) setTimeout(failAll, 20);
        });
        failAll();
        clock.pass(63 * 1_250 + 1_000);
        askedAt.length = 0;
        clock.pass(3_600_000);
        const moments = askedAt.map((at) => Math.round(at)).filter((at, idx, all) => at !== all[idx - 1]);
        expect(moments.length).toBeGreaterThanOrEqual(47);
        expect(moments.length).toBeLessThanOrEqual(60);
        expect(askedAt).toHaveLength(moments.length * 20);
        expect(heard).toEqual({ resyncs: [], refused: [], errors: 20 });
        client.destroy();
      });

      test("pages refused in the same moment come back apart", () => {
        using clock = holdClock();
        const random = spyOn(Math, "random");
        const pages = [0, 0.5, 0.99].map((share) => {
          random.mockReturnValue(share);
          return openWith("room");
        });
        random.mockRestore();
        for (const { ws } of pages) fail(ws, "room");
        const counts = () => pages.map(({ ws }) => ws.sent.filter((frame) => frame.includes("commandOfPc")).length);
        const passed = [1_000, 125, 125].map((ms) => {
          clock.pass(ms);
          return counts();
        });
        expect(passed).toEqual([
          [2, 1, 1],
          [2, 2, 1],
          [2, 2, 2],
        ]);
        for (const { client } of pages) client.destroy();
      });

      test.each([400, 401, 403, 404, 422])("a refusal with %d is final, after a failure too", (statusCode) => {
        using clock = holdClock();
        const { client, ws } = openWith("room", "failed first");
        client.setJwt(null);
        fail(ws, "failed first");
        expect(sentBy(ws, () => clock.pass(1_250))).toEqual(["commandOfPc failed first"]);
        for (const room of ["room", "failed first"]) refuse(ws, room, { statusCode });
        expect(sentBy(ws, () => clock.pass(3_600_000))).toEqual([]);
        expect(heard).toEqual({ resyncs: [], refused: [], errors: 3 });
        client.destroy();
      });

      test("a budget reached meanwhile keeps the wait the server names", () => {
        using clock = holdClock();
        const { client, ws } = openWith("room");
        fail(ws, "room");
        expect(sentBy(ws, () => clock.pass(1_250))).toEqual(["commandOfPc room"]);
        refuse(ws, "room", { error: "base.error.tooManyRequests", statusCode: 429, data: { seconds: 30 } });
        expect(sentBy(ws, () => clock.pass(29_999))).toEqual([]);
        expect(sentBy(ws, () => clock.pass(1_001))).toEqual(["commandOfPc room"]);
        client.destroy();
      });

      const beBusy = (clock: ReturnType<typeof holdClock>, ws: FakeWebSocket, times: number) =>
        Array.from({ length: times }).flatMap(() =>
          sentBy(ws, () => {
            refuse(ws, "room", { error: "base.error.tooManyRequests", statusCode: 429, data: { seconds: 1 } });
            clock.pass(6_000);
          }),
        );

      test.each([
        ["each after a failure", 1, 8],
        ["as many as end a room, and a failure behind them", 5, 3],
      ])("budgets reached in an outage, %s, do not drop a room that five in a row then do", (_, times, rounds) => {
        using clock = holdClock();
        const { client, ws } = openWith("room");
        for (let round = 0; round < rounds; round += 1) {
          expect(beBusy(clock, ws, times)).toHaveLength(times);
          fail(ws, "room");
          expect(sentBy(ws, () => clock.pass(75_000))).toEqual(["commandOfPc room"]);
        }
        expect(heard.refused).toEqual([]);
        expect(beBusy(clock, ws, 6)).toHaveLength(5);
        expect(heard.refused).toEqual(["room"]);
        client.destroy();
      });

      test("a room that was live outlasts every budget and failure, and is counted anew once it is accepted", () => {
        using clock = holdClock();
        const { client, ws } = openWith("room");
        const close = () => {
          const token = subscribeTokenOf(ws, ["room"]);
          ws.receive({ type: "sub", roomId: "commandOfPc-room", subscribe: false, token });
        };
        for (const _ of [1, 2]) {
          accept(ws, "room");
          expect(Array.from({ length: 6 }).flatMap(() => sentBy(ws, close))).toHaveLength(5);
          fail(ws, "room");
          expect(sentBy(ws, () => clock.pass(1_250))).toEqual(["commandOfPc room"]);
          expect(sentBy(ws, close)).toEqual(["commandOfPc room"]);
          expect(beBusy(clock, ws, 7)).toHaveLength(7);
        }
        expect(heard.refused).toEqual([]);
        client.destroy();
      });

      test("a hook that throws at the failure is logged, and the room is asked for again all the same", () => {
        using clock = holdClock();
        const { client, ws } = openWith("room", "busy", "full");
        const logged: string[] = [];
        client.logger.error = ((line: string) => logged.push(line)) as unknown as typeof client.logger.error;
        client.configure({
          onError: () => {
            throw new Error("the hook failed");
          },
        });
        fail(ws, "room");
        refuse(ws, "busy", { error: "base.error.tooManyRequests", statusCode: 429, data: { seconds: 1 } });
        refuse(ws, "full", { code: "liveRoomLimit", statusCode: 429, data: { limit: 1, per: "socket" } });
        expect(heard.refused).toEqual(["full"]);
        expect(logged).toEqual(Array(3).fill("WebSocket listener failed: the hook failed"));
        expect(sentBy(ws, () => clock.pass(2_000)).sort()).toEqual(["commandOfPc busy", "commandOfPc room"]);
        client.destroy();
      });

      test("a room left while it waits is let be, and one opened anew asks at once with a pause of its own", () => {
        using clock = holdClock();
        const { client, ws } = openWith("other");
        accept(ws, "other");
        const room = { key: "commandOfPc", data: ["room"], handleEvent: () => undefined };
        client.subscribe(room);
        fail(ws, "room");
        client.unsubscribe(room);
        expect(sentBy(ws, () => clock.pass(500))).toEqual([]);
        expect(sentBy(ws, () => client.subscribe(room))).toEqual(["commandOfPc room"]);
        expect(sentBy(ws, () => clock.pass(60_000))).toEqual([]);
        fail(ws, "room");
        client.unsubscribe(room);
        expect(sentBy(ws, () => clock.pass(60_000))).toEqual([]);
        expect(clock.waiting()).toBe(0);
        client.destroy();
      });

      test("a sign-out meanwhile leaves the room to be asked for as nobody, whose refusal is final", () => {
        using clock = holdClock();
        const { client, ws } = openWith("public", "private");
        for (const room of ["public", "private"]) fail(ws, room);
        expect(sentBy(ws, () => client.setJwt(null))).toEqual(["__auth null"]);
        expect(sentBy(ws, () => clock.pass(1_250))).toEqual(["commandOfPc public", "commandOfPc private"]);
        accept(ws, "public");
        refuse(ws, "private", { statusCode: 401 });
        expect(sentBy(ws, () => clock.pass(3_600_000))).toEqual([]);
        expect(heard).toEqual({ resyncs: ["public"], refused: [], errors: 3 });
        client.destroy();
      });

      test("another account has the room asked for at once and once, and a renewed token waits like the page", () => {
        using clock = holdClock();
        const { client, ws } = openWith("room");
        client.setJwt(tokenOf("ann", "first"));
        for (const seconds of [1, 2]) {
          fail(ws, "room");
          expect(sentBy(ws, () => client.setJwt(tokenOf("ann", `after ${seconds}`)))).toHaveLength(1);
          expectAsked(clock, ws, seconds, ["commandOfPc room"]);
        }
        fail(ws, "room");
        expect(sentBy(ws, () => client.setJwt(tokenOf("bob", "first")))).toEqual([
          `__auth ${tokenOf("bob", "first")}`,
          "commandOfPc room",
        ]);
        expect(sentBy(ws, () => clock.pass(3_600_000))).toEqual([]);
        fail(ws, "room");
        expect(heard.errors).toBe(2);
        expectAsked(clock, ws, 1, ["commandOfPc room"]);
        client.destroy();
      });

      test("a hook that sets a token at the failure has the room asked for at once, which then reads what it missed", () => {
        using clock = holdClock();
        const { client, ws } = openWith("room");
        client.configure({ onError: () => client.setJwt("set by the hook") });
        expect(sentBy(ws, () => fail(ws, "room"))).toEqual(["__auth set by the hook", "commandOfPc room"]);
        accept(ws, "room");
        expect(heard.resyncs).toEqual(["room"]);
        expect(sentBy(ws, () => clock.pass(3_600_000))).toEqual([]);
        client.destroy();
      });

      test("a socket that drops meanwhile asks once as it opens again, and no more until it is answered", () => {
        using clock = holdClock();
        const { client, ws: first } = openWith("room");
        for (const seconds of [1, 2, 4]) {
          fail(first, "room");
          expectAsked(clock, first, seconds, ["commandOfPc room"]);
        }
        fail(first, "room");
        client.connect({ fresh: true });
        const ws = FakeWebSocket.instances.at(-1) as FakeWebSocket;
        expect(sentBy(first, () => clock.pass(5_000))).toEqual([]);
        expect(sentBy(ws, () => ws.open())).toEqual(["__auth ended", "commandOfPc room"]);
        expect(sentBy(ws, () => clock.pass(3_600_000))).toEqual([]);
        fail(ws, "room");
        expectAsked(clock, ws, 1, ["commandOfPc room"]);
        client.destroy();
      });

      test("a phone that slept for an hour asks once as it wakes", () => {
        using clock = holdClock();
        const { client, ws } = openWith("room");
        fail(ws, "room");
        expect(sentBy(ws, () => clock.sleep(3_600_000))).toEqual(["commandOfPc room"]);
        fail(ws, "room");
        expectAsked(clock, ws, 2, ["commandOfPc room"]);
        client.destroy();
      });
    });
  });

  test("a server-side client sends its headers and its token with the upgrade", () => {
    setFakeWebSocket();
    const client = new WsClient("wss://cloud.example/ws").configure({ headers: { "x-edge-version": "3" } });
    client.setJwt("machine-token");
    client.connect();
    expect(FakeWebSocket.instances[0]?.options?.headers).toEqual({
      "x-edge-version": "3",
      authorization: "Bearer machine-token",
    });
    client.destroy();
  });

  test("manages websocket lifecycle, messages, listeners, and subscriptions", () => {
    setFakeWebSocket();
    const client = new WsClient("ws://example/ws");
    const messages: unknown[] = [];
    const onceMessages: unknown[] = [];
    const pubsubMessages: unknown[] = [];

    expect(WsClient.makeRoomId("room", ["a", "b"])).toBe("room-a-b");
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    expect(client.connected).toBe(true);

    client.emit("send", ["hello"]);
    expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toEqual({ key: "send", data: ["hello"] });

    const listener = (data: unknown) => messages.push(data);
    client.on("messageKey", listener).once("messageKey", (data) => onceMessages.push(data));
    expect(client.hasListeners("messageKey")).toBe(true);
    ws.receive({ type: "msg", key: "messageKey", data: { value: 1 } });
    ws.receive({ type: "msg", key: "messageKey", data: { value: 2 } });
    expect(messages).toEqual([{ value: 1 }, { value: 2 }]);
    expect(onceMessages).toEqual([{ value: 1 }]);
    client.off("messageKey", listener);
    expect(client.hasListeners("messageKey")).toBe(false);

    const handlePubsub = (data: unknown) => pubsubMessages.push(data);
    client.subscribe({ key: "roomKey", data: ["r1"], handleEvent: handlePubsub });
    expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toEqual({
      key: "roomKey",
      data: ["r1"],
      subscribe: true,
      token: expect.any(Number),
    });
    ws.receive({ type: "pub", roomId: "roomKey-r1", data: { title: "event" } });
    expect(pubsubMessages).toEqual([{ title: "event" }]);
    expect(client.hasListeners("roomKey-r1")).toBe(true);
    client.unsubscribe({ key: "roomKey", data: ["r1"], handleEvent: handlePubsub });
    expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toEqual({ key: "roomKey", data: ["r1"], subscribe: false });
    expect(client.hasListeners("roomKey-r1")).toBe(false);

    client.removeAllListeners("messageKey");
    client.destroy();
    expect(FakeWebSocket.instances[0]?.readyState).toBe(FakeWebSocket.CLOSED);
  });

  test("restores websocket error payloads with the provided error constructor", () => {
    setFakeWebSocket();
    const restored: RestoredError[] = [];
    const ErrorCls = {
      fromJSON: (payload: ErrorResponsePayload) => {
        const error = TestErr.fromJSON(payload);
        restored.push(error);
        return error;
      },
    };
    const client = new WsClient("ws://example/ws", ErrorCls);
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();

    ws.receive({
      error: "chatRoom.error.notMember",
      statusCode: 403,
      data: { chatRoomId: "room-1" },
      timestamp: "2026-05-25T00:00:00.000Z",
    });

    expect(restored[0]).toBeInstanceOf(TestErr);
    expect(restored[0]).toMatchObject({
      error: "chatRoom.error.notMember",
      statusCode: 403,
      data: { chatRoomId: "room-1" },
      timestamp: "2026-05-25T00:00:00.000Z",
    });
  });

  test("reports a websocket failure it cannot restore by its own message", () => {
    setFakeWebSocket();
    const lines: string[] = [];
    const removeSink = Logger.addSink((entry) => void lines.push(entry.plainMessage), { minLevel: "warn" });
    try {
      const client = new WsClient("ws://example/ws");
      client.connect();
      FakeWebSocket.instances[0].open();

      FakeWebSocket.instances[0].receive({
        error: "chatRoom.error.notMember",
        statusCode: 403,
        data: { chatRoomId: "room-1" },
      });

      expect(lines.at(-1) ?? "").toContain("WebSocket message process failed chatRoom.error.notMember");

      FakeWebSocket.instances[0].receive("null");
      expect(lines.at(-1) ?? "").toContain("Unknown WebSocket frame null");
    } finally {
      removeSink();
    }
  });

  test("pings on an interval, so an idle proxy has traffic to see", async () => {
    setFakeWebSocket();
    globalThis.setInterval = ((handler: TimerHandler, _interval?: number, ...args: unknown[]) =>
      originalSetInterval(handler, 1, ...args)) as typeof setInterval;
    const client = new WsClient("ws://example/ws");
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();

    await new Promise((resolve) => originalSetTimeout(resolve, 10));
    expect(ws.sent.map((frame) => (JSON.parse(frame) as { key: string }).key)).toContain("__ping");

    client.destroy();
    const pinged = ws.sent.length;
    await new Promise((resolve) => originalSetTimeout(resolve, 10));
    expect(ws.sent).toHaveLength(pinged);
  });

  test("reconnects a socket that has stopped answering, so its rooms are resubscribed", async () => {
    setFakeWebSocket();
    setSystemTime(new Date("2026-09-18T00:00:00Z"));
    globalThis.setInterval = ((handler: TimerHandler, _interval?: number, ...args: unknown[]) =>
      originalSetInterval(handler, 1, ...args)) as typeof setInterval;
    globalThis.setTimeout = ((handler: TimerHandler, _timeout?: number, ...args: unknown[]) =>
      originalSetTimeout(handler, 0, ...args)) as typeof setTimeout;
    const client = new WsClient("ws://example/ws");
    try {
      client.subscribe({ key: "roomKey", data: ["r1"], handleEvent: () => undefined });
      client.connect();
      const ws = FakeWebSocket.instances[0];
      ws.open();

      // A socket the network dropped without a FIN keeps accepting `send()`, so only the missing pong says so.
      setSystemTime(new Date("2026-09-18T00:10:00Z"));
      await waitUntil(() => FakeWebSocket.instances.length > 1);

      expect(ws.readyState).toBe(FakeWebSocket.CLOSED);
      const reconnected = FakeWebSocket.instances[1];
      expect(reconnected).toBeDefined();
      reconnected.open();
      expect(JSON.parse(reconnected.sent[0] ?? "{}")).toEqual({
        key: "roomKey",
        data: ["r1"],
        subscribe: true,
        token: expect.any(Number),
      });
    } finally {
      client.destroy();
    }
  });

  test("terminates a silent socket in Bun, whose close() waits for a Close frame the dead peer never sends", async () => {
    class DeadPeerWebSocket extends FakeWebSocket {
      override close() {
        this.readyState = FakeWebSocket.CLOSING;
      }
      terminate() {
        this.readyState = FakeWebSocket.CLOSED;
        this.onclose?.({ code: 1006, reason: "" });
      }
    }
    setFakeWebSocket();
    globalThis.WebSocket = DeadPeerWebSocket as unknown as typeof WebSocket;
    setSystemTime(new Date("2026-10-23T00:00:00Z"));
    globalThis.setInterval = ((handler: TimerHandler, _interval?: number, ...args: unknown[]) =>
      originalSetInterval(handler, 1, ...args)) as typeof setInterval;
    globalThis.setTimeout = ((handler: TimerHandler, _timeout?: number, ...args: unknown[]) =>
      originalSetTimeout(handler, 0, ...args)) as typeof setTimeout;
    const client = new WsClient("ws://example/ws");
    try {
      client.connect();
      FakeWebSocket.instances[0].open();

      setSystemTime(new Date("2026-10-23T00:10:00Z"));
      await waitUntil(() => FakeWebSocket.instances.length > 1);

      expect(FakeWebSocket.instances[0].readyState).toBe(FakeWebSocket.CLOSED);
      expect(FakeWebSocket.instances).toHaveLength(2);
    } finally {
      client.destroy();
    }
  });

  test("keeps a socket the server is still talking on, however long ago it opened", async () => {
    setFakeWebSocket();
    setSystemTime(new Date("2026-10-23T00:00:00Z"));
    globalThis.setInterval = ((handler: TimerHandler, _interval?: number, ...args: unknown[]) =>
      originalSetInterval(handler, 1, ...args)) as typeof setInterval;
    const client = new WsClient("ws://example/ws");
    try {
      client.connect();
      const ws = FakeWebSocket.instances[0];
      ws.open();

      setSystemTime(new Date("2026-10-23T00:10:00Z"));
      ws.receive({ type: "pong" });
      const sent = ws.sent.length;
      await waitUntil(() => ws.sent.length > sent || ws.readyState !== FakeWebSocket.OPEN);

      expect(ws.readyState).toBe(FakeWebSocket.OPEN);
      expect((JSON.parse(ws.sent.at(-1) ?? "{}") as { key?: string }).key).toBe("__ping");
      expect(FakeWebSocket.instances).toHaveLength(1);
    } finally {
      client.destroy();
    }
  });

  test("asks a quiet socket once for all lists just read, and none that was heard of since", () => {
    setFakeWebSocket();
    const startedAt = new Date("2026-10-23T00:00:00Z").getTime();
    const at = (ms: number) => startedAt + ms;
    setSystemTime(new Date(startedAt));
    const client = new WsClient("ws://example/ws");
    try {
      client.connect();
      const ws = FakeWebSocket.instances[0];
      ws.open();
      const pings = () => ws.sent.filter((frame) => JSON.parse(frame).key === "__ping").length;
      setSystemTime(new Date(at(1_000)));
      client.askSince(at(900));
      client.askSince(at(950));
      expect(pings()).toBe(1);
      setSystemTime(new Date(at(3_000)));
      ws.receive({ type: "pong" });
      client.askSince(at(2_900));
      expect(pings()).toBe(1);
      client.askSince(at(3_100));
      expect(pings()).toBe(2);
    } finally {
      client.destroy();
    }
  });

  test("resubscribes rooms on reconnect and destroy prevents reconnect", async () => {
    setFakeWebSocket();
    globalThis.setTimeout = ((handler: TimerHandler, _timeout?: number, ...args: unknown[]) =>
      originalSetTimeout(handler, 0, ...args)) as typeof setTimeout;
    const client = new WsClient("ws://example/ws");
    const handleEvent = () => undefined;
    client.connect();
    const firstWs = FakeWebSocket.instances[0];
    firstWs.open();
    client.subscribe({ key: "roomKey", data: ["r1"], handleEvent });

    firstWs.close();
    await new Promise((resolve) => originalSetTimeout(resolve, 5));
    const secondWs = FakeWebSocket.instances[1];
    secondWs.open();
    expect(JSON.parse(secondWs.sent[0] ?? "{}")).toEqual({
      key: "roomKey",
      data: ["r1"],
      subscribe: true,
      token: expect.any(Number),
    });

    client.destroy();
    const instanceCount = FakeWebSocket.instances.length;
    secondWs.close();
    await new Promise((resolve) => originalSetTimeout(resolve, 5));
    expect(FakeWebSocket.instances).toHaveLength(instanceCount);
  });
});

describe("FetchClient websocket generation", () => {
  test("a live slice generates its own room subscriber, keyed and serialized like the list query", async () => {
    setFakeWebSocket();
    const client = new FetchClient("https://api.example", {}, { fetchTestItem: databaseSignal });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();

    // Slice handlers come from the slice metadata, so a live slice without this entry has no subscriber at all.
    const subscribe = client.handler.subscribeFetchTestItemLiveInRoot as (...args: unknown[]) => () => void;
    expect(typeof subscribe).toBe("function");
    expect(client.handler.subscribeFetchTestItemLiveByOwner).toBeUndefined();

    const events: unknown[] = [];
    let resyncs = 0;
    const dispose = subscribe("1234567890abcdef12345678", (event: unknown) => events.push(event), {
      crystalize: false,
      onResync: () => (resyncs += 1),
    });
    expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toEqual({
      key: "fetchTestItemLiveInRoot",
      data: ["1234567890abcdef12345678"],
      subscribe: true,
      token: expect.any(Number),
    });

    // The envelope rides `Any`, so it must arrive exactly as published rather than crystalized into a model.
    ws.receive({
      type: "pub",
      roomId: "fetchTestItemLiveInRoot-1234567890abcdef12345678",
      data: { op: "enter", id: "abcdefabcdefabcdefabcdef", light: { title: "Live" } },
    });
    expect(events).toEqual([{ op: "enter", id: "abcdefabcdefabcdefabcdef", light: { title: "Live" } }]);

    dispose();
    expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toEqual({
      key: "fetchTestItemLiveInRoot",
      data: ["1234567890abcdef12345678"],
      subscribe: false,
    });
    expect(resyncs).toBe(0);
  });

  test("a read asked for once a live room is acked does not join one sent before, which may miss what was written since", async () => {
    setFakeWebSocket();
    const requests = setGatedFetch();
    const signals = { service: serviceSignal, fetchTestItem: databaseSignal };
    const client = new FetchClient("https://api.example", {}, signals);
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const ask = () => client.handler.getThing("1234567890abcdef12345678", [], null) as Promise<string>;
    const subscribe = client.handler.subscribeFetchTestItemLiveInRoot as (...args: unknown[]) => () => void;
    Object.assign(globalThis, { window: {} });
    try {
      const reads: LiveRoomReads = { cursors: () => undefined, subscribed: () => undefined };
      subscribe("1234567890abcdef12345678", () => undefined, { crystalize: false, reads });
      const early = [ask(), ask()];
      expect(requests).toHaveLength(1);
      const roomId = "fetchTestItemLiveInRoot-1234567890abcdef12345678";
      ws.receive({ type: "sub", roomId, requestRoomId: roomId, subscribe: true });
      const late = ask();
      expect(requests).toHaveLength(2);
      requests[0]?.answer("early");
      requests[1]?.answer("late");
      expect(await Promise.all([...early, late])).toEqual(["early", "early", "late"]);
    } finally {
      Reflect.deleteProperty(globalThis, "window");
    }
  });

  test("a room the app subscribes itself says once that it joined, and a read asked for then joins none sent before", async () => {
    setFakeWebSocket();
    const requests = setGatedFetch();
    const signals = { service: serviceSignal, fetchTestItem: databaseSignal };
    const client = new FetchClient("https://api.example", {}, signals);
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const ask = () => client.handler.getThing("1234567890abcdef12345678", [], null) as Promise<string>;
    const subscribe = client.handler.subscribeFetchTestItemLiveInRoot as (...args: unknown[]) => () => void;
    Object.assign(globalThis, { window: {} });
    try {
      const reads: Promise<string>[] = [];
      let resyncs = 0;
      subscribe("1234567890abcdef12345678", () => undefined, {
        crystalize: false,
        onJoined: () => reads.push(ask()),
        onResync: () => (resyncs += 1),
      });
      const early = ask();
      expect(reads).toHaveLength(0);
      const roomId = "fetchTestItemLiveInRoot-1234567890abcdef12345678";
      ws.receive({ type: "sub", roomId, requestRoomId: roomId, subscribe: true });
      ws.receive({ type: "sub", roomId, requestRoomId: roomId, subscribe: true });
      expect(reads).toHaveLength(1);
      expect(requests).toHaveLength(2);
      expect(resyncs).toBe(0);
      requests[0]?.answer("early");
      requests[1]?.answer("late");
      expect(await Promise.all([early, ...reads])).toEqual(["early", "late"]);
    } finally {
      Reflect.deleteProperty(globalThis, "window");
    }
  });

  test("the socket sits under the configured websocket prefix", () => {
    process.env.AKAN_WS_PREFIX = "/socket";
    try {
      const client = new FetchClient("https://api.example/backend", {}, { service: serviceSignal });
      expect(client.ws.url).toBe("wss://api.example/backend/socket");
    } finally {
      delete process.env.AKAN_WS_PREFIX;
    }
  });

  test("sends a message whose Binary arg holds bytes as a message frame, and one without them as JSON", () => {
    setFakeWebSocket();
    const chunkSignal: SerializedSignal = {
      endpoint: {
        sendChunk: {
          type: "message",
          args: [arg("msg", "name"), arg("msg", "chunk", { refName: "Binary" })],
          returns: { refName: "String" },
        },
      },
    };
    const client = new FetchClient("https://api.example", {}, { chunk: chunkSignal });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();

    client.handler.sendChunk("a.bin", new Uint8Array([0, 255, 7]));
    client.handler.sendChunk("b.bin", "AAEC");

    const [bytes, json] = ws.sent.slice(-2) as unknown as [Uint8Array, string];
    const decoded = websocketBinaryMessageContract.decode(bytes);
    expect(decoded?.key).toBe("sendChunk");
    expect(decoded?.data[0]).toBe("a.bin");
    expect([...((decoded?.data[1] ?? []) as Uint8Array)]).toEqual([0, 255, 7]);
    expect(JSON.parse(json)).toEqual({ key: "sendChunk", data: ["b.bin", "AAEC"] });
  });

  test("routes a realtime call with a FetchPolicy origin to a socket for that origin", async () => {
    setFakeWebSocket();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    client.connect();
    const own = FakeWebSocket.instances[0];
    own.open();

    await client.handler.sendThing("hello", { origin: "http://localhost:8282" });
    const remote = FakeWebSocket.instances[1];
    expect(remote.url).toBe("ws://localhost:8282/ws");
    remote.open();
    expect(JSON.parse(remote.sent.at(-1) ?? "{}")).toEqual({ key: "sendThing", data: ["hello"] });
    expect(own.sent).toEqual([]);

    const listened: unknown[] = [];
    const cleanupMessage = client.handler.listenSendThing((data: unknown) => listened.push(data), {
      origin: "http://localhost:8282",
    }) as () => void;
    own.receive({ type: "msg", key: "sendThing", data: "own-message" });
    remote.receive({ type: "msg", key: "sendThing", data: "remote-message" });
    cleanupMessage();
    remote.receive({ type: "msg", key: "sendThing", data: "after-cleanup" });
    expect(listened).toEqual(["remote-message"]);

    const published: unknown[] = [];
    const cleanupPubsub = (await client.handler.subscribeRoomThing("room-1", (data: unknown) => published.push(data), {
      origin: "http://localhost:8282",
    })) as () => void;
    expect(JSON.parse(remote.sent.at(-1) ?? "{}")).toEqual({
      key: "roomThing",
      data: ["room-1"],
      subscribe: true,
      token: expect.any(Number),
    });
    remote.receive({ type: "pub", roomId: "roomThing-room%2D1", data: { title: "Published" } });
    expect((published[0] as InstanceType<typeof FetchTestLight>).title).toBe("Published");
    cleanupPubsub();
    expect(JSON.parse(remote.sent.at(-1) ?? "{}")).toEqual({ key: "roomThing", data: ["room-1"], subscribe: false });

    const instanceCount = FakeWebSocket.instances.length;
    await client.handler.sendThing("second", { origin: "http://localhost:8282/" });
    expect(FakeWebSocket.instances).toHaveLength(instanceCount);
    expect(JSON.parse(remote.sent.at(-1) ?? "{}")).toEqual({ key: "sendThing", data: ["second"] });

    await client.handler.sendThing("mine", { origin: "https://api.example" });
    expect(FakeWebSocket.instances).toHaveLength(instanceCount);
    expect(JSON.parse(own.sent.at(-1) ?? "{}")).toEqual({ key: "sendThing", data: ["mine"] });

    client.disconnect();
  });

  test("registers message and pubsub handlers from serialized endpoints", async () => {
    setFakeWebSocket();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const listened: unknown[] = [];
    const published: unknown[] = [];

    await client.handler.sendThing("hello");
    const cleanupMessage = client.handler.listenSendThing((data: unknown) => listened.push(data)) as () => void;
    ws.receive({ type: "msg", key: "sendThing", data: "server-message" });
    cleanupMessage();
    ws.receive({ type: "msg", key: "sendThing", data: "after-cleanup" });
    const cleanupPubsub = (await client.handler.subscribeRoomThing("room-1", (data: unknown) =>
      published.push(data),
    )) as () => void;
    ws.receive({ type: "pub", roomId: "roomThing-room%2D1", data: { title: "Published" } });
    cleanupPubsub();

    expect(JSON.parse(ws.sent[0] ?? "{}")).toEqual({ key: "sendThing", data: ["hello"] });
    expect(listened).toEqual(["server-message"]);
    expect(JSON.parse(ws.sent[1] ?? "{}")).toEqual({
      key: "roomThing",
      data: ["room-1"],
      subscribe: true,
      token: expect.any(Number),
    });
    expect(published[0]).toBeInstanceOf(FetchTestLight);
    expect((published[0] as InstanceType<typeof FetchTestLight>).title).toBe("Published");
    expect(JSON.parse(ws.sent[2] ?? "{}")).toEqual({ key: "roomThing", data: ["room-1"], subscribe: false });
  });

  test("leaves only the disposed room when one handler serves two rooms", () => {
    setFakeWebSocket();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const subscribe = client.handler.subscribeRoomThing as (...args: unknown[]) => () => void;
    const titles: string[] = [];
    const handle = (data: unknown) => titles.push((data as InstanceType<typeof FetchTestLight>).title);

    const disposeFirst = subscribe("room-1", handle);
    subscribe("room-2", handle);
    disposeFirst();

    expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toEqual({ key: "roomThing", data: ["room-1"], subscribe: false });
    expect(client.ws.hasListeners("roomThing-room-1")).toBe(false);
    ws.receive({ type: "pub", roomId: "roomThing-room%2D1", data: { title: "First" } });
    ws.receive({ type: "pub", roomId: "roomThing-room%2D2", data: { title: "Second" } });
    expect(titles).toEqual(["Second"]);
  });

  test("removes one listener per dispose when one handler subscribes to a room twice", () => {
    setFakeWebSocket();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const subscribe = client.handler.subscribeRoomThing as (...args: unknown[]) => () => void;
    const titles: string[] = [];
    const handle = (data: unknown) => titles.push((data as InstanceType<typeof FetchTestLight>).title);
    const unsubscribeFrame = { key: "roomThing", data: ["room-1"], subscribe: false };

    const disposeFirst = subscribe("room-1", handle);
    const disposeSecond = subscribe("room-1", handle);
    ws.receive({ type: "pub", roomId: "roomThing-room%2D1", data: { title: "Both" } });
    disposeFirst();
    ws.receive({ type: "pub", roomId: "roomThing-room%2D1", data: { title: "One" } });
    expect(ws.sent.map((frame) => JSON.parse(frame))).not.toContainEqual(unsubscribeFrame);
    disposeSecond();
    ws.receive({ type: "pub", roomId: "roomThing-room%2D1", data: { title: "None" } });

    expect(titles).toEqual(["Both", "Both", "One"]);
    expect(JSON.parse(ws.sent.at(-1) ?? "{}")).toEqual(unsubscribeFrame);
    expect(client.ws.hasListeners("roomThing-room-1")).toBe(false);
  });

  test("removes one message listener per dispose when one handler listens twice", () => {
    setFakeWebSocket();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const listen = client.handler.listenSendThing as (handle: (data: unknown) => void) => () => void;
    const received: unknown[] = [];
    const handle = (data: unknown) => received.push(data);

    const disposeFirst = listen(handle);
    const disposeSecond = listen(handle);
    disposeFirst();
    ws.receive({ type: "msg", key: "sendThing", data: "one" });
    disposeSecond();
    ws.receive({ type: "msg", key: "sendThing", data: "none" });

    expect(received).toEqual(["one"]);
    expect(client.ws.hasListeners("sendThing")).toBe(false);
  });

  test("hands a subscriber a falsy value or a nullable null as it was published", async () => {
    setFakeWebSocket();
    const feed = (returns: SerializedEndpoint["returns"]): SerializedEndpoint => ({
      type: "pubsub",
      args: [arg("room", "roomId")],
      returns,
    });
    const client = new FetchClient(
      "https://api.example",
      {},
      {
        falsy: {
          endpoint: {
            countFeed: feed({ refName: "Int" }),
            flagFeed: feed({ refName: "Boolean" }),
            noteFeed: feed({ refName: "String" }),
            maybeFeed: feed({ refName: "Int", nullable: true }),
            maybeItemFeed: feed({ refName: "fetchTestItem", modelType: "light", nullable: true }),
          },
        },
      },
    );
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const received: unknown[] = [];

    for (const key of [
      "subscribeCountFeed",
      "subscribeFlagFeed",
      "subscribeNoteFeed",
      "subscribeMaybeFeed",
      "subscribeMaybeItemFeed",
    ])
      await client.handler[key]("r1", (data: unknown) => received.push(data));
    ws.receive({ type: "pub", roomId: "countFeed-r1", data: 0 });
    ws.receive({ type: "pub", roomId: "flagFeed-r1", data: false });
    ws.receive({ type: "pub", roomId: "noteFeed-r1", data: "" });
    ws.receive({ type: "pub", roomId: "maybeFeed-r1", data: null });
    ws.receive({ type: "pub", roomId: "maybeItemFeed-r1", data: null });

    expect(received).toEqual([0, false, "", null, null]);
  });

  test("hands a binary frame to its room as bytes, and leaves the JSON rooms on the same socket alone", async () => {
    setFakeWebSocket();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const streamed: unknown[] = [];
    const published: unknown[] = [];

    const cleanupStream = (await client.handler.subscribeStreamThing("ch1", (data: unknown) =>
      streamed.push(data),
    )) as () => void;
    await client.handler.subscribeRoomThing("room-1", (data: unknown) => published.push(data));

    ws.receiveBinary(
      websocketBinaryFrameContract.encode({
        roomId: "streamThing-ch1",
        payload: new Uint8Array([2, 148, 1, 2, 63]),
      }),
    );
    ws.receive({ type: "pub", roomId: "roomThing-room%2D1", data: { title: "Published" } });

    expect(streamed[0]).toBeInstanceOf(Uint8Array);
    expect([...(streamed[0] as Uint8Array)]).toEqual([2, 148, 1, 2, 63]);
    expect((published[0] as InstanceType<typeof FetchTestLight>).title).toBe("Published");

    cleanupStream();
    ws.receiveBinary(websocketBinaryFrameContract.encode({ roomId: "streamThing-ch1", payload: new Uint8Array([9]) }));
    expect(streamed).toHaveLength(1);
  });

  test("ignores a binary frame for a room nothing subscribed to", async () => {
    setFakeWebSocket();
    const client = new FetchClient("https://api.example", {}, { service: serviceSignal });
    client.connect();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const streamed: unknown[] = [];
    await client.handler.subscribeStreamThing("ch1", (data: unknown) => streamed.push(data));

    ws.receiveBinary(websocketBinaryFrameContract.encode({ roomId: "streamThing-ch2", payload: new Uint8Array([1]) }));

    expect(streamed).toEqual([]);
  });
});

describe("FetchClient request budget", () => {
  const budgetSignal = (timeout?: number): SerializedSignal => ({
    endpoint: {
      readThing: { type: "query", args: [], returns: { refName: "String" }, ...(timeout ? { timeout } : {}) },
      provisionThing: {
        type: "mutation",
        args: [arg("body", "title")],
        returns: { refName: "String" },
        ...(timeout ? { timeout } : {}),
      },
    },
  });
  test("gives a call the budget its endpoint declared", async () => {
    setHangingFetch();
    const client = new FetchClient("https://api.example", {}, { service: budgetSignal(5) });

    const failure = (await Promise.resolve(client.handler.provisionThing("Modem")).catch(
      (error: unknown) => error,
    )) as Error & {
      statusCode?: number;
    };

    expect(failure.statusCode).toBe(408);
    expect(failure.message).toBe("base.error.gatewayTimeout");
  });

  test("lets the caller's own timeout override the endpoint's", async () => {
    setHangingFetch();
    const client = new FetchClient("https://api.example", {}, { service: budgetSignal(60_000) });

    const failure = (await Promise.resolve(client.handler.readThing({ timeout: 5 })).catch(
      (error: unknown) => error,
    )) as Error & {
      statusCode?: number;
    };

    expect(failure.statusCode).toBe(408);
  });

  test("leaves a call unbounded when the caller asks for no deadline", async () => {
    const signals = setHangingFetch();
    const client = new FetchClient("https://api.example", {}, { service: budgetSignal(5) });

    const unbounded = Promise.resolve(client.handler.readThing({ timeout: false })).catch((error: unknown) => error);
    const bounded = await Promise.resolve(client.handler.readThing()).catch((error: unknown) => error);
    expect((bounded as RestoredError).statusCode).toBe(408);
    expect(signals[0]?.aborted).toBe(false);
    client.http.abort();
    expect(AbortSignals.isAbort(await unbounded)).toBe(true);
  });

  test("falls back to the client's own default when no endpoint declares one", async () => {
    setHangingFetch();
    const client = new FetchClient("https://api.example", {}, { service: budgetSignal() });
    client.setTimeout(5);

    const failure = (await Promise.resolve(client.handler.readThing()).catch((error: unknown) => error)) as Error & {
      statusCode?: number;
    };

    expect(failure.statusCode).toBe(408);
  });
});
