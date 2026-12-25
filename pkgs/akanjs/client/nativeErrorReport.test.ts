import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import path from "node:path";
import { installMockHost, type MockHost, type MockMethod } from "@akanjs/native/core/testing";
import { resetEnvCache } from "akanjs/base";
import { markAnswered } from "../common/answeredFailure";
import { until } from "../test/until";
import { ClientErrorSession } from "./clientErrorSession";
import { NativeErrorReport } from "./nativeErrorReport";

const server = "https://api.shop.test";
const requestId = "0af7651916cd43dd8448eb211c80319c.AAAAAAAAAAAAAAAAAAAAAA";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const calls: { url: string; init: RequestInit }[] = [];
const spies: { mockRestore: () => void }[] = [];
const listeners: [string, EventListenerOrEventListenerObject][] = [];
const savedEnv = Object.fromEntries(
  ["AKAN_PUBLIC_APP_NAME", "AKAN_PUBLIC_REPO_NAME", "AKAN_PUBLIC_SERVE_DOMAIN"].map((key) => [key, process.env[key]]),
);
let answer = () => new Response(requestId, { status: 200 });
let taken = () => new Response(null, { status: 204 });

let host: MockHost | null = null;
let shellCalls: Record<string, MockMethod> = {};
const openShell = (platform: string) => {
  host = installMockHost({
    platform: platform as NonNullable<Parameters<typeof installMockHost>[0]>["platform"],
    env: { PUBLIC_AKAN_SERVER_URL: `${server}/api` },
    plugins: { $host: { methods: shellCalls } },
  });
  NativeErrorReport.listen();
};
const asks = () => calls.filter(({ init }) => (init.method ?? "GET") === "GET");
const posts = () => calls.filter(({ init }) => init.method === "POST");
const bodies = () => posts().map(({ init }) => JSON.parse(String(init.body)) as Record<string, unknown>);
const reject = (reason: unknown) => window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason }));

beforeEach(() => {
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "shop",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "shop.test",
  });
  resetEnvCache();
  answer = () => new Response(requestId, { status: 200 });
  taken = () => new Response(null, { status: 204 });
  const add = window.addEventListener.bind(window);
  spies.push(
    spyOn(window, "addEventListener").mockImplementation(((type: string, listener: EventListener) => {
      listeners.push([type, listener]);
      add(type, listener);
    }) as typeof window.addEventListener),
    spyOn(globalThis, "fetch").mockImplementation((async (url: string, init: RequestInit = {}) => {
      if (url.startsWith(server)) calls.push({ url, init });
      return init.method === "POST" ? taken() : answer();
    }) as unknown as typeof fetch),
  );
});
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  for (const [type, listener] of listeners.splice(0)) window.removeEventListener(type, listener);
  calls.length = 0;
  shellCalls = {};
  host?.uninstall();
  host = null;
  NativeErrorReport.reset();
  for (const [key, value] of Object.entries(savedEnv))
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  resetEnvCache();
});

describe("NativeErrorReport", () => {
  const crash = {
    kind: "crash",
    name: "EXC_BAD_ACCESS (SIGSEGV)",
    stack: "at Shop + 0x285b8 (70B89F27-1634-3580-A695-57CDB41D7743)",
    version: "1.4.0",
    build: "57",
    bundle: "r-12",
    at: Date.UTC(2026, 11, 25, 9),
    count: 3,
    sentAt: null,
  };
  const withEnds = (...kept: object[]) => {
    const sent: number[][] = [];
    shellCalls = { ends: () => ({ ends: kept }), endsSent: ({ at }: { at: number[] }) => void sent.push(at) };
    return sent;
  };

  test("tells the server of a run whose native code crashed, then the shell that it is told", async () => {
    const sent = withEnds(crash);
    openShell("ios");
    await until(() => sent.length > 0);
    expect(bodies()).toEqual([
      {
        requestId,
        routeId: null,
        kind: "crash",
        name: "EXC_BAD_ACCESS (SIGSEGV)",
        message: "The app's native code crashed in 1.4.0 (57), web bundle r-12",
        digest: null,
        shell: "ios",
        stack: `3 times, last at 2026-12-25T09:00:00.000Z\n${crash.stack}`,
      },
    ]);
    expect(sent).toEqual([[crash.at]]);
  });

  test("keeps a crash the server never heard of for the next start, and drops one it wants none of", async () => {
    answer = () => {
      throw new TypeError("Load failed");
    };
    const offline = withEnds(crash);
    openShell("android");
    await until(() => asks().length > 0);

    NativeErrorReport.reset();
    answer = () => new Response(null, { status: 204 });
    const refused = withEnds(crash);
    openShell("android");
    await until(() => refused.length > 0);
    expect([posts(), offline, refused]).toEqual([[], [], [[crash.at]]]);
  });

  test("keeps a crash the server turned away, at the ask for an id or at the report", async () => {
    const turnedAway: [() => void, () => unknown[]][] = [
      [() => void (answer = () => new Response("busy", { status: 503 })), asks],
      [() => void (taken = () => new Response(null, { status: 429 })), posts],
      [() => void (taken = () => new Response(requestId, { status: 200 })), posts],
    ];
    for (const [turnAway, reached] of turnedAway) {
      NativeErrorReport.reset();
      calls.length = 0;
      answer = () => new Response(requestId, { status: 200 });
      turnAway();
      const sent = withEnds(crash);
      openShell("android");
      await until(() => reached().length > 0);
      await sleep(30);
      expect(sent).toEqual([]);
    }
  });

  test("tells at one start of three crashes of one class at different places", async () => {
    const places = ["at pay(Pay.kt:1)", "at refund(Refund.kt:9)", "at login(Login.kt:4)"];
    const sent = withEnds(...places.map((stack, at) => ({ ...crash, stack, at, count: 1 })));
    openShell("android");
    await until(() => sent.length >= 3);
    expect(bodies().map(({ stack }) => String(stack).split("\n")[1])).toEqual(places);
    expect(sent).toEqual([[0], [1], [2]]);
  });

  test("tells of a crash whose kept time is none, and of the ones after it", async () => {
    const sent = withEnds({ ...crash, at: 9e18, count: 1 }, { ...crash, at: 5, name: "SIGABRT" });
    openShell("ios");
    await until(() => sent.length >= 2);
    expect(String(bodies()[0]?.stack).split("\n")[0]).toBe("last at an unknown time");
  });

  test("tells the server of its own errors alone when no run ended badly, or the shell has no such call", async () => {
    for (const kept of [true, false]) {
      if (kept) withEnds();
      else shellCalls = {};
      openShell("windows");
      await until(() => host?.requests.some(({ method }) => method === "ends") ?? false);
      reject(new Error(`kept ${kept}`));
      await until(() => bodies().some(({ message }) => message === `kept ${kept}`));
    }
    expect(new Set(bodies().map(({ kind }) => kind))).toEqual(new Set(["rejection"]));
  });

  test("leaves room for the page's own errors beside many crashes", async () => {
    const sent = withEnds(...[1, 2, 3, 4, 5].map((at) => ({ ...crash, version: `1.${at}.0`, at })));
    openShell("ios");
    await until(() => sent.length >= 3);
    window.dispatchEvent(new ErrorEvent("error", { error: new TypeError("price was undefined") }));
    await until(() => posts().length >= 4);
    expect(sent).toEqual([[3], [4], [5]]);
    expect(bodies().at(-1)).toMatchObject({ kind: "error" });
  });

  test("asks the app's server for an id at a shell page's first error, then sends each error to it", async () => {
    openShell("android");
    const failure = new TypeError("price was undefined");
    window.dispatchEvent(new ErrorEvent("error", { error: failure }));
    reject(Object.assign(new Error("camera.take failed: IllegalStateException"), { name: "AkanNativeError" }));
    await until(() => posts().length >= 2);

    expect(asks()).toEqual([
      {
        url: `${server}/_akan/client-report`,
        init: { credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" },
      },
    ]);
    expect(posts().map(({ url, init }) => [url, init.mode, init.credentials])).toEqual([
      [`${server}/_akan/client-report`, undefined, "omit"],
      [`${server}/_akan/client-report`, undefined, "omit"],
    ]);
    expect(bodies()).toEqual([
      {
        requestId,
        routeId: null,
        kind: "error",
        name: "TypeError",
        message: "price was undefined",
        digest: null,
        shell: "android",
        stack: failure.stack,
      },
      expect.objectContaining({ kind: "rejection", name: "AkanNativeError", shell: "android" }),
    ]);
  });

  test("reports to the server the shell shipped with after the page switched to another", async () => {
    const slot = Symbol.for("akanjs.serverOrigin");
    const holder = globalThis as unknown as { [key: symbol]: unknown };
    openShell("ios");
    holder[slot] = "https://acme.shop.test";
    try {
      const { getEnv } = await import("akanjs/base");
      expect(getEnv().serverHttpUri).toBe("https://acme.shop.test/api");
      window.dispatchEvent(new ErrorEvent("error", { error: new TypeError("price was undefined") }));
      await until(() => posts().length > 0);
      expect(calls.map(({ url }) => url)).toEqual([`${server}/_akan/client-report`, `${server}/_akan/client-report`]);
    } finally {
      delete holder[slot];
    }
  });

  test("sends nothing when the server gives no id, and asks again only once that answer has aged", async () => {
    answer = () => new Response(null, { status: 204 });
    openShell("macos");
    const now = Date.now();
    const clock = spyOn(Date, "now").mockReturnValue(now);
    spies.push(clock);
    for (let i = 0; i < 3; i += 1) window.dispatchEvent(new ErrorEvent("error", { error: new Error(`failed ${i}`) }));
    await until(() => asks().length > 0);
    await sleep(30);
    expect([asks().length, posts().length]).toEqual([1, 0]);

    answer = () => new Response(requestId, { status: 200 });
    clock.mockReturnValue(now + ClientErrorSession.windowMs);
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("later") }));
    await until(() => posts().length > 0);
    expect([asks().length, bodies().map(({ message, shell }) => [message, shell])]).toEqual([2, [["later", "macos"]]]);
  });

  test("asks again a minute after an ask that never reached the server", async () => {
    answer = () => {
      throw new TypeError("Load failed");
    };
    openShell("ios");
    const now = Date.now();
    const clock = spyOn(Date, "now").mockReturnValue(now);
    spies.push(clock);
    reject(new TypeError("Load failed"));
    reject(new Error("still offline"));
    await until(() => asks().length > 0);
    await sleep(30);
    expect([asks().length, posts().length]).toEqual([1, 0]);

    answer = () => new Response(requestId, { status: 200 });
    clock.mockReturnValue(now + ClientErrorSession.retryMs);
    reject(new Error("back online"));
    await until(() => posts().length > 0);
    expect([asks().length, bodies().map(({ message, shell }) => [message, shell])]).toEqual([
      2,
      [["back online", "ios"]],
    ]);
  });

  test("listens on no page outside a shell", async () => {
    NativeErrorReport.listen();
    openShell("web");
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("ignored") }));
    await sleep(20);

    expect([listeners, calls]).toEqual([[], []]);
  });

  //? A child process: core starts once per process.
  test("listens from the moment a shell's page loads its native bridge", async () => {
    const nativeHost = JSON.stringify(path.join(import.meta.dir, "nativeHost.ts"));
    const proc = Bun.spawn(
      [
        process.execPath,
        "-e",
        `const seen = [];
globalThis.addEventListener = (type) => void seen.push(type);
globalThis.window = globalThis;
globalThis.__AKAN_NATIVE__ = { platform: "ios" };
await import(${nativeHost});
for (let i = 0; i < 40 && !seen.includes("unhandledrejection"); i++) await Bun.sleep(25);
console.info(JSON.stringify(seen.filter((type) => type === "error" || type === "unhandledrejection")));`,
      ],
      { stdout: "pipe", stderr: "pipe", timeout: 10_000 },
    );
    const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    expect([stdout.trim(), exitCode]).toEqual(['["error","unhandledrejection"]', 0]);
  });

  test("sends no failure an action told its user of", async () => {
    openShell("ios");
    const told = Object.assign(new Error("wrongPassword"), { error: "user.error.wrongPassword" });
    markAnswered(told);
    reject(told);
    reject(new RangeError("a bug"));
    await until(() => posts().length >= 1);
    await sleep(20);
    expect(bodies().map(({ message }) => message)).toEqual(["a bug"]);
  });

  test("stays out of what a web page loads", async () => {
    const result = await Bun.build({
      entrypoints: [path.join(import.meta.dir, "index.ts")],
      target: "browser",
      format: "esm",
      splitting: true,
      metafile: true,
      throw: true,
    });
    const outputs = result.metafile?.outputs ?? {};
    const eager = new Set<string>();
    const load = (outputPath: string) => {
      if (eager.has(outputPath) || !outputs[outputPath]) return;
      eager.add(outputPath);
      for (const imp of outputs[outputPath].imports) if (imp.kind === "import-statement") load(imp.path);
    };
    for (const [outputPath, output] of Object.entries(outputs))
      if (output.entryPoint?.endsWith("client/index.ts")) load(outputPath);
    const isReporting = (input: string) =>
      /(nativeErrorReport|clientErrorSession|rscClientErrorSender|reportText)\.ts$/.test(input);
    expect(
      [...eager].flatMap((outputPath) => Object.keys(outputs[outputPath]?.inputs ?? {})).filter(isReporting),
    ).toEqual([]);
    expect(Object.keys(result.metafile?.inputs ?? {}).filter(isReporting).length).toBe(4);
  });
});
