import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test";
import { brotliDecompressSync } from "node:zlib";
import { Err, Logger, type LogRecord, SessionCookies } from "akanjs/common";
import { getDefaultInjectRegistry, LiveRoomLimitError } from "akanjs/service";
import { CrossSiteGuard, SignalContext, SignalFailure } from "akanjs/signal";
import { enclosedCallContract } from "../../common/enclosedCall";
import { websocketBinaryMessageContract, websocketRoomContract } from "../../common/websocketContract";
import { RequestTrace } from "../../signal/requestTrace";
import { SpanExport } from "../../signal/spanExport";
import { until } from "../../test/until";
import { AppInfo } from "../ops/appInfo";
import { AkanResponse, WebProxyRunner } from "../proxy";
import { ProxiedAnswer } from "../proxy/proxiedAnswer";
import type { HttpRoutes, WebsocketRoutes } from "../routeTypes";
import type { ApiRouter as ApiRouterType } from "./apiRouter";
import type { AppWsData as AppWsDataType } from "./appWsData";

type RouteFn = (req: Request) => Response | Promise<Response>;
const get = (path: string, acceptEncoding = "") =>
  new Request(`http://localhost${path}`, acceptEncoding ? { headers: { "accept-encoding": acceptEncoding } } : {});

const loadApiRouter = async () => {
  process.env.AKAN_PUBLIC_APP_NAME = "test";
  process.env.AKAN_PUBLIC_OPERATION_MODE = "cloud";
  process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "example.com";
  return (await import("./apiRouter")).ApiRouter;
};

const buildRoutes = async (props: Partial<Parameters<typeof ApiRouterType.buildRoutes>[0]>) =>
  (await loadApiRouter()).buildRoutes({
    prefix: "/api",
    websocketPrefix: "/ws",
    routes: {} as HttpRoutes,
    renderEnvRoutes: {},
    upgradeAppWs: () => false,
    ...props,
  });

const buildWebsocketHandlers = async (props: Partial<Parameters<typeof ApiRouterType.buildWebsocketHandlers>[0]>) =>
  (await loadApiRouter()).buildWebsocketHandlers({
    wsRoutes: {} as WebsocketRoutes,
    registry: getDefaultInjectRegistry(),
    hmrHub: null,
    hmrState: null,
    logger: { error: () => undefined, warn: () => undefined } as never,
    ...props,
  });

const fakeWs = (data: unknown, send: (message: string) => unknown = () => undefined) =>
  ({ data, send }) as unknown as Bun.ServerWebSocket<{ kind?: string }>;

describe("ApiRouter.buildRoutes", () => {
  test("keeps the global prefix by default", async () => {
    const routes = await buildRoutes({ routes: { "/admin/ping": () => new Response("ok") } as HttpRoutes });

    expect(Object.keys(routes)).toContain("/api/admin/ping");
  });

  test("allows selected endpoints to skip the global prefix", async () => {
    const routes = await buildRoutes({
      routes: { "/sitemap.xml": () => new Response("ok") } as HttpRoutes,
      routeOptions: { "/sitemap.xml": { globalPrefix: false } },
      renderEnvRoutes: { "/*": () => new Response("fallback") } as HttpRoutes,
    });

    expect(Object.keys(routes)).toContain("/sitemap.xml");
    expect(Object.keys(routes)).not.toContain("/api/sitemap.xml");
  });

  test("keeps builtin routes before render catch-all without API prefix", async () => {
    const routes = await buildRoutes({
      routes: { "/ping": () => new Response("api") } as HttpRoutes,
      builtinRoutes: { "/openapi.json": () => Response.json({ openapi: "3.1.0" }) } as HttpRoutes,
      renderEnvRoutes: { "/*": () => new Response("fallback") } as HttpRoutes,
    });

    expect(Object.keys(routes)).toContain("/openapi.json");
    expect(Object.keys(routes)).not.toContain("/api/openapi.json");
    expect(await (await (routes["/openapi.json"] as RouteFn)(get("/openapi.json"))).json()).toEqual({
      openapi: "3.1.0",
    });
  });

  test("has no address for enclosed calls unless the server is told to take them", async () => {
    CrossSiteGuard.reset();
    const routes = await buildRoutes({ routes: { "/room/:id": { GET: () => Response.json("room") } } as HttpRoutes });
    expect(Object.keys(routes).filter((route) => route.includes("_akan/call"))).toEqual([]);
  });

  test("names a read in its server span as one, enclosed in a POST or not", async () => {
    CrossSiteGuard.configure({ enclosedCalls: true });
    const names: string[] = [];
    SpanExport.install({ sample: () => true, enqueue: ({ name }) => void names.push(name) });
    const routes = await buildRoutes({ routes: { "/room/:id": { GET: () => Response.json("room") } } as HttpRoutes });
    const addressOf = (address: string) => enclosedCallContract.addressOf("/api", "GET", address);
    const { GET } = routes["/api/room/:id"] as unknown as Record<string, RouteFn>;
    const { POST } = routes[addressOf("/api/room/:id")] as unknown as Record<string, RouteFn>;
    await GET?.(get("/api/room/7"));
    const enclosed = new Request(`http://localhost${addressOf("/api/room/7")}`, {
      method: "POST",
      headers: { origin: "app://localhost", "content-type": enclosedCallContract.type },
      body: enclosedCallContract.seal({ headers: {}, body: "" }),
    });
    expect(await (await POST?.(enclosed))?.json()).toBe("room");
    SpanExport.install(null);
    CrossSiteGuard.reset();
    expect(names).toEqual(["GET /api/room/:id", "GET /api/room/:id"]);
  });

  test("names a read of an app hosted here as one too", async () => {
    CrossSiteGuard.configure({ enclosedCalls: true });
    const names: string[] = [];
    SpanExport.install({ sample: () => true, enqueue: ({ name }) => void names.push(name) });
    const routes = await buildRoutes({ hostedRoutes: { "/apps/*": () => Response.json("room") } as HttpRoutes });
    const ask = routes["/apps/*"] as unknown as RouteFn;
    await ask(get("/apps/shop/api/room/7"));
    const address = enclosedCallContract.addressOf("/apps/shop/api", "GET", "/apps/shop/api/room/7");
    await ask(new Request(`http://localhost${address}`, { method: "POST" }));
    SpanExport.install(null);
    CrossSiteGuard.reset();
    expect(names).toEqual(["GET /apps/*", "GET /apps/*"]);
  });

  test("wraps only render routes with the web proxy runner", async () => {
    class RewriteRenderProxy {
      static refName = "rewriteRenderProxy";
      use() {
        return AkanResponse.rewrite("http://localhost/rendered", { request: { headers: { "x-proxy": "1" } } });
      }
    }
    const routes = await buildRoutes({
      routes: { "/ping": () => Response.json("api") } as HttpRoutes,
      builtinRoutes: { "/openapi.json": () => Response.json({ openapi: "3.1.0" }) } as HttpRoutes,
      renderEnvRoutes: {
        "/*": (req) => Response.json({ url: req.url, proxy: req.headers.get("x-proxy") }),
      } as HttpRoutes,
      webProxyRunner: new WebProxyRunner([RewriteRenderProxy]),
    });

    expect(await (await (routes["/api/ping"] as RouteFn)(get("/api/ping"))).json()).toBe("api");
    expect(await (await (routes["/openapi.json"] as RouteFn)(get("/openapi.json"))).json()).toEqual({
      openapi: "3.1.0",
    });
    const renderResponse = await (routes["/*"] as (req: Request) => Response | Promise<Response>)(
      new Request("http://localhost/dashboard"),
    );
    expect(await renderResponse.json()).toEqual({ url: "http://localhost/rendered", proxy: "1" });
  });

  test("puts the headers a web proxy names on the page it lets through, and on no endpoint", async () => {
    class LangCookieProxy {
      static refName = "langCookieProxy";
      use(req: Request) {
        const headers = new Headers({ "Set-Cookie": "akan-lang=en; path=/", "X-Frame-Options": "DENY" });
        if (new URL(req.url).pathname === "/own") headers.set("Cache-Control", "private, no-cache");
        return AkanResponse.next({ response: { headers } });
      }
    }
    const page = (cacheControl: string) =>
      new Response("page", {
        headers: { "Cache-Control": cacheControl, "X-Frame-Options": "SAMEORIGIN", "Set-Cookie": "session=1" },
      });
    const fetched = await fetch("data:text/plain,fetched");
    const routes = await buildRoutes({
      routes: { "/ping": () => Response.json("api") } as HttpRoutes,
      renderEnvRoutes: {
        "/*": (req: Request) => {
          const { pathname } = new URL(req.url);
          if (pathname === "/fetched") return fetched;
          return page(pathname === "/failed" ? "no-store" : "public, max-age=60");
        },
      } as HttpRoutes,
      webProxyRunner: new WebProxyRunner([LangCookieProxy]),
    });
    const catchAll = routes["/*"] as RouteFn;

    const shared = await catchAll(get("/page"));
    expect(await shared.text()).toBe("page");
    expect(shared.headers.getSetCookie()).toEqual(["session=1", "akan-lang=en; path=/"]);
    expect(shared.headers.get("x-frame-options")).toBe("DENY");
    expect(shared.headers.get("cache-control")).toBe("private, no-store");
    expect((await catchAll(get("/own"))).headers.get("cache-control")).toBe("private, no-cache");
    expect((await catchAll(get("/failed"))).headers.get("cache-control")).toBe("no-store");
    const immutable = await catchAll(get("/fetched"));
    expect(await immutable.text()).toBe("fetched");
    expect(immutable.headers.getSetCookie()).toEqual(["akan-lang=en; path=/"]);
    expect((await (routes["/api/ping"] as RouteFn)(get("/api/ping"))).headers.has("set-cookie")).toBe(false);
  });

  test("lets a page know, as it is drawn, whether a web proxy leaves it to shared caches", async () => {
    class SharedPagesProxy {
      static refName = "sharedPagesProxy";
      use(req: Request) {
        const cacheControl = new URL(req.url).pathname === "/shared" ? "public, max-age=60" : "private";
        const response = { headers: { "Cache-Control": cacheControl } };
        return AkanResponse.rewrite("http://localhost/drawn", { response });
      }
    }
    const routes = await buildRoutes({
      renderEnvRoutes: {
        "/*": (req: Request) => Response.json(["private", null].map((own) => ProxiedAnswer.isPrivate(req, own))),
      } as HttpRoutes,
      webProxyRunner: new WebProxyRunner([SharedPagesProxy]),
    });
    const catchAll = routes["/*"] as RouteFn;

    expect(await (await catchAll(get("/shared"))).json()).toEqual([false, false]);
    expect(await (await catchAll(get("/own"))).json()).toEqual([true, true]);
  });

  test("answers a path under the API prefix that names no endpoint with a JSON 404, not the page", async () => {
    const routes = await buildRoutes({
      routes: { "/ping": () => Response.json("api") } as HttpRoutes,
      renderEnvRoutes: { "/*": () => new Response("<html>page</html>") } as HttpRoutes,
    });
    const catchAll = routes["/*"] as RouteFn;

    for (const path of ["/api/device/", "/api/device//revoke", "/api"]) {
      const answer = await catchAll(new Request(`http://localhost${path}`, { method: "POST" }));
      expect(answer.status).toBe(404);
      expect(answer.headers.get("content-type")).toContain("application/json");
      expect(await answer.json()).toMatchObject({ statusCode: 404, code: "routeNotFound" });
    }
    expect(await (await catchAll(get("/apiary"))).text()).toBe("<html>page</html>");
    expect(await (await catchAll(get("/ko/api/device"))).text()).toBe("<html>page</html>");
  });

  test("names its build as it refuses a call an older page may have been built with, and in no other refusal", async () => {
    const builtAt = spyOn(AppInfo, "builtAt").mockReturnValue(1_798_776_686_315);
    try {
      const routes = await buildRoutes({ renderEnvRoutes: { "/*": () => new Response("page") } as HttpRoutes });
      const answer = await (routes["/*"] as RouteFn)(get("/api/renamed"));
      expect(await answer.json()).toMatchObject({ code: "routeNotFound", builtAt: 1_798_776_686_315 });

      const frames: { key?: string; builtAt?: number }[] = [];
      const refuse = (name: string) => async () => {
        throw new Err("base.error.requiredArgument", { name });
      };
      const handlers = await buildWebsocketHandlers({
        wsRoutes: { widened: refuse("no"), unfilled: refuse("data.title") } as WebsocketRoutes,
      });
      const ws = fakeWs({}, (frame) => frames.push(JSON.parse(frame) as { key?: string }));
      for (const key of ["renamed", "widened", "unfilled"])
        await handlers.message?.(ws, JSON.stringify({ key, data: [] }));
      expect(frames.map((frame) => [frame.key, frame.builtAt])).toEqual([
        ["renamed", 1_798_776_686_315],
        ["widened", 1_798_776_686_315],
        ["unfilled", undefined],
      ]);
    } finally {
      builtAt.mockRestore();
      SignalFailure.builtAt = undefined;
    }
  });

  test("lets a web proxy answer a path under the API prefix before the JSON 404", async () => {
    class LegacyApiProxy {
      static refName = "legacyApiProxy";
      use(req: Request) {
        if (new URL(req.url).pathname.startsWith("/api/legacy/")) return Response.json({ legacy: true });
        return AkanResponse.next();
      }
    }
    const routes = await buildRoutes({
      renderEnvRoutes: { "/*": () => new Response("page") } as HttpRoutes,
      webProxyRunner: new WebProxyRunner([LegacyApiProxy]),
    });
    const catchAll = routes["/*"] as RouteFn;

    expect(await (await catchAll(get("/api/legacy/items"))).json()).toEqual({ legacy: true });
    expect((await catchAll(get("/api/missing"))).status).toBe(404);
  });

  test("answers a native shell's preflight on a signal path and labels the answer", async () => {
    type MethodRoutes = Partial<Record<string, RouteFn>>;
    const routes = await buildRoutes({
      routes: { "/user/me": { GET: () => Response.json({ id: "u1" }) } } as unknown as HttpRoutes,
    });
    const route = routes["/api/user/me"] as unknown as MethodRoutes;
    const origin = { origin: "app://localhost" };

    const preflight = await route.OPTIONS?.(new Request("http://localhost/api/user/me", { headers: origin }));
    expect(preflight?.status).toBe(204);
    expect(preflight?.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");

    const answer = await route.GET?.(new Request("http://localhost/api/user/me", { headers: origin }));
    expect(answer?.headers.get("access-control-allow-origin")).toBe("app://localhost");
    expect(await answer?.json()).toEqual({ id: "u1" });
  });

  test("keeps a route's own preflight and leaves builtin routes alone", async () => {
    type MethodRoutes = Partial<Record<string, RouteFn>>;
    const routes = await buildRoutes({
      routes: {
        "/custom": { POST: () => new Response("ok"), OPTIONS: () => new Response("own", { status: 200 }) },
      } as unknown as HttpRoutes,
      builtinRoutes: { "/mcp": { POST: () => new Response("mcp") } } as unknown as HttpRoutes,
    });
    const own = await (routes["/api/custom"] as unknown as MethodRoutes).OPTIONS?.(get("/api/custom"));
    expect(await own?.text()).toBe("own");
    expect((routes["/mcp"] as unknown as MethodRoutes).OPTIONS).toBeUndefined();
  });

  test("a host allowlist refuses every route, the socket upgrade and the preflight included, for a Host it does not name", async () => {
    type MethodRoutes = Partial<Record<string, RouteFn>>;
    const { HostAllowlist } = await import("./hostAllowlist");
    let upgrades = 0;
    const routes = await buildRoutes({
      routes: { "/user/me": { GET: () => Response.json({ id: "u1" }) } } as unknown as HttpRoutes,
      builtinRoutes: { "/_akan/app/health": () => new Response("up") } as HttpRoutes,
      upgradeAppWs: () => {
        upgrades++;
        return true;
      },
      hostAllowlist: new HostAllowlist(["127.0.0.1:52345"]),
    });
    const at = (path: string, host: string, headers: Record<string, string> = {}) =>
      new Request(`http://127.0.0.1:52345${path}`, { headers: { host, ...headers } });
    const endpoint = routes["/api/user/me"] as unknown as MethodRoutes;
    const rebound = "attacker.example:52345";

    expect((await endpoint.GET?.(at("/api/user/me", rebound)))?.status).toBe(403);
    expect((await endpoint.OPTIONS?.(at("/api/user/me", rebound, { origin: "app://localhost" })))?.status).toBe(403);
    expect((await (routes["/_akan/app/health"] as RouteFn)(at("/_akan/app/health", rebound))).status).toBe(403);
    expect((await (routes["/api/ws"] as RouteFn)(at("/api/ws", rebound)))?.status).toBe(403);
    expect(upgrades).toBe(0);
    expect((await endpoint.GET?.(at("/api/user/me", rebound, { "x-forwarded-host": "127.0.0.1:52345" })))?.status).toBe(
      403,
    );

    expect(await (await endpoint.GET?.(at("/api/user/me", "127.0.0.1:52345")))?.json()).toEqual({ id: "u1" });
    expect(
      await (await (routes["/_akan/app/health"] as RouteFn)(at("/_akan/app/health", "127.0.0.1:52345"))).text(),
    ).toBe("up");
    await (routes["/api/ws"] as RouteFn)(at("/api/ws", "127.0.0.1:52345"));
    expect(upgrades).toBe(1);
  });

  test("the socket upgrade refuses a cross-site Origin and admits same-site, native shell and Origin-less callers", async () => {
    const upgraded: string[] = [];
    const routes = await buildRoutes({
      upgradeAppWs: (req) => {
        upgraded.push(req.headers.get("origin") ?? "none");
        return true;
      },
    });
    const open = (origin?: string, headers: Record<string, string> = {}) =>
      (routes["/api/ws"] as RouteFn)(
        new Request("http://127.0.0.1:52345/api/ws", {
          headers: { host: "127.0.0.1:52345", ...(origin ? { origin } : {}), ...headers },
        }),
      );
    const warn = CrossSiteGuard.logger.warn;
    CrossSiteGuard.logger.warn = () => undefined;
    try {
      expect((await open("https://evil.example"))?.status).toBe(403);
      expect((await open("null"))?.status).toBe(403);
      expect(upgraded).toEqual([]);

      for (const origin of ["http://127.0.0.1:52345", ...CrossSiteGuard.nativeOrigins]) {
        expect(await open(origin)).toBeUndefined();
      }
      expect(await open()).toBeUndefined();
      expect((await open("https://app.example.com", { "x-forwarded-host": "app.example.com" }))?.status).toBe(403);
      SignalContext.setHttpPeerResolver(() => null);
      expect(await open("https://app.example.com", { "x-forwarded-host": "app.example.com" })).toBeUndefined();
      expect(upgraded).toEqual([
        "http://127.0.0.1:52345",
        ...CrossSiteGuard.nativeOrigins,
        "none",
        "https://app.example.com",
      ]);
    } finally {
      CrossSiteGuard.logger.warn = warn;
      SignalContext.setHttpPeerResolver(null);
    }
  });

  test("the socket path answers a request that never asked to upgrade 426, and keeps 500 for a refused handshake", async () => {
    const routes = await buildRoutes({ upgradeAppWs: () => false });
    const open = (headers: Record<string, string> = {}) =>
      (routes["/api/ws"] as RouteFn)(new Request("http://localhost/api/ws", { headers }));

    const plain = await open();
    expect(plain?.status).toBe(426);
    expect(plain?.headers.get("upgrade")).toBe("websocket");
    expect(plain?.headers.get("connection")).toBe("Upgrade");
    expect((await open({ upgrade: "h2c" }))?.status).toBe(426);
    expect((await open({ upgrade: "WebSocket", connection: "Upgrade" }))?.status).toBe(500);
  });

  test("gives every request an id of its own on its answer, and takes one over only from the gateway's hop", async () => {
    const inbound = "0af7651916cd43dd8448eb211c80319c";
    const traceparent = `00-${inbound}-b7ad6b7169203331-01`;
    const { HostAllowlist } = await import("./hostAllowlist");
    const seen: (string | undefined)[] = [];
    const page = () => {
      seen.push(RequestTrace.current()?.traceId);
      return new Response("page");
    };
    const routes = await buildRoutes({
      routes: { "/ping": () => new Response("api") } as HttpRoutes,
      builtinRoutes: { "/mcp": { POST: () => new Response("mcp") } } as unknown as HttpRoutes,
      renderEnvRoutes: { "/*": page } as HttpRoutes,
      hostAllowlist: new HostAllowlist(["app.example.com"]),
    });
    const idOf = async (headers: Record<string, string>) =>
      (
        await (routes["/*"] as RouteFn)(
          new Request("http://app.example.com/", { headers: { host: "app.example.com", ...headers } }),
        )
      ).headers.get("x-request-id");

    try {
      const minted = await idOf({});
      SignalContext.setHttpPeerResolver(() => ({ address: "203.0.113.9", port: 50_000 }));
      const forgedTraceparent = await idOf({ traceparent });
      const forgedRequestId = await idOf({ "x-request-id": inbound });
      SignalContext.setHttpPeerResolver(() => ({ address: "10.0.0.2", port: 50_000 }));
      const viaPrivateProxy = await idOf({ traceparent });
      SignalContext.setHttpPeerResolver(() => ({ address: "127.0.0.1", port: 50_000 }));
      const fromLoopback = await idOf({ "x-request-id": inbound });
      SignalContext.setHttpPeerResolver(() => null);
      const fromGateway = await idOf({ traceparent, "x-request-id": "f".repeat(32) });
      const malformed = await idOf({ "x-request-id": "0af7651916cd43dd8448eb211c80319c0" });
      const refused = await (routes["/*"] as RouteFn)(
        new Request("http://evil.example/", { headers: { traceparent } }),
      );
      const api = await (routes["/api/ping"] as RouteFn)(
        new Request("http://app.example.com/api/ping", { headers: { host: "app.example.com" } }),
      );
      const mcp = await (routes["/mcp"] as { POST: RouteFn }).POST(
        new Request("http://app.example.com/mcp", { method: "POST", headers: { host: "app.example.com" } }),
      );

      const own = [minted, forgedTraceparent, forgedRequestId, viaPrivateProxy, fromLoopback, malformed];
      for (const id of own) {
        expect(id).toMatch(/^[0-9a-f]{32}$/);
        expect(id).not.toBe(inbound);
      }
      expect(new Set(own).size).toBe(6);
      expect(fromGateway).toBe(inbound);
      expect(seen).toEqual([...own.slice(0, 5), inbound, malformed] as string[]);
      expect(refused.status).toBe(403);
      expect(refused.headers.get("x-request-id")).toBe(inbound);
      expect([await api.text(), api.headers.get("x-request-id")]).toEqual([
        "api",
        expect.stringMatching(/^[0-9a-f]{32}$/),
      ]);
      expect([await mcp.text(), mcp.headers.get("x-request-id")]).toEqual([
        "mcp",
        expect.stringMatching(/^[0-9a-f]{32}$/),
      ]);
      expect(RequestTrace.current()).toBeUndefined();
    } finally {
      SignalContext.setHttpPeerResolver(null);
    }
  });
});

describe("ApiRouter.buildWebsocketHandlers", () => {
  test("dispatches app websocket messages and returns route errors", async () => {
    const sent: string[] = [];
    const loggerErrors: string[] = [];
    const loggerWarns: string[] = [];
    const ws = fakeWs({}, (message) => sent.push(message));
    const handlers = await buildWebsocketHandlers({
      wsRoutes: {
        echo: async (_ws, data, event) => ({ event, data }),
        broken: async () => {
          throw new Error("SQLITE_ERROR: no such column: item.secret");
        },
      } as WebsocketRoutes,
      logger: {
        error: (message: string) => loggerErrors.push(message),
        warn: (message: string) => loggerWarns.push(message),
      } as never,
    });

    await handlers.message?.(ws, JSON.stringify({ key: "echo", data: ["hello"] }));
    const originalConsoleError = console.error;
    console.error = () => undefined;
    try {
      await handlers.message?.(ws, JSON.stringify({ key: "missing", data: [] }));
      await handlers.message?.(ws, JSON.stringify({ key: "broken", data: [] }));
    } finally {
      console.error = originalConsoleError;
    }

    expect(JSON.parse(sent[0] ?? "{}")).toEqual({ event: "message", data: ["hello"] });
    expect(JSON.parse(sent[1] ?? "{}")).toMatchObject({
      error: 'WebSocket route "missing" is not registered',
      statusCode: 404,
      code: "routeNotFound",
      key: "missing",
    });
    expect(loggerWarns).toEqual(['WebSocket route "missing" is not registered']);
    expect(JSON.parse(sent[2] ?? "{}")).toMatchObject({ statusCode: 500, key: "broken" });
    expect(loggerErrors).toHaveLength(1);
    expect(loggerErrors[0]).toContain("SQLITE_ERROR: no such column: item.secret");
  });

  test("runs every frame of a socket under its handshake's id, each as a span of its own, and names it on a refusal", async () => {
    const { AppWsData } = await import("./appWsData");
    const { SignalTrace } = await import("../../signal/trace");
    const upgraded: AppWsDataType[] = [];
    const routes = await buildRoutes({ upgradeAppWs: (_req, data) => upgraded.push(data) > 0 });
    const open = (headers: Record<string, string>) =>
      (routes["/api/ws"] as RouteFn)(new Request("http://localhost/api/ws", { headers }));
    SignalContext.setHttpPeerResolver(() => ({ address: "203.0.113.9", port: 50_000 }));
    try {
      await open({ "x-request-id": "0af7651916cd43dd8448eb211c80319c" });
      await open({});
    } finally {
      SignalContext.setHttpPeerResolver(null);
    }
    const [first, second] = upgraded.map((data) => data.trace);
    const sent: string[] = [];
    const frames: { traceId?: string; spanId?: string; parent?: string | null }[] = [];
    const handlers = await buildWebsocketHandlers({
      wsRoutes: {
        echo: async () => {
          const trace = SignalTrace.create("echo", "message", "websocket");
          frames.push({ traceId: trace?.traceId, spanId: trace?.spanId, parent: trace?.parentSpanId });
          return { ok: true };
        },
      } as WebsocketRoutes,
    });
    const frame = async (data: unknown, key: string) =>
      await handlers.message?.(
        fakeWs(data, (message) => sent.push(message)),
        JSON.stringify({ key, data: [] }),
      );

    await frame(upgraded[0], "echo");
    await frame(upgraded[0], "echo");
    await frame(upgraded[1], "echo");
    await frame(upgraded[0], "missing");
    await frame(AppWsData.fromRequest(new Request("http://localhost/api/ws")), "missing");

    expect(first?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(first?.traceId).not.toBe("0af7651916cd43dd8448eb211c80319c");
    expect(first?.link).toBe("0af7651916cd43dd8448eb211c80319c");
    expect(second?.traceId).not.toBe(first?.traceId);
    expect(frames.map((seen) => seen.traceId)).toEqual([first?.traceId, first?.traceId, second?.traceId]);
    expect(frames.map((seen) => seen.parent)).toEqual([first?.spanId, first?.spanId, second?.spanId] as string[]);
    expect(frames[0]?.spanId).not.toBe(frames[1]?.spanId);
    expect(JSON.parse(sent[3] ?? "{}")).toMatchObject({ statusCode: 404, key: "missing", traceId: first?.traceId });
    expect(JSON.parse(sent[4] ?? "{}")).not.toHaveProperty("traceId");
    expect(RequestTrace.current()).toBeUndefined();
  });

  test("hands a message frame's bytes to its route in the arg they were sent as", async () => {
    const sent: string[] = [];
    const seen: unknown[][] = [];
    const handlers = await buildWebsocketHandlers({
      wsRoutes: {
        sendChunk: async (_ws: unknown, data: unknown[]) => {
          seen.push(data);
          return { type: "msg", key: "sendChunk", data: "ok" };
        },
      } as unknown as WebsocketRoutes,
    });
    const frame = websocketBinaryMessageContract.encode({
      key: "sendChunk",
      data: ["a.bin", new Uint8Array([1, 2, 3])],
    });

    await handlers.message?.(
      fakeWs({}, (message) => sent.push(message)),
      Buffer.from(frame ?? []) as never,
    );

    expect(seen[0]?.[0]).toBe("a.bin");
    expect([...((seen[0]?.[1] ?? []) as Uint8Array)]).toEqual([1, 2, 3]);
    expect(JSON.parse(sent[0] ?? "{}")).toEqual({ type: "msg", key: "sendChunk", data: "ok" });
  });

  test("answers a frame it cannot read 400 with its code, and only the reason outside development", async () => {
    const { SignalFailure } = await import("akanjs/signal");
    const sent: string[] = [];
    const loggerErrors: string[] = [];
    const ws = fakeWs({}, (message) => sent.push(message));
    const handlers = await buildWebsocketHandlers({
      logger: { error: (message: string) => loggerErrors.push(message), warn: () => undefined } as never,
    });
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    SignalFailure.reset();
    try {
      await handlers.message?.(ws, JSON.stringify({ data: [] }));
      await handlers.message?.(ws, new Uint8Array([1, 2]) as unknown as string);
      await handlers.message?.(ws, "{");
      await handlers.message?.(ws, "null");
      await handlers.message?.(ws, JSON.stringify({ key: { toString: 1 }, data: [] }));
      await handlers.message?.(ws, JSON.stringify({ key: "missing", data: [] }));
    } finally {
      process.env.NODE_ENV = previous;
      SignalFailure.reset();
    }

    const frames = sent.map((message) => JSON.parse(message) as Record<string, unknown>);
    expect(frames.map(({ error, statusCode, code }) => ({ error, statusCode, code }))).toEqual([
      { error: "Bad Request", statusCode: 400, code: "invalidMessage" },
      { error: "Bad Request", statusCode: 400, code: "invalidMessage" },
      { error: "Bad Request", statusCode: 400, code: "invalidMessage" },
      { error: "Bad Request", statusCode: 400, code: "invalidMessage" },
      { error: "Bad Request", statusCode: 400, code: "invalidMessage" },
      { error: "Not Found", statusCode: 404, code: "routeNotFound" },
    ]);
    expect(loggerErrors).toEqual([]);
  });

  test("logs a route name it lacks once, on one line and cut short, and only so many names", async () => {
    const warned: string[] = [];
    const ws = fakeWs({}, () => undefined);
    const handlers = await buildWebsocketHandlers({
      logger: { error: () => undefined, warn: (message: string) => warned.push(message) } as never,
    });
    const ask = async (key: string) => await handlers.message?.(ws, JSON.stringify({ key, data: [] }));

    await ask("renamedList");
    await ask("renamedList");
    await ask("two\nlines");
    await ask("x".repeat(100_000));
    expect(warned).toEqual([
      'WebSocket route "renamedList" is not registered',
      'WebSocket route "two\\nlines" is not registered',
      `WebSocket route "${"x".repeat(100)}" is not registered`,
    ]);

    const { unknownNamesLogged } = await loadApiRouter();
    for (let n = 0; n < unknownNamesLogged * 2; n++) await ask(`name ${n}`);
    expect(warned).toHaveLength(unknownNamesLogged);
  });

  test("names a refused subscribe's room and token on its error frame, as the client sent them", async () => {
    const sent: string[] = [];
    const ws = fakeWs({}, (message) => sent.push(message));
    const handlers = await buildWebsocketHandlers({
      wsRoutes: {
        feed: async () => {
          throw new LiveRoomLimitError("socket", 256);
        },
      } as WebsocketRoutes,
      logger: { error: () => undefined, warn: () => undefined } as never,
    });

    await handlers.message?.(ws, JSON.stringify({ key: "feed", data: ["news"], subscribe: true, token: 7 }));
    await handlers.message?.(ws, JSON.stringify({ key: "feed", data: ["news"] }));

    expect(JSON.parse(sent[0] ?? "{}")).toMatchObject({
      error: "base.error.liveRoomLimit",
      code: "liveRoomLimit",
      statusCode: 429,
      data: { limit: 256, per: "socket" },
      key: "feed",
      requestRoomId: websocketRoomContract.idOf("feed", ["news"]),
      token: 7,
    });
    expect(JSON.parse(sent[1] ?? "{}")).not.toHaveProperty("requestRoomId");
  });

  test("answers a missing document over the socket as a 404 frame with its key, and logs no crash", async () => {
    const { NoDocumentError } = await import("akanjs/document");
    const sent: string[] = [];
    const loggerErrors: string[] = [];
    const ws = fakeWs({}, (message) => sent.push(message));
    const handlers = await buildWebsocketHandlers({
      wsRoutes: {
        item: async () => {
          throw new NoDocumentError("No Document (item): 507f1f77bcf86cd799439011");
        },
      } as WebsocketRoutes,
      logger: { error: (message: string) => loggerErrors.push(message), warn: () => undefined } as never,
    });

    await handlers.message?.(ws, JSON.stringify({ key: "item", data: [] }));

    const frame = JSON.parse(sent[0] ?? "{}") as Record<string, unknown>;
    expect(Object.keys(frame).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "error",
      "key",
      "statusCode",
      "timestamp",
    ]);
    expect(frame).toMatchObject({ error: "base.error.documentNotFound", statusCode: 404, key: "item" });
    expect(loggerErrors).toEqual([]);
  });

  test("keeps HMR websocket traffic separate from app signal routes", async () => {
    const sent: string[] = [];
    let attached = false;
    let detached = false;
    const ws = fakeWs({ kind: "akan-hmr" }, (message) => sent.push(message));
    const handlers = await buildWebsocketHandlers({
      wsRoutes: {
        hmrShouldNotRun: () => {
          throw new Error("should not run");
        },
      } as WebsocketRoutes,
      hmrHub: {
        attach: () => {
          attached = true;
        },
        detach: () => {
          detached = true;
        },
      } as never,
      hmrState: { state: { buildId: 7, cssAssets: {}, dictionaryStamp: "/_akan/dict/en-a.js" }, hmrRuntime: "r1" },
    });

    handlers.open?.(ws);
    await handlers.message?.(ws, JSON.stringify({ key: "hmrShouldNotRun" }));
    handlers.close?.(ws, 1000, "");

    expect(attached).toBe(true);
    expect(detached).toBe(true);
    expect(JSON.parse(sent[0] ?? "{}")).toEqual({
      type: "hello",
      buildId: 7,
      cssAssets: {},
      dictionaryStamp: "/_akan/dict/en-a.js",
      hmrRuntime: "r1",
      startedAt: performance.timeOrigin,
    });
    expect(sent).toHaveLength(1);
  });

  test("a tab is greeted once the server runs the replayed build, and one that left meanwhile is not", async () => {
    const replay = Promise.withResolvers<void>();
    const attached: string[] = [];
    const sent: string[] = [];
    const state = { buildId: 0 };
    const tab = (name: string, readyState: number) =>
      Object.assign(
        fakeWs({ kind: "akan-hmr", name }, (message) => sent.push(`${name}:${JSON.parse(message).buildId}`)),
        { readyState },
      );
    const handlers = await buildWebsocketHandlers({
      hmrHub: { attach: (ws: { data: { name: string } }) => attached.push(ws.data.name) } as never,
      hmrState: { state, replay: () => replay.promise },
    });

    handlers.open?.(tab("open", WebSocket.OPEN));
    handlers.open?.(tab("left", WebSocket.CLOSED));
    await Bun.sleep(0);
    expect([attached, sent]).toEqual([[], []]);

    state.buildId = 8;
    replay.resolve();
    await Bun.sleep(0);
    expect([attached, sent]).toEqual([["open"], ["open:8"]]);
  });
});

describe("ApiRouter websocket authentication", () => {
  test("hands the handshake credential to the upgrade instead of dropping it", async () => {
    const upgraded: AppWsDataType[] = [];
    const routes = await buildRoutes({
      upgradeAppWs: (_req, data) => {
        upgraded.push(data);
        return true;
      },
    });

    const upgrade = routes["/api/ws"] as (req: Request) => Response | undefined;
    const response = upgrade(
      new Request("http://localhost/api/ws", {
        headers: { authorization: "Bearer handshake-token", cookie: "jwt=cookie-token" },
      }),
    );

    expect(response).toBeUndefined();
    expect(upgraded).toHaveLength(1);
    expect(upgraded[0]?.headers.get("authorization")).toBe("Bearer handshake-token");
    expect(upgraded[0]?.jar.read("jwt").value).toBe("cookie-token");
  });

  test("applies an auth frame before the frames queued behind it and acks the revoked rooms", async () => {
    const { AppWsData } = await import("./appWsData");
    const { websocketAuthContract } = await import("akanjs/common");
    const sent: string[] = [];
    const seenCredentials: (string | null)[] = [];
    const ws = fakeWs(AppWsData.fromRequest(new Request("http://localhost/api/ws")), (message) => sent.push(message));
    const handlers = await buildWebsocketHandlers({
      wsRoutes: {
        room: (socket: Bun.ServerWebSocket<unknown>) => {
          seenCredentials.push(AppWsData.of(socket).headers.get("authorization"));
          return { ok: true };
        },
      } as unknown as WebsocketRoutes,
    });

    const auth = handlers.message?.(ws, JSON.stringify(websocketAuthContract.makeRequest("signed-in-token")));
    const subscribe = handlers.message?.(ws, JSON.stringify({ key: "room", data: [], subscribe: true }));
    await Promise.all([auth, subscribe]);

    expect(seenCredentials).toEqual(["Bearer signed-in-token"]);
    expect(JSON.parse(sent[0] ?? "{}")).toEqual({ type: "auth", revokedRooms: [] });
    expect(AppWsData.of(ws).account).toBeUndefined();
  });

  test("closes a socket at the expiry of the credential an auth frame swapped in, timed again by the next one", async () => {
    const { AppWsData } = await import("./appWsData");
    const { websocketAuthContract, websocketCredentialContract } = await import("akanjs/common");
    const jwtExpiringIn = (ms: number) =>
      `header.${Buffer.from(JSON.stringify({ exp: (Date.now() + ms) / 1000 })).toString("base64url")}.signature`;
    const socket = () => {
      const closes: number[] = [];
      const ws = Object.assign(fakeWs(AppWsData.fromRequest(new Request("http://localhost/api/ws"))), {
        close: (code: number) => closes.push(code),
      });
      return { ws, closes };
    };
    const handlers = await buildWebsocketHandlers({});
    const auth = (ws: Bun.ServerWebSocket<{ kind?: string }>, jwt: string | null) =>
      handlers.message?.(ws, JSON.stringify(websocketAuthContract.makeRequest(jwt)));

    const expiring = socket();
    const renewed = socket();
    const signedOut = socket();
    await Promise.all([expiring, renewed, signedOut].map(({ ws }) => auth(ws, jwtExpiringIn(500))));
    await auth(renewed.ws, jwtExpiringIn(60_000));
    await auth(signedOut.ws, null);
    await until(() => expiring.closes.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(expiring.closes).toEqual([websocketCredentialContract.expiredCode]);
    expect([...renewed.closes, ...signedOut.closes]).toEqual([]);
    await auth(renewed.ws, null);
  });

  test("answers a heartbeat frame instead of rejecting it as an unregistered route", async () => {
    const { AppWsData } = await import("./appWsData");
    const { websocketHeartbeatContract } = await import("akanjs/common");
    const sent: string[] = [];
    const ws = fakeWs(AppWsData.fromRequest(new Request("http://localhost/api/ws")), (message) => sent.push(message));
    const handlers = await buildWebsocketHandlers({});

    await handlers.message?.(ws, JSON.stringify(websocketHeartbeatContract.makeRequest()));

    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0] ?? "{}")).toEqual({ type: "pong" });
  });

  test("signing out over the socket clears the credential it was upgraded with", async () => {
    const { AppWsData } = await import("./appWsData");
    const { websocketAuthContract } = await import("akanjs/common");
    const ws = fakeWs(
      AppWsData.fromRequest(new Request("http://localhost/api/ws", { headers: { cookie: "jwt=cookie-token" } })),
    );
    AppWsData.of(ws).account = { role: "user" };
    const handlers = await buildWebsocketHandlers({});

    await handlers.message?.(ws, JSON.stringify(websocketAuthContract.makeRequest(null)));

    expect(AppWsData.of(ws).jar.has("jwt")).toBe(false);
    expect(AppWsData.of(ws).account).toBeUndefined();
  });
});

describe("ApiRouter session cookie sweep", () => {
  type MethodRoutes = Partial<Record<string, RouteFn>>;
  // The session cookie itself is `__Host-` here, which no deletion can reach, so a library's watched name stands in.
  const watched = "refresh:test";
  SessionCookies.watch(watched);
  const duplicated = `${watched}=planted-copy; theme=dark; ${watched}=own-copy`;
  const sweepAt = (...paths: string[]) =>
    ["app.example.com", "example.com"].flatMap((domain) =>
      paths.flatMap((path) => {
        const deletion = `${watched}=; Domain=${domain}; Path=${path}; Max-Age=0; Secure; SameSite=Lax`;
        return [deletion, `${deletion}; Partitioned`];
      }),
    );
  const warnings: LogRecord[] = [];
  const removeSink = Logger.addSink(
    ({ record }) => {
      if (record.name === "SessionCookies") warnings.push(record);
    },
    { minLevel: "warn" },
  );
  afterEach(() => {
    warnings.length = 0;
    SignalContext.setHttpPeerResolver(null);
  });
  afterAll(() => removeSink());

  test("answers a duplicated session cookie with parent-domain deletions and one warning that names no value", async () => {
    const seen: (string | null)[] = [];
    const routes = await buildRoutes({
      routes: {
        "/user/me": {
          GET: (req: Request) => {
            seen.push(req.headers.get("cookie"));
            return Response.json({ id: null });
          },
        },
      } as unknown as HttpRoutes,
    });

    const answer = await (routes["/api/user/me"] as unknown as MethodRoutes).GET?.(
      new Request("http://app.example.com/api/user/me", { headers: { cookie: duplicated } }),
    );

    expect(seen).toEqual([duplicated]);
    expect(answer?.headers.getSetCookie()).toEqual(
      sweepAt("/", "/api", "/api/", "/api/user", "/api/user/", "/api/user/me"),
    );
    expect(answer?.headers.getSetCookie().every((cookie) => cookie.includes("; Domain="))).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.attrs).toEqual({ name: watched, count: 2, host: "app.example.com" });
    expect(JSON.stringify(warnings)).not.toContain("copy");
  });

  test("reports a duplicated `__Host-` session cookie but sends no deletion, which the browser would refuse", async () => {
    const routes = await buildRoutes({ renderEnvRoutes: { "/*": () => new Response("page") } as HttpRoutes });

    const answer = await (routes["/*"] as RouteFn)(
      new Request("http://app.example.com/", { headers: { cookie: "__Host-jwt:test=a; __Host-jwt:test=b" } }),
    );

    expect(answer.headers.getSetCookie()).toEqual([]);
    expect(warnings.map((record) => record.attrs?.name)).toEqual(["__Host-jwt:test"]);
  });

  test("sweeps under the Host header, and under a forwarded host only from a trusted hop", async () => {
    const routes = await buildRoutes({ renderEnvRoutes: { "/*": () => new Response("page") } as HttpRoutes });
    const render = (headers: Record<string, string>) =>
      (routes["/*"] as RouteFn)(new Request("http://10.0.0.5/", { headers: { cookie: duplicated, ...headers } }));

    const byHost = await render({ host: "app.example.com", "x-forwarded-host": "evil.example.net" });
    const byAddress = await render({ "x-forwarded-host": "app.example.com" });
    SignalContext.setHttpPeerResolver(() => ({ address: "203.0.113.9", port: 50_000 }));
    const fromStranger = await render({ host: "10.0.0.5", "x-forwarded-host": "app.example.com" });
    SignalContext.setHttpPeerResolver(() => null);
    const fromGateway = await render({ host: "akan-child", "x-forwarded-host": "app.example.com" });

    expect(byHost.headers.getSetCookie()).toEqual(sweepAt("/"));
    expect(byAddress.headers.getSetCookie()).toEqual([]);
    expect(fromStranger.headers.getSetCookie()).toEqual([]);
    expect(fromGateway.headers.getSetCookie()).toEqual(sweepAt("/"));
    expect(warnings.map((record) => record.attrs?.host)).toEqual([
      "app.example.com",
      "10.0.0.5",
      "10.0.0.5",
      "app.example.com",
    ]);
  });

  test("drops a forwarded host, scheme and port only a trusted hop may send, before any route reads them", async () => {
    const names = ["x-forwarded-host", "x-forwarded-proto", "x-forwarded-port"];
    const seen: (string | null)[][] = [];
    const routes = await buildRoutes({
      renderEnvRoutes: {
        "/*": (req: Request) => {
          seen.push(names.map((name) => req.headers.get(name)));
          return new Response("page");
        },
      } as unknown as HttpRoutes,
    });
    const forwarded = {
      "x-forwarded-host": "app.example.com",
      "x-forwarded-proto": "https",
      "x-forwarded-port": "443",
    };
    const render = () => (routes["/*"] as RouteFn)(new Request("http://10.0.0.5/", { headers: forwarded }));

    await render();
    SignalContext.setHttpPeerResolver(() => ({ address: "203.0.113.9", port: 50_000 }));
    await render();
    SignalContext.setHttpPeerResolver(() => ({ address: "10.0.0.2", port: 50_000 }));
    await render();
    SignalContext.setHttpPeerResolver(() => null);
    await render();

    const dropped = [null, null, null];
    const kept = ["app.example.com", "https", "443"];
    expect(seen).toEqual([dropped, dropped, kept, kept]);
  });

  test("answers a host no browser could address with no sweep and a cut-down warning", async () => {
    const routes = await buildRoutes({ renderEnvRoutes: { "/*": () => new Response("page") } as HttpRoutes });
    const host = `${"a.".repeat(1000)}example.com`;
    SignalContext.setHttpPeerResolver(() => null);

    const answer = await (routes["/*"] as RouteFn)(
      new Request("http://app.example.com/a/b/c/d/e/f/g/h/i/j/k", {
        headers: { cookie: duplicated, "x-forwarded-host": host },
      }),
    );

    expect(answer.headers.getSetCookie()).toEqual([]);
    expect(warnings.map((record) => record.attrs?.host)).toEqual([host.slice(0, 100)]);
  });

  test("copies a response whose headers refuse a write, and keeps its body streaming", async () => {
    class LockedHeaders extends Headers {
      override append(): void {
        throw new TypeError("immutable");
      }
    }
    const routes = await buildRoutes({
      renderEnvRoutes: {
        "/*": () => {
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("streamed"));
              controller.close();
            },
          });
          const response = new Response(stream, { status: 202, headers: { "x-page": "1" } });
          Object.defineProperty(response, "headers", { value: new LockedHeaders(response.headers) });
          return response;
        },
      } as HttpRoutes,
    });

    const answer = await (routes["/*"] as RouteFn)(
      new Request("http://app.example.com/", { headers: { cookie: duplicated } }),
    );

    expect(answer.status).toBe(202);
    expect(answer.headers.get("x-page")).toBe("1");
    expect(answer.headers.getSetCookie()).toEqual(sweepAt("/"));
    expect(answer.body).toBeInstanceOf(ReadableStream);
    expect(await answer.text()).toBe("streamed");
  });

  test("leaves builtins, the socket upgrade and a jar without duplicates alone", async () => {
    const routes = await buildRoutes({
      routes: { "/ping": () => new Response("api") } as HttpRoutes,
      builtinRoutes: { "/mcp": { POST: () => new Response("mcp") } } as unknown as HttpRoutes,
      upgradeAppWs: () => true,
    });

    const mcp = await (routes["/mcp"] as unknown as MethodRoutes).POST?.(
      new Request("http://app.example.com/mcp", { method: "POST", headers: { cookie: duplicated } }),
    );
    const upgrade = (routes["/api/ws"] as (req: Request) => Response | undefined)(
      new Request("http://app.example.com/api/ws", { headers: { cookie: duplicated } }),
    );
    const single = await (routes["/api/ping"] as RouteFn)(
      new Request("http://app.example.com/api/ping", { headers: { cookie: "jwt:test=own; jwt:other=x; theme=a" } }),
    );

    expect(mcp?.headers.getSetCookie()).toEqual([]);
    expect(upgrade).toBeUndefined();
    expect(single.headers.getSetCookie()).toEqual([]);
    expect(warnings).toEqual([]);
  });
});

describe("ApiRouter endpoint responses over a real socket", () => {
  test("opens a socket for a handshake and answers a plain GET on the same path 426", async () => {
    let server: Bun.Server<unknown> | undefined;
    const routes = await buildRoutes({ upgradeAppWs: (req, data) => server?.upgrade(req, { data }) ?? false });
    server = Bun.serve({ port: 0, routes: routes as never, websocket: { message: () => undefined } });
    try {
      const plain = await fetch(`http://localhost:${server.port}/api/ws`);
      expect(plain.status).toBe(426);
      expect(plain.headers.get("upgrade")).toBe("websocket");

      const socket = new WebSocket(`ws://localhost:${server.port}/api/ws`);
      const opened = await new Promise<boolean>((resolve) => {
        socket.addEventListener("open", () => resolve(true));
        socket.addEventListener("error", () => resolve(false));
      });
      socket.close();
      expect(opened).toBe(true);
    } finally {
      server.stop(true);
    }
  });

  test("answers a body over the request limit 413, declared or streamed, and leaves an upload to the ceiling", async () => {
    const { ServerLimits } = await import("./serverLimits");
    const bodyLimits = new ServerLimits({ AKAN_MAX_REQUEST_BODY: "1kb" });
    const echo = async (req: Request) => {
      try {
        return new Response(String((await req.text()).length));
      } catch {
        return new Response("handler failed", { status: 500 });
      }
    };
    const streamOf = (size: number) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (let sent = 0; sent < size; sent += 256) controller.enqueue(new Uint8Array(256).fill(97));
          controller.close();
        },
      });
    const serve = async (countChunkedBodies: boolean) =>
      Bun.serve({
        port: 0,
        routes: (await buildRoutes({
          routes: { "/echo": { POST: echo } } as HttpRoutes,
          bodyLimits,
          countChunkedBodies,
        })) as never,
      });
    const json = { "content-type": "application/json" };
    const server = await serve(true);
    const relayed = await serve(false);
    try {
      const url = `http://localhost:${server.port}/api/echo`;
      expect((await fetch(url, { method: "POST", headers: json, body: "a".repeat(2048) })).status).toBe(413);
      const streamed = await fetch(url, {
        method: "POST",
        headers: json,
        body: streamOf(2048),
        duplex: "half",
      } as never);
      expect(streamed.status).toBe(413);
      const small = await fetch(url, { method: "POST", headers: json, body: streamOf(512), duplex: "half" } as never);
      expect(await small.text()).toBe("512");
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(4096)]), "a.bin");
      expect((await fetch(url, { method: "POST", body: form })).status).toBe(200);
      const behindGateway = await fetch(`http://localhost:${relayed.port}/api/echo`, {
        method: "POST",
        headers: json,
        body: streamOf(2048),
        duplex: "half",
      } as never);
      expect(await behindGateway.text()).toBe("2048");
    } finally {
      server.stop(true);
      relayed.stop(true);
    }
  });

  test("answers a handler slower than the server's idle limit", async () => {
    const asked: PromiseWithResolvers<void>[] = [Promise.withResolvers(), Promise.withResolvers()];
    const bareClosed = Promise.withResolvers<void>();
    const slow = (idx: number) => async () => {
      asked[idx]?.resolve();
      await bareClosed.promise;
      return new Response("done");
    };
    const server = Bun.serve({
      port: 0,
      idleTimeout: 1,
      routes: (await buildRoutes({
        routes: { "/slow": { GET: slow(0) } } as HttpRoutes,
        renderEnvRoutes: { "/*": slow(1) } as HttpRoutes,
        idleTimeout: 1,
      })) as never,
    });
    const bare = Bun.serve({ port: 0, idleTimeout: 1, fetch: () => new Promise<Response>(() => undefined) });
    try {
      const answers = [
        fetch(`http://localhost:${server.port}/api/slow`),
        fetch(`http://localhost:${server.port}/en`),
      ].map(async (answer) => await (await answer).text());
      await Promise.all(asked.map(({ promise }) => promise));
      //? Bun closes this younger connection for its idle limit, so the two older ones are past theirs.
      await expect(fetch(bare.url)).rejects.toThrow();
      bareClosed.resolve();
      expect(await Promise.all(answers)).toEqual(["done", "done"]);
    } finally {
      server.stop(true);
      bare.stop(true);
    }
  }, 20_000);

  test("compresses a signal endpoint's JSON, and leaves the decoded body identical", async () => {
    const payload = { rows: Array.from({ length: 200 }, (_, i) => ({ id: i, title: "repeated title" })) };
    const server = Bun.serve({
      port: 0,
      routes: (await buildRoutes({ routes: { "/rows": () => Response.json(payload) } as HttpRoutes })) as never,
    });

    const compressed = await fetch(`http://localhost:${server.port}/api/rows`, {
      headers: { "accept-encoding": "br" },
    });
    const plain = await fetch(`http://localhost:${server.port}/api/rows`, {
      headers: { "accept-encoding": "identity" },
    });

    expect(compressed.headers.get("content-encoding")).toBe("br");
    expect(plain.headers.get("content-encoding")).toBeNull();
    // Bun's fetch decodes the body but keeps the header, so this is the wire size against the decoded one.
    const wireBytes = Number(compressed.headers.get("content-length"));
    expect(wireBytes).toBeLessThan(JSON.stringify(payload).length / 10);
    expect(await compressed.json()).toEqual(payload);
    expect(await plain.json()).toEqual(payload);
    server.stop(true);
  });

  test("compresses a render route's HTML on the way out, and leaves it plain for a caller that takes no encoding", async () => {
    const html = `<!doctype html><html><body>${"<p>rendered</p>".repeat(500)}</body></html>`;
    const server = Bun.serve({
      port: 0,
      routes: (await buildRoutes({
        renderEnvRoutes: {
          "/*": () => new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } }),
        } as HttpRoutes,
      })) as never,
    });
    try {
      const wire = await fetch(`http://localhost:${server.port}/en`, {
        headers: { "accept-encoding": "br" },
        decompress: false,
      });
      const plain = await fetch(`http://localhost:${server.port}/en`, { headers: { "accept-encoding": "identity" } });

      expect(wire.headers.get("content-encoding")).toBe("br");
      const wireBytes = Buffer.from(await wire.arrayBuffer());
      expect(wireBytes.byteLength).toBeLessThan(html.length / 10);
      expect(brotliDecompressSync(wireBytes).toString()).toBe(html);
      expect(plain.headers.get("content-encoding")).toBeNull();
      expect(await plain.text()).toBe(html);
    } finally {
      server.stop(true);
    }
  });
});
