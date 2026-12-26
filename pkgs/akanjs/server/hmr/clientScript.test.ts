import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { buildHmrClientScript, HMR_CLIENT_SCRIPT } from "./clientScript";

const SYNC_NAVIGATION_SCRIPT = await buildHmrClientScript(true);

const createHmrHarness = ({
  selfOverrides = {},
  search = "",
  runTimers = false,
  onTimer,
  script = HMR_CLIENT_SCRIPT,
}: {
  selfOverrides?: Record<string, unknown>;
  search?: string;
  runTimers?: boolean;
  onTimer?: (callback: () => void, delay: number) => void;
  script?: string;
} = {}) => {
  const sockets: FakeWebSocket[] = [];
  const window = new Window({
    url: `http://localhost:3000/${search}`,
    settings: {
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      handleDisabledFileLoadingAsSuccess: true,
    },
  });
  const document = window.document;
  const warnings: unknown[][] = [];
  let reloadCount = 0;
  const location = {
    protocol: "http:",
    host: "localhost:3000",
    origin: "http://localhost:3000",
    href: "http://localhost:3000/",
    pathname: "/",
    search,
    reload: () => {
      reloadCount += 1;
    },
  };
  const windowListeners = new Map<string, ((event: unknown) => void)[]>();
  const self: Record<string, unknown> = {
    __AKAN_RSC_CLEAR_CACHE__: () => undefined,
    __AKAN_RSC_REFRESH__: () => Promise.resolve(),
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      windowListeners.set(type, [...(windowListeners.get(type) ?? []), listener]);
    },
    ...selfOverrides,
  };
  class FakeWebSocket {
    static readonly OPEN = 1;
    readonly listeners = new Map<string, ((event?: { data: string }) => void)[]>();
    readonly sent: string[] = [];
    readyState = FakeWebSocket.OPEN;

    constructor(readonly url: string) {
      sockets.push(this);
    }

    addEventListener(type: string, listener: (event?: { data: string }) => void): void {
      const listeners = this.listeners.get(type) ?? [];
      listeners.push(listener);
      this.listeners.set(type, listeners);
    }

    close(): void {
      for (const listener of this.listeners.get("close") ?? []) listener();
    }

    send(data: string): void {
      this.sent.push(data);
    }

    sendMessage(message: unknown): void {
      const event = { data: JSON.stringify(message) };
      for (const listener of this.listeners.get("message") ?? []) listener(event);
    }
  }

  const run = new Function(
    "self",
    "window",
    "CustomEvent",
    "location",
    "WebSocket",
    "document",
    "setTimeout",
    "clearTimeout",
    "requestAnimationFrame",
    "performance",
    "console",
    script,
  );
  run(
    self,
    window,
    window.CustomEvent,
    location,
    FakeWebSocket,
    document,
    (callback: () => void, delay: number) => {
      onTimer?.(callback, delay);
      if (runTimers) callback();
      return 1;
    },
    () => undefined,
    (callback: () => void) => callback(),
    { now: () => 0 },
    { debug: () => undefined, error: () => undefined, warn: (...args: unknown[]) => warnings.push(args) },
  );

  const overlay = () => document.querySelector(".__akan_hmr_overlay");
  const label = () => overlay()?.querySelector("[data-akan-hmr-label]")?.textContent;
  const detail = () => overlay()?.querySelector("[data-akan-hmr-detail]")?.textContent;

  return {
    ws: sockets[0],
    sockets,
    self,
    window,
    document,
    warnings,
    dispatch: (type: string, event: unknown) => {
      for (const listener of windowListeners.get(type) ?? []) listener(event);
    },
    overlay,
    status: () => overlay()?.getAttribute("data-status"),
    label,
    detail,
    get reloadCount() {
      return reloadCount;
    },
  };
};

describe("HMR_CLIENT_SCRIPT", () => {
  test("installs once per page, and connects to the SSR socket", () => {
    const hmr = createHmrHarness();
    expect(hmr.ws.url).toBe("ws://localhost:3000/_akan/hmr");
    expect(hmr.self.__AKAN_HMR_INSTALLED__).toBe(true);
    expect(typeof hmr.self.__AKAN_DEV_SYNC_NAVIGATION__).toBe("function");
    expect(createHmrHarness({ selfOverrides: { __AKAN_HMR_INSTALLED__: true } }).sockets).toEqual([]);
  });

  test("routes incremental refresh messages without forcing a document reload", async () => {
    const hot: unknown[] = [];
    const refreshed: unknown[] = [];
    const hmr = createHmrHarness({
      selfOverrides: {
        __akan: { generation: 1, hot: (message: unknown) => hot.push(message) },
        __AKAN_RSC_REFRESH__: (input: unknown) => {
          refreshed.push(input);
          return Promise.resolve();
        },
      },
      runTimers: true,
    });
    const update = { type: "ssr-update", generation: 2, url: "/_akan/ssr-dev/patch-2.js" };
    hmr.ws.sendMessage(update);
    hmr.ws.sendMessage({ type: "client-refresh", buildId: 3 });
    hmr.ws.sendMessage({ type: "rsc-refresh", buildId: 3, generation: 2 });
    for (let tick = 0; tick < 5; tick++) await Promise.resolve();
    expect(hot).toEqual([update]);
    expect(refreshed).toEqual([{ buildId: 3 }]);
    expect(hmr.self.__AKAN_HMR_TRACES__).toEqual([
      expect.objectContaining({ kind: "ssr", generation: 2, appliedAt: null }),
      expect.objectContaining({ kind: "rsc-refresh", generation: 2 }),
    ]);
    expect(hmr.reloadCount).toBe(0);
  });

  test("queues React Refresh registrations made before the runtime loads, then hands them to it", async () => {
    const hmr = createHmrHarness();
    const register = hmr.self.$RefreshReg$ as (type: unknown, id: string) => void;
    const signature = hmr.self.$RefreshSig$ as () => (type: unknown) => unknown;
    const Page = () => null;
    expect(signature()(Page)).toBe(Page);
    register(Page, "app/page.tsx Page");
    for (let wait = 0; wait < 100 && !hmr.self.__AKAN_REACT_REFRESH_READY__; wait++) await Bun.sleep(5);
    const runtime = hmr.self.__AKAN_REACT_REFRESH_RUNTIME__ as { getFamilyByType(type: unknown): unknown };
    expect(runtime.getFamilyByType(Page)).toBeDefined();
    expect(hmr.self.$RefreshReg$).not.toBe(register);
    expect(hmr.warnings).toEqual([]);
  });

  test("a CSR page and the dev error page load no refresh runtime of their own", async () => {
    const csr = createHmrHarness({ selfOverrides: { __AKAN_HMR_CLIENT__: "csr" } });
    const systemPage = createHmrHarness({ selfOverrides: { __AKAN_HMR_SYSTEM_PAGE__: true } });
    await Bun.sleep(50);
    expect(csr.self.__AKAN_REACT_REFRESH_READY__).toBeUndefined();
    expect(systemPage.self.__AKAN_REACT_REFRESH_READY__).toBeUndefined();
  });

  test("keeps build failures visible until a recovered status arrives, then takes the badge away", () => {
    const timers: { callback: () => void; delay: number }[] = [];
    const hmr = createHmrHarness({ onTimer: (callback, delay) => timers.push({ callback, delay }) });
    const run = (delay: number) => {
      for (const timer of timers.splice(0)) if (timer.delay === delay) timer.callback();
    };
    hmr.ws.sendMessage({ type: "build-status", status: "error", generation: 3, phase: "pages", message: "x" });
    expect(hmr.status()).toBe("error");
    expect(hmr.overlay()?.getAttribute("data-show")).toBe("true");
    expect(hmr.document.querySelectorAll("style").length).toBe(1);

    hmr.ws.sendMessage({ type: "build-status", status: "ok", generation: 4, phase: "pages", files: 2 });
    expect(hmr.status()).toBe("ok");
    expect(hmr.label()).toBe("Build recovered");
    expect(hmr.detail()).toBe("generation 4 · 2 files");
    run(900);
    expect(hmr.overlay()?.getAttribute("data-show")).toBe("false");
    run(180);
    expect(hmr.overlay()).toBeNull();
  });

  test("swaps the stylesheet on a CSS update, dropping the SSR link and the CSR artifact's inline sheet", async () => {
    const hmr = createHmrHarness({ runTimers: true });
    hmr.document.head.innerHTML =
      '<link rel="stylesheet" href="/old.css" data-akan-css="active"><style data-akan-css="active">a{}</style>';
    hmr.ws.sendMessage({ type: "css-update", cssAssets: { "": { cssUrl: "/new.css", cssRelPath: "new.css" } } });
    await hmr.window.happyDOM.waitUntilComplete();
    expect([...hmr.document.querySelectorAll("[data-akan-css]")].map((node) => node.outerHTML)).toEqual([
      '<link rel="stylesheet" href="/new.css" data-akan-css="active">',
    ]);
    expect(hmr.reloadCount).toBe(0);

    const unmatched = createHmrHarness({ runTimers: true });
    unmatched.ws.sendMessage({ type: "css-update", cssAssets: {} });
    expect(unmatched.reloadCount).toBe(1);

    const elsewhere = createHmrHarness({ runTimers: true });
    elsewhere.ws.sendMessage({
      type: "css-update",
      cssAssets: { "": { cssUrl: "https://evil.test/x.css", cssRelPath: "x.css" } },
    });
    expect(elsewhere.document.querySelector("link[data-akan-css]")).toBeNull();
    expect(elsewhere.reloadCount).toBe(1);
  });

  test("sync navigation sends this tab's moves and replays another tab's, only when the server enables it", () => {
    const hmr = createHmrHarness({ script: SYNC_NAVIGATION_SCRIPT });
    const navigate = hmr.self.__AKAN_DEV_SYNC_NAVIGATION__ as (href: string, kind?: string) => void;
    navigate("/en/posts?page=2#top");
    const sent = hmr.ws.sent.map((frame) => JSON.parse(frame) as Record<string, unknown>);
    expect(sent).toEqual([
      { type: "sync-navigation", clientId: expect.any(String), href: "/en/posts?page=2#top", kind: "push" },
    ]);
    const replayed: unknown[] = [];
    hmr.window.addEventListener("akan:sync-navigation", (event) => {
      replayed.push((event as unknown as { detail: unknown }).detail);
    });
    hmr.ws.sendMessage({ type: "sync-navigation", clientId: sent[0]?.clientId, href: "/en/self" });
    hmr.ws.sendMessage({ type: "sync-navigation", clientId: "other", href: "/en/other", kind: "replace" });
    expect(replayed).toEqual([{ href: "/en/other", kind: "replace" }]);

    const disabled = createHmrHarness();
    (disabled.self.__AKAN_DEV_SYNC_NAVIGATION__ as (href: string) => void)("/en/posts");
    expect(disabled.ws.sent).toEqual([]);
  });

  test("tracks build failures by phase and clears only recovered phases", () => {
    const hmr = createHmrHarness();

    hmr.ws.sendMessage({
      type: "build-status",
      status: "error",
      generation: 10,
      phase: "pages",
      message: "Pages failed",
      files: 1,
    });
    hmr.ws.sendMessage({
      type: "build-status",
      status: "error",
      generation: 11,
      phase: "css",
      message: "CSS failed",
      files: 2,
    });

    expect(hmr.status()).toBe("error");
    expect(hmr.label()).toBe("Build failed: css, pages");
    expect(hmr.detail()).toContain("2 failed phases");
    expect(hmr.detail()).toContain("CSS failed");

    hmr.ws.sendMessage({ type: "build-status", status: "ok", generation: 12, phase: "css", files: 0 });

    expect(hmr.status()).toBe("error");
    expect(hmr.label()).toBe("Build failed: pages");
    expect(hmr.detail()).toContain("Pages failed");

    hmr.ws.sendMessage({ type: "build-status", status: "ok", generation: 10, phase: "pages", files: 0 });

    expect(hmr.status()).toBe("error");
    expect(hmr.label()).toBe("Build failed: pages");

    hmr.ws.sendMessage({ type: "build-status", status: "ok", generation: 11, phase: "pages", files: 0 });

    expect(hmr.status()).toBe("ok");
    expect(hmr.label()).toBe("Build recovered");
    expect(hmr.reloadCount).toBe(0);
  });

  test("a route built again at its failure's generation clears the overlay", () => {
    const hmr = createHmrHarness();
    hmr.ws.sendMessage({ type: "build-status", status: "error", generation: 4, phase: "route", message: "x" });
    expect(hmr.label()).toBe("Build failed: route");
    hmr.ws.sendMessage({ type: "build-status", status: "ok", generation: 4, phase: "route", files: 0 });
    expect(hmr.status()).toBe("ok");
  });

  test("a hello naming the phases failing now drops an error the tab holds for any other", () => {
    const hmr = createHmrHarness();
    for (const [phase, generation] of [
      ["route", 37],
      ["ssr", 5],
    ] as const)
      hmr.ws.sendMessage({ type: "build-status", status: "error", generation, phase, message: `${phase} failed` });
    expect(hmr.label()).toBe("Build failed: route, ssr");

    hmr.ws.sendMessage({ type: "hello", buildId: 1, failingPhases: ["ssr"] });
    expect(hmr.label()).toBe("Build failed: ssr");

    hmr.ws.sendMessage({ type: "hello", buildId: 1, failingPhases: [] });
    expect(hmr.status()).toBe("ok");
    expect(hmr.reloadCount).toBe(0);
  });

  test("keeps error label when an HMR overlay job finishes during a build error", async () => {
    const hmr = createHmrHarness();

    hmr.ws.sendMessage({
      type: "build-status",
      status: "error",
      generation: 10,
      phase: "pages",
      message: "Pages failed",
      files: 1,
    });
    hmr.ws.sendMessage({ type: "rsc-refresh", buildId: 1, generation: 10 });
    await Promise.resolve();
    await Promise.resolve();

    expect(hmr.status()).toBe("error");
    expect(hmr.label()).toBe("Build failed: pages");
    expect(hmr.detail()).toContain("Pages failed");
  });

  test("a CSR page connects as a CSR client and reloads when hello names another generation", () => {
    const hmr = createHmrHarness({
      selfOverrides: { __AKAN_HMR_CLIENT__: "csr", __AKAN_CSR_GENERATION__: 4 },
      runTimers: true,
    });

    expect(hmr.ws.url).toBe("ws://localhost:3000/_akan/hmr?client=csr");
    hmr.ws.sendMessage({ type: "hello", buildId: 1, csrGeneration: 4 });
    hmr.ws.sendMessage({ type: "hello", buildId: 2, csrGeneration: 4 });
    expect(hmr.reloadCount).toBe(0);

    hmr.ws.sendMessage({ type: "hello", buildId: 2, csrGeneration: 5 });
    expect(hmr.reloadCount).toBe(1);
  });

  test("a tab reloads when a restarted dev server runs another HMR runtime than the page", () => {
    const hmr = createHmrHarness({ selfOverrides: { __AKAN_HMR_RUNTIME__: "r1" }, runTimers: true });

    hmr.ws.sendMessage({ type: "hello", buildId: 1, hmrRuntime: "r1" });
    expect(hmr.reloadCount).toBe(0);

    hmr.ws.sendMessage({ type: "hello", buildId: 1, hmrRuntime: "r2" });
    expect(hmr.reloadCount).toBe(1);
  });

  test("a registry CSR page hands csr-update to its runtime, while an artifact page reloads", () => {
    const received: unknown[] = [];
    const registry = createHmrHarness({
      selfOverrides: {
        __AKAN_HMR_CLIENT__: "csr",
        __akan: { generation: 1, hot: (msg: unknown) => received.push(msg) },
      },
      runTimers: true,
    });
    const update = { type: "csr-update", generation: 2, url: "/_akan/csr-dev/patch-2.js" };
    registry.ws.sendMessage(update);
    expect(received).toEqual([update]);
    expect(registry.reloadCount).toBe(0);

    const artifact = createHmrHarness({ selfOverrides: { __AKAN_HMR_CLIENT__: "csr" }, runTimers: true });
    artifact.ws.sendMessage({ type: "csr-update", generation: 1_700_000_000_000, reload: true });
    expect(artifact.reloadCount).toBe(1);
  });

  test("an SSR tab catches up on reconnect when its registry is behind, and reloads onto another epoch", () => {
    const registry = (generation: number, target = generation) => {
      const caughtUp: [number, string][] = [];
      return {
        generation,
        caughtUp,
        hot: () => undefined,
        catchUp: (to: number, prefix: string) => caughtUp.push([to, prefix]),
        inspect: () => ({ generation, target, started: true, failed: false }),
      };
    };
    const behindRegistry = registry(3);
    const behind = createHmrHarness({
      selfOverrides: { __akan: behindRegistry, __AKAN_SSR_EPOCH__: 100 },
      runTimers: true,
    });
    behind.ws?.sendMessage({ type: "hello", buildId: 1, ssrGeneration: 5, ssrEpoch: 100 });
    expect(behind.reloadCount).toBe(0);
    expect(behindRegistry.caughtUp).toEqual([[5, "/_akan/ssr-dev/"]]);

    const loadingRegistry = registry(3, 5);
    createHmrHarness({
      selfOverrides: { __akan: loadingRegistry, __AKAN_SSR_EPOCH__: 100 },
      runTimers: true,
    }).ws?.sendMessage({ type: "hello", buildId: 1, ssrGeneration: 5, ssrEpoch: 100 });
    expect(loadingRegistry.caughtUp).toEqual([]);

    const aheadRegistry = registry(6);
    const ahead = createHmrHarness({
      selfOverrides: { __akan: aheadRegistry, __AKAN_SSR_EPOCH__: 100 },
      runTimers: true,
    });
    ahead.ws?.sendMessage({ type: "hello", buildId: 1, ssrGeneration: 5, ssrEpoch: 100 });
    expect(ahead.reloadCount).toBe(0);
    expect(aheadRegistry.caughtUp).toEqual([]);

    const unnamedRegistry = registry(3);
    createHmrHarness({
      selfOverrides: { __akan: unnamedRegistry, __AKAN_SSR_EPOCH__: 100 },
      runTimers: true,
    }).ws?.sendMessage({ type: "hello", buildId: 1, ssrGeneration: 5 });
    expect(unnamedRegistry.caughtUp).toEqual([]);

    const replaced = createHmrHarness({
      selfOverrides: { __akan: registry(6), __AKAN_SSR_EPOCH__: 100 },
      runTimers: true,
    });
    replaced.ws?.sendMessage({ type: "hello", buildId: 1, ssrGeneration: 6, ssrEpoch: 200 });
    expect(replaced.reloadCount).toBe(1);
  });

  test("an SSR tab that reconnects to the same build stays, and to a newer one of its registry refetches its payload", async () => {
    const refreshed: unknown[] = [];
    const harness = createHmrHarness({
      selfOverrides: {
        __AKAN_SSR_EPOCH__: 5,
        __AKAN_RSC_REFRESH__: (options: unknown) => {
          refreshed.push(options);
          return Promise.resolve();
        },
      },
      runTimers: true,
    });
    harness.ws?.sendMessage({ type: "hello", buildId: 7, ssrEpoch: 5 });
    harness.ws?.sendMessage({ type: "hello", buildId: 7, ssrEpoch: 5 });
    expect(refreshed).toEqual([]);
    harness.ws?.sendMessage({ type: "hello", buildId: 8, ssrEpoch: 5 });
    await Promise.resolve();
    expect(refreshed).toEqual([{ buildId: 8 }]);
    expect(harness.reloadCount).toBe(0);

    const systemPage = createHmrHarness({ selfOverrides: { __AKAN_HMR_SYSTEM_PAGE__: true }, runTimers: true });
    systemPage.ws?.sendMessage({ type: "hello", buildId: 7 });
    systemPage.ws?.sendMessage({ type: "hello", buildId: 8 });
    expect(systemPage.reloadCount).toBe(1);
  });

  test("an SSR tab refetches its payload when a dictionary save restarted the backend at the same build id", async () => {
    const refreshed: unknown[] = [];
    const harness = createHmrHarness({
      selfOverrides: {
        __AKAN_SSR_EPOCH__: 5,
        __AKAN_RSC_REFRESH__: (options: unknown) => {
          refreshed.push(options);
          return Promise.resolve();
        },
      },
      runTimers: true,
    });
    harness.ws?.sendMessage({ type: "hello", buildId: 0, ssrEpoch: 5, dictionaryStamp: "/_akan/dict/en-a.js" });
    harness.ws?.sendMessage({ type: "hello", buildId: 0, ssrEpoch: 5, dictionaryStamp: "/_akan/dict/en-a.js" });
    expect(refreshed).toEqual([]);
    harness.ws?.sendMessage({ type: "hello", buildId: 0, ssrEpoch: 5, dictionaryStamp: "/_akan/dict/en-b.js" });
    await Promise.resolve();
    expect(refreshed).toEqual([{ buildId: 0 }]);
    expect(harness.reloadCount).toBe(0);
  });

  test("a tab holding a registry reloads when the dev server has none, as after a new session or a config restart", () => {
    // Every backend starts at build id 0, so the build id alone cannot tell a restart that cleared .akan.
    const gone = createHmrHarness({ selfOverrides: { __AKAN_SSR_EPOCH__: 5 }, runTimers: true });
    gone.ws?.sendMessage({ type: "hello", buildId: 0, ssrEpoch: 5 });
    expect(gone.reloadCount).toBe(0);
    gone.ws?.sendMessage({ type: "hello", buildId: 0 });
    expect(gone.reloadCount).toBe(1);

    const neverBooted = createHmrHarness({ runTimers: true });
    neverBooted.ws?.sendMessage({ type: "hello", buildId: 0 });
    neverBooted.ws?.sendMessage({ type: "hello", buildId: 0 });
    expect(neverBooted.reloadCount).toBe(0);
    neverBooted.ws?.sendMessage({ type: "hello", buildId: 8 });
    expect(neverBooted.reloadCount).toBe(1);
  });

  test("a tab whose registry failed to boot reloads once a newer registry exists, and only then", () => {
    const failed = { __AKAN_SSR_BOOT_FAILED__: { generation: 4, epoch: 10 } };
    const hello = createHmrHarness({ selfOverrides: failed, runTimers: true });
    hello.ws?.sendMessage({ type: "hello", buildId: 1, ssrGeneration: 4, ssrEpoch: 10 });
    expect(hello.reloadCount).toBe(0);
    hello.ws?.sendMessage({ type: "hello", buildId: 1, ssrGeneration: 5, ssrEpoch: 10 });
    expect(hello.reloadCount).toBe(1);

    const rebuilt = createHmrHarness({ selfOverrides: failed, runTimers: true });
    rebuilt.ws?.sendMessage({ type: "hello", buildId: 1, ssrGeneration: 4, ssrEpoch: 11 });
    expect(rebuilt.reloadCount).toBe(1);

    const patched = createHmrHarness({ selfOverrides: failed, runTimers: true });
    patched.ws?.sendMessage({ type: "ssr-update", generation: 5, url: "/_akan/ssr-dev/patch-5.js" });
    expect(patched.reloadCount).toBe(1);
  });

  test("a registry that failed to start reloads on a reload of its own generation, and one that started does not", () => {
    for (const failed of [true, false]) {
      const hot: unknown[] = [];
      const registry = {
        generation: 5,
        hot: (message: unknown) => hot.push(message),
        inspect: () => ({ generation: 5, target: 5, started: true, failed }),
      };
      const harness = createHmrHarness({ selfOverrides: { __akan: registry }, runTimers: true });
      harness.ws?.sendMessage({ type: "ssr-update", generation: 5, reload: true, reason: "an npm module joined" });
      expect(harness.reloadCount).toBe(failed ? 1 : 0);
    }
  });

  test("an RSC refresh waits for a registry still booting, whose start replays the updates that came first", async () => {
    let booted = (): void => undefined;
    const boot = new Promise<void>((resolve) => {
      booted = resolve;
    });
    const refreshes: unknown[] = [];
    const harness = createHmrHarness({
      selfOverrides: {
        __AKAN_SSR_BOOT__: boot,
        __AKAN_RSC_REFRESH__: (input: unknown) => {
          refreshes.push(input);
          return Promise.resolve();
        },
      },
    });
    harness.ws?.sendMessage({ type: "rsc-refresh", buildId: 2, generation: 6 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(refreshes).toEqual([]);
    booted();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(refreshes).toEqual([{ buildId: 2 }]);
  });

  test("an RSC refresh overtaken while it waits for the registry leaves the refresh to the newer one", async () => {
    let settle = (): void => undefined;
    const settled = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const refreshes: unknown[] = [];
    const harness = createHmrHarness({
      selfOverrides: {
        __akan: { generation: 5, whenSettled: () => settled },
        __AKAN_RSC_REFRESH__: (input: unknown) => {
          refreshes.push(input);
          return Promise.resolve();
        },
      },
    });
    harness.ws?.sendMessage({ type: "rsc-refresh", buildId: 3, generation: 7 });
    harness.ws?.sendMessage({ type: "rsc-refresh", buildId: 4, generation: 8 });
    settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(refreshes).toEqual([{ buildId: 4 }]);
  });

  test("an RSC refresh still runs when the registry's boot failed, though its updates never replay", async () => {
    const boot = Promise.reject(new Error("app.js failed to load"));
    boot.catch(() => undefined);
    const refreshes: unknown[] = [];
    const harness = createHmrHarness({
      selfOverrides: {
        __AKAN_SSR_BOOT__: boot,
        __akan: { generation: 5, whenSettled: () => new Promise(() => undefined) },
        __AKAN_RSC_REFRESH__: (input: unknown) => {
          refreshes.push(input);
          return Promise.resolve();
        },
      },
    });
    harness.ws?.sendMessage({ type: "rsc-refresh", buildId: 3, generation: 7 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(refreshes).toEqual([{ buildId: 3 }]);
  });

  test("an SSR registry reload reloads the tab itself, even when its runtime never started", () => {
    const hot: unknown[] = [];
    const harness = createHmrHarness({
      selfOverrides: { __akan: { generation: 0, hot: (message: unknown) => hot.push(message) } },
      runTimers: true,
    });
    harness.ws?.sendMessage({
      type: "ssr-update",
      generation: 4,
      reload: true,
      reason: "an npm module joined the graph",
    });
    expect(harness.reloadCount).toBe(1);
    expect(hot).toEqual([]);
  });

  test("the dev error page reloads on a client patch or a recovered build, and preloads no refresh runtime", () => {
    const patched = createHmrHarness({ selfOverrides: { __AKAN_HMR_SYSTEM_PAGE__: true }, runTimers: true });
    patched.ws?.sendMessage({ type: "ssr-update", generation: 3, url: "/_akan/ssr-dev/patch-3.js" });
    expect(patched.reloadCount).toBe(1);

    const recovered = createHmrHarness({ selfOverrides: { __AKAN_HMR_SYSTEM_PAGE__: true }, runTimers: true });
    recovered.ws?.sendMessage({ type: "build-status", status: "ok", generation: 4, phase: "pages" });
    expect(recovered.reloadCount).toBe(1);

    //? Fixed while its socket was down: the hello that follows names no failing phase, and the page reloads onto it.
    const reconnected = createHmrHarness({ selfOverrides: { __AKAN_HMR_SYSTEM_PAGE__: true }, runTimers: true });
    reconnected.ws?.sendMessage({ type: "build-status", status: "error", generation: 4, phase: "pages", message: "x" });
    reconnected.ws?.sendMessage({ type: "hello", buildId: 1, failingPhases: [] });
    expect(reconnected.reloadCount).toBe(1);
  });

  test("a render error clears once this page renders again, while a build phase's error stays", async () => {
    const hmr = createHmrHarness();
    hmr.ws.sendMessage({ type: "build-status", status: "error", generation: 4, phase: "css", message: "css broke" });
    hmr.ws.sendMessage({ type: "error", message: "render broke" });
    expect(hmr.label()).toBe("Build failed: build, css");
    hmr.ws.sendMessage({ type: "rsc-refresh", buildId: 2, generation: 5 });
    for (let tick = 0; tick < 5; tick++) await Promise.resolve();
    expect(hmr.label()).toBe("Build failed: css");
  });

  test("a render error of another page is not shown, and one of this page goes with its build's recovery or the page", () => {
    const hmr = createHmrHarness();
    hmr.ws.sendMessage({ type: "error", message: "elsewhere", path: "/en/other" });
    expect(hmr.overlay()).toBeNull();

    for (const phase of ["pages", "ssr", "route"]) {
      hmr.ws.sendMessage({ type: "error", message: "render broke", path: "/" });
      expect(hmr.label()).toBe("Build failed: build");
      hmr.ws.sendMessage({ type: "build-status", status: "ok", generation: 4, phase: "css" });
      expect(hmr.status()).toBe("error");
      hmr.ws.sendMessage({ type: "build-status", status: "ok", generation: 4, phase });
      expect(hmr.label()).toBe("Build recovered");
    }

    hmr.ws.sendMessage({ type: "error", message: "render broke", path: "/" });
    const navigate = hmr.self.__AKAN_DEV_SYNC_NAVIGATION__ as (href: string, kind?: string) => void;
    navigate("/?page=2");
    expect(hmr.overlay()?.getAttribute("data-show")).toBe("true");
    navigate("/en/other");
    expect(hmr.overlay()?.getAttribute("data-show")).toBe("false");
  });

  test("a page an error emptied reloads onto the next save, a client patch, a refresh or a server restart alike", async () => {
    const saves = [
      { type: "ssr-update", generation: 3, url: "/_akan/ssr-dev/patch-3.js" },
      { type: "rsc-refresh", buildId: 2, generation: 3 },
      { type: "hello", buildId: 1, ssrEpoch: 5, startedAt: 200 },
    ];
    for (const save of saves) {
      const hot: unknown[] = [];
      const hmr = createHmrHarness({
        selfOverrides: { __AKAN_SSR_EPOCH__: 5, __akan: { generation: 2, hot: (update: unknown) => hot.push(update) } },
        runTimers: true,
      });
      hmr.ws.sendMessage({ type: "hello", buildId: 1, ssrEpoch: 5, startedAt: 100 });
      for (let wait = 0; wait < 100 && !hmr.self.__AKAN_REACT_REFRESH_READY__; wait++) await Bun.sleep(5);
      const hook = hmr.self.__REACT_DEVTOOLS_GLOBAL_HOOK__ as {
        onCommitFiberRoot: (rendererId: number, root: unknown, priority: number, didError: boolean) => void;
      };
      const commit = (containerInfo: unknown, element: unknown, didError: boolean) =>
        hook.onCommitFiberRoot(1, { containerInfo, current: { memoizedState: { element } } }, 0, didError);

      commit(hmr.document, {}, false);
      commit({}, null, true);
      hmr.ws.sendMessage(saves[0]);
      expect([hmr.reloadCount, hot.length]).toEqual([0, 1]);

      commit(hmr.document, null, true);
      hmr.ws.sendMessage(save);
      expect([hmr.reloadCount, hot.length]).toEqual([1, 1]);
    }
  });

  test("a server that started again has the page ask for its data again, and an answer that fails leaves the page", async () => {
    const calls: unknown[][] = [];
    let answer = () => Promise.resolve();
    const refresh = (...args: unknown[]) => {
      calls.push(args);
      return answer();
    };
    const settle = async () => {
      for (let tick = 0; tick < 10; tick++) await Promise.resolve();
    };
    const hello = { type: "hello", buildId: 0, ssrEpoch: 5 };
    const hmr = createHmrHarness({
      selfOverrides: { __AKAN_SSR_EPOCH__: 5, __AKAN_RSC_REFRESH__: refresh },
      runTimers: true,
    });
    hmr.ws.sendMessage({ ...hello, startedAt: 100 });
    hmr.ws.sendMessage({ ...hello, startedAt: 100 });
    await settle();
    expect(calls).toEqual([]);

    hmr.ws.sendMessage({ ...hello, startedAt: 200 });
    await settle();
    expect(calls).toEqual([[]]);

    answer = () => Promise.reject(new Error("the service throws"));
    hmr.ws.sendMessage({ ...hello, startedAt: 300 });
    await settle();
    expect(calls).toHaveLength(2);
    expect(hmr.reloadCount).toBe(0);

    answer = () => Promise.resolve();
    const failing = createHmrHarness({
      selfOverrides: {
        __AKAN_SSR_EPOCH__: 5,
        __AKAN_RSC_REFRESH__: () => {
          failing.ws.sendMessage({ type: "error", message: "the service throws", path: "/" });
          return Promise.resolve();
        },
      },
    });
    failing.ws.sendMessage({ ...hello, startedAt: 100 });
    failing.ws.sendMessage({ ...hello, startedAt: 200 });
    await settle();
    expect(failing.detail()).toContain("the service throws");

    calls.length = 0;
    const csr = createHmrHarness({
      selfOverrides: { __AKAN_HMR_CLIENT__: "csr", __AKAN_CSR_GENERATION__: 1, __AKAN_CSR_REFRESH__: refresh },
      runTimers: true,
    });
    for (const startedAt of [100, 100, 200]) csr.ws.sendMessage({ ...hello, csrGeneration: 1, startedAt });
    await settle();
    expect(calls).toEqual([[]]);
    const broke = csr.self.__AKAN_DEV_RENDER_ERROR__ as (error: unknown) => void;
    broke(new Error("the service throws"));
    expect([csr.status(), csr.detail()]).toEqual(["error", expect.stringContaining("the service throws")]);
    broke(null);
    expect(csr.status()).not.toBe("error");
    csr.ws.sendMessage({ ...hello, csrGeneration: 2, startedAt: 300 });
    expect([calls.length, csr.reloadCount]).toEqual([1, 1]);

    const errorPage = createHmrHarness({ selfOverrides: { __AKAN_HMR_SYSTEM_PAGE__: true }, runTimers: true });
    errorPage.ws.sendMessage({ ...hello, startedAt: 100 });
    errorPage.ws.sendMessage({ ...hello, startedAt: 200 });
    expect(errorPage.reloadCount).toBe(1);
  });

  test("a refresh that finishes after a newer one leaves the tab on the newer build", async () => {
    const pending: (() => void)[] = [];
    const harness = createHmrHarness({
      selfOverrides: {
        __AKAN_SSR_EPOCH__: 5,
        __AKAN_RSC_REFRESH__: () => new Promise<void>((resolve) => pending.push(resolve)),
      },
      runTimers: true,
    });
    harness.ws.sendMessage({ type: "hello", buildId: 1, ssrEpoch: 5 });
    harness.ws.sendMessage({ type: "rsc-refresh", buildId: 2, generation: 2 });
    harness.ws.sendMessage({ type: "rsc-refresh", buildId: 3, generation: 3 });
    expect(pending).toHaveLength(2);
    pending[1]?.();
    for (let tick = 0; tick < 5; tick++) await Promise.resolve();
    pending[0]?.();
    for (let tick = 0; tick < 5; tick++) await Promise.resolve();
    harness.ws.sendMessage({ type: "hello", buildId: 3, ssrEpoch: 5 });
    expect(pending).toHaveLength(2);
    expect(harness.reloadCount).toBe(0);
  });

  test("backs off a socket that opens and closes before its hello, and starts over once one says hello", () => {
    const timers: { callback: () => void; delay: number }[] = [];
    const hmr = createHmrHarness({ onTimer: (callback, delay) => timers.push({ callback, delay }) });
    const reconnect = () => {
      const socket = hmr.sockets.at(-1);
      for (const listener of socket?.listeners.get("open") ?? []) listener();
      return socket;
    };
    const drop = () => {
      hmr.sockets.at(-1)?.close();
      const timer = timers.filter((entry) => entry.delay >= 250).at(-1);
      timer?.callback();
      return timer?.delay;
    };
    reconnect();
    expect(drop()).toBe(250);
    reconnect();
    expect(drop()).toBe(500);
    reconnect()?.sendMessage({ type: "hello", buildId: 1 });
    expect(drop()).toBe(250);
  });

  test("clears legacy error overlays with legacy ok messages", () => {
    const hmr = createHmrHarness();

    hmr.ws.sendMessage({ type: "error", message: "SSR failed" });

    expect(hmr.status()).toBe("error");
    expect(hmr.label()).toBe("Build failed: build");
    expect(hmr.detail()).toContain("SSR failed");

    hmr.ws.sendMessage({ type: "ok" });

    expect(hmr.status()).toBe("ok");
    expect(hmr.label()).toBe("Build recovered");
  });
});

describe("HMR_CLIENT_SCRIPT client reports", () => {
  const reportsOf = (ws: { sent: string[] }) =>
    ws.sent.map((frame) => JSON.parse(frame) as Record<string, unknown>).filter((msg) => msg.type === "client-report");

  test("holds an error raised before the server's hello, then sends it once", () => {
    const hmr = createHmrHarness();
    const error = new TypeError("x is not a function");
    hmr.dispatch("error", { error, message: `Uncaught ${error.message}` });
    hmr.dispatch("error", { error, message: `Uncaught ${error.message}` });
    expect(reportsOf(hmr.ws)).toEqual([]);

    hmr.ws.sendMessage({ type: "hello", buildId: 1 });

    expect(reportsOf(hmr.ws)).toEqual([
      expect.objectContaining({
        kind: "error",
        message: "TypeError: x is not a function",
        href: "/",
        client: "ssr",
        platform: "web",
      }),
    ]);
  });

  test("reports a rejection with a plain reason, and names the native shell and mobile target", () => {
    const hmr = createHmrHarness({
      search: "?csr=true&akanMobileTarget=shop",
      selfOverrides: { __AKAN_HMR_CLIENT__: "csr", __AKAN_NATIVE__: { platform: "ios" } },
    });
    hmr.ws.sendMessage({ type: "hello", buildId: 1 });
    hmr.dispatch("unhandledrejection", { reason: "session expired" });

    expect(reportsOf(hmr.ws)).toEqual([
      expect.objectContaining({
        kind: "rejection",
        message: "session expired",
        client: "csr",
        platform: "ios",
        target: "shop",
      }),
    ]);
  });

  test("the dev error page reports nothing", () => {
    const hmr = createHmrHarness({ selfOverrides: { __AKAN_HMR_SYSTEM_PAGE__: true } });
    hmr.ws.sendMessage({ type: "hello", buildId: 1 });
    hmr.dispatch("error", { error: new Error("boom"), message: "boom" });
    expect(reportsOf(hmr.ws)).toEqual([]);
  });
});
