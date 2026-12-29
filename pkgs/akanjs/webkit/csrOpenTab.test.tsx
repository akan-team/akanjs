import "../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { installMockHost } from "@akanjs/native/core/testing";
import { Component, type ReactNode } from "react";
import * as ReactDOM from "react-dom/client";
import { until } from "../test/until";
import type { CsrRouteContext, CsrRouteModuleEntry } from "./CsrRouteTable";
import { lazy } from "./lazy";

type RootProps = { children?: ReactNode; params: { lang: string } };
type Answer = number | "unanswered" | Promise<number>;

const origin = "http://localhost";
const reportId = "0af7651916cd43dd8448eb211c80319c.AAAAAAAAAAAAAAAAAAAAAA";
const scriptOf = (name: string) => `${origin}/_akan/csr/${name}.js`;
const chromiumGone = (name: string) => new TypeError(`Failed to fetch dynamically imported module: ${scriptOf(name)}`);
const answers = new Map<string, Answer>();
const probed: string[] = [];
const reports: Record<string, unknown>[] = [];
const loadedAgainAt: string[] = [];
const failedFetches: Record<string, unknown>[] = [];
const restorers: (() => void)[] = [];
const { createRoot } = ReactDOM;
let navigation: { type: string; serverTiming: { name: string; description: string }[] };
let client: typeof import("akanjs/client");
let CSR: typeof import("../ui/System/CSR").CSR;
let bootCsr: typeof import("./bootCsr").bootCsr;
let CsrPageErrors: typeof import("./CsrPageErrors").CsrPageErrors;

class ResourceObserver {
  observe() {}
  takeRecords() {
    return failedFetches.splice(0);
  }
}

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "test",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
    AKAN_PUBLIC_RENDER_ENV: "csr",
    AKAN_PUBLIC_OPERATION_MODE: "local",
    AKAN_PUBLIC_ENV: "testing",
    AKAN_BUNDLE_COMMAND: "build",
  });
  //? React reads `reportError` as it loads, and Bun's own would fail the test instead of telling the window.
  const reportError = (error: unknown) => void window.dispatchEvent(new ErrorEvent("error", { error }));
  Object.assign(globalThis, { PerformanceObserver: ResourceObserver, reportError });
  client = await import("akanjs/client");
  const idle = () => undefined;
  client.registerClientRuntime({
    msg: {},
    usePage: () => ({ path: "/", lang: "en", l: (key: string) => key }),
    fetch: { instance: { connect: idle, connectOnUse: idle }, ws: { on: idle, off: idle } },
  } as never);
  ({ CSR } = await import("../ui/System/CSR"));
  ({ bootCsr } = await import("./bootCsr"));
  ({ CsrPageErrors } = await import("./CsrPageErrors"));
});

//? A tab left open goes on: its page fails once more as the next test moves, and tells the reporter of that test.
const closeTabsAtEnd = () => {
  const roots: ReactDOM.Root[] = [];
  const heard: Parameters<typeof window.addEventListener>[] = [];
  const listen = window.addEventListener.bind(window);
  const spies = [
    spyOn(ReactDOM, "createRoot").mockImplementation((...args) => {
      const root = createRoot(...args);
      roots.push(root);
      return root;
    }),
    spyOn(window, "addEventListener").mockImplementation((...args: Parameters<typeof window.addEventListener>) => {
      heard.push(args);
      listen(...args);
    }),
  ];
  restorers.push(() => {
    for (const root of roots) root.unmount();
    for (const args of heard) window.removeEventListener(...args);
    for (const spy of spies) spy.mockRestore();
  });
};

beforeEach(() => {
  sessionStorage.clear();
  closeTabsAtEnd();
  navigation = { type: "navigate", serverTiming: [] };
  const spies = [
    spyOn(window.location, "reload").mockImplementation(() => void loadedAgainAt.push(window.location.pathname)),
    spyOn(performance, "getEntriesByType").mockImplementation(((type: string) =>
      type === "navigation" ? [navigation] : []) as unknown as typeof performance.getEntriesByType),
    spyOn(globalThis, "fetch").mockImplementation((async (url: string, init: RequestInit = {}) => {
      if (init.method === "HEAD") {
        probed.push(String(url).replace(`${origin}/_akan/csr/`, ""));
        const answer = await (answers.get(url) ?? 200);
        if (answer === "unanswered") throw new TypeError("Failed to fetch");
        return new Response(null, { status: answer });
      }
      if (url === "/_akan/client-report") reports.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return new Response(null, { status: 204 });
    }) as typeof fetch),
    spyOn(console, "error").mockImplementation(() => undefined),
  ];
  restorers.push(...spies.map((spy) => () => spy.mockRestore()));
});
afterEach(() => {
  for (const restore of restorers.splice(0)) restore();
  delete (globalThis as { __AKAN_NATIVE__?: unknown }).__AKAN_NATIVE__;
  answers.clear();
  for (const list of [probed, reports, loadedAgainAt, failedFetches]) list.length = 0;
});

const pageOf = (loader: () => Promise<unknown>) =>
  ({ loader, declaration: { args: [] } }) as unknown as CsrRouteModuleEntry;
const drawing = (body: ReactNode) => pageOf(async () => ({ default: client.page().render(() => body) }));
//? What an open tab holds after a deploy: a route whose script the server no longer has.
const missing = (name: string, asked: string[] = [], error: () => Error = () => chromiumGone(name)) =>
  pageOf(async () => {
    asked.push(name);
    throw error();
  });

class Boundary extends Component<{ children?: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? "chart unavailable" : this.props.children;
  }
}

const currentPage = () => document.querySelector("[data-page-type=current]");
const shows = (text: string) => until(() => currentPage()?.textContent?.includes(text), 10_000, 10);
const notice = "base.pageLoadFailed";
const settle = () => Bun.sleep(80);
const toasts = () => client.ShellState.get().messages.map(({ key, content }) => [key, content]);

const openTab = async (routes: CsrRouteContext, at = "/en/home") => {
  document.body.innerHTML = `<div id="root"></div>`;
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}${at}`);
  const Root = ({ children, params }: RootProps) => (
    <CSR.Provider of={Root as never} appName="test" params={params} env={{} as never} fonts={[]} reconnect={false}>
      {children}
    </CSR.Provider>
  );
  await bootCsr({
    "./__root_layout.tsx": (async () => ({ default: Root })) as never,
    "./home.tsx": drawing("home"),
    ...routes,
  });
  await until(currentPage, 10_000, 10);
};

describe("a CSR tab open over a deploy", () => {
  test("loads a page whose script is gone as a document, at its address, and once per script", async () => {
    const asked: string[] = [];
    const routes = { "./board.tsx": missing("board-old", asked) };
    answers.set(scriptOf("board-old"), 404);
    await openTab(routes);
    await shows("home");
    client.router.push("/board");
    await until(() => loadedAgainAt.length > 0, 10_000, 10);
    await settle();
    expect([loadedAgainAt, probed, asked]).toEqual([["/en/board"], ["board-old.js"], ["board-old"]]);
    expect(currentPage()?.textContent).not.toContain(notice);

    await openTab(routes, "/en/board");
    await shows(notice);
    currentPage()?.querySelector("button")?.click();
    await settle();
    await shows(notice);
    expect([loadedAgainAt, asked.length]).toEqual([["/en/board"], 3]);
  });

  test("keeps the notice for a line that is down, a server that is not up and a script the server has", async () => {
    const routes: CsrRouteContext = {
      "./lost.tsx": missing("lost"),
      "./busy.tsx": missing("busy"),
      "./served.tsx": missing("served"),
      "./offline.tsx": missing("offline"),
      "./broken.tsx": missing("broken", [], () => new TypeError("board.rows is undefined")),
    };
    answers.set(scriptOf("lost"), "unanswered");
    answers.set(scriptOf("busy"), 503);
    answers.set(scriptOf("offline"), 404);
    for (const path of ["lost", "busy", "served", "offline", "broken"]) {
      if (path === "offline") Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
      await openTab(routes, `/en/${path}`);
      await shows(notice);
      Reflect.deleteProperty(navigator, "onLine");
    }
    expect([probed, loadedAgainAt]).toEqual([["lost.js", "busy.js", "served.js"], []]);
  });

  test("finds the script by its failed fetch where the browser names none", async () => {
    const webkitGone = () => new TypeError("Importing a module script failed.");
    answers.set(scriptOf("chart-old"), 404);
    await openTab({ "./chart.tsx": missing("chart-old", [], webkitGone) });
    await shows("home");
    failedFetches.push({ name: scriptOf("chart-old"), initiatorType: "script", decodedBodySize: 0, responseStart: 9 });
    client.router.push("/chart");
    await until(() => loadedAgainAt.length > 0, 10_000, 10);
    expect([loadedAgainAt, probed]).toEqual([["/en/chart"], ["chart-old.js"]]);
  });

  test("stays where the visitor went while the server was asked", async () => {
    let answer: (status: number) => void = () => undefined;
    answers.set(scriptOf("slow-old"), new Promise<number>((resolve) => (answer = resolve)));
    await openTab({ "./slow.tsx": missing("slow-old"), "./other.tsx": drawing("other") });
    await shows("home");
    client.router.push("/slow");
    await until(() => probed.length > 0, 10_000, 10);
    client.router.push("/other");
    await shows("other");
    answer(404);
    await settle();
    expect(loadedAgainAt).toEqual([]);
  });

  test("leaves a document that is itself a reload of this address alone", async () => {
    navigation.type = "reload";
    answers.set(scriptOf("always-gone"), 404);
    await openTab({ "./always.tsx": missing("always-gone") }, "/en/always");
    await shows(notice);
    expect([probed, loadedAgainAt]).toEqual([[], []]);
  });

  test("loads the page on screen again when a piece it loads late is gone, drawn or asked for by a press", async () => {
    const Chart = lazy(() => Promise.reject(chromiumGone("piece-old")) as Promise<() => ReactNode>);
    const chart = (
      <Boundary>
        <Chart />
      </Boundary>
    );
    for (const name of ["piece-old", "sheet-old"]) answers.set(scriptOf(name), 404);
    await openTab({ "./report.tsx": drawing(chart) }, "/en/report");
    await until(() => loadedAgainAt.length > 0, 10_000, 10);
    expect([loadedAgainAt, probed]).toEqual([["/en/report"], ["piece-old.js"]]);

    window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: chromiumGone("sheet-old") }));
    await until(() => loadedAgainAt.length > 1, 10_000, 10);
    expect(probed).toEqual(["piece-old.js", "sheet-old.js"]);
    expect(toasts()).toEqual([]);
  });

  test("says that the server cannot be reached for a piece a press asks for while it is down", async () => {
    answers.set(scriptOf("sheet"), "unanswered");
    await openTab({ "./report.tsx": drawing("report") }, "/en/report");
    window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: chromiumGone("sheet") }));
    await until(() => toasts().length > 0, 10_000, 10);
    expect(toasts()).toEqual([["akan-page-unanswered", "base.error.serverUnreachable"]]);
    expect([probed[0], loadedAgainAt]).toEqual(["sheet.js", []]);
  });

  test("in a shell, whose scripts are its own, shows the notice and never loads again", async () => {
    installMockHost({ platform: "linux" });
    answers.set(scriptOf("shell-gone"), 404);
    await openTab({ "./board.tsx": missing("shell-gone") }, "/en/board");
    await shows(notice);
    await settle();
    expect([probed, loadedAgainAt]).toEqual([[], []]);
  });
});

describe("an app whose package was upgraded while it runs", () => {
  const webkitGone = () => new TypeError("Importing a module script failed.");
  const replacedNotice = "base.appReplaced";
  const restart = () => document.querySelector<HTMLButtonElement>("[data-page-type=current] [role=alert] button");
  const install = (replacedBy?: { version: string; build: number }, boot: Record<string, unknown> = {}) => {
    const relaunched: string[] = [];
    const info = { id: "dev.test", name: "Test", version: "1.0.0", build: 1, packagedAs: "deb" };
    installMockHost({
      platform: "linux",
      plugins: {
        app: {
          methods: { getInfo: () => ({ ...info, replacedBy }), relaunch: () => void relaunched.push("relaunch") },
        },
      },
    });
    Object.assign((globalThis as { __AKAN_NATIVE__?: object }).__AKAN_NATIVE__ ?? {}, { app: info, ...boot });
    return relaunched;
  };
  const next = { version: "1.1.0", build: 1 };

  test("says so in place of a page whose script it took, and restarts the app from there", async () => {
    const relaunched = install(next);
    await openTab({ "./board.tsx": missing("board-old", [], webkitGone) }, "/en/board");
    await shows(replacedNotice);
    expect(restart()?.textContent).toBe("base.restartApp");
    expect([relaunched, loadedAgainAt]).toEqual([[], []]);
    restart()?.click();
    await until(() => relaunched.length > 0, 10_000, 10);
    expect([relaunched, loadedAgainAt]).toEqual([["relaunch"], []]);
  });

  test("asks before it restarts for a piece the page on screen loads late, once for that page", async () => {
    const relaunched = install(next);
    const answersGiven = [false, true];
    const asked: string[] = [];
    const confirm = spyOn(window, "confirm").mockImplementation((text) => {
      asked.push(String(text));
      return answersGiven.shift() ?? false;
    });
    restorers.push(() => confirm.mockRestore());
    const fail = () => window.dispatchEvent(new ErrorEvent("error", { error: webkitGone() }));
    await openTab({ "./board.tsx": drawing("board") }, "/en/board");
    fail();
    await until(() => asked.length === 1, 10_000, 10);
    fail();
    await settle();
    expect([asked, relaunched]).toEqual([[replacedNotice], []]);

    client.router.push("/home");
    await shows("home");
    fail();
    await until(() => relaunched.length > 0, 10_000, 10);
    expect(asked).toEqual([replacedNotice, replacedNotice]);
  });

  test("restarts an app nobody attends without a question", async () => {
    const relaunched = install(next, { unattended: true });
    await openTab({ "./board.tsx": missing("board-old", [], webkitGone) }, "/en/board");
    await until(() => relaunched.length > 0, 10_000, 10);
    expect(loadedAgainAt).toEqual([]);
  });

  test("keeps the plain notice while the app's own files are the ones it started with", async () => {
    const relaunched = install();
    const told = spyOn(CsrPageErrors, "shown");
    restorers.push(() => told.mockRestore());
    await openTab({ "./board.tsx": missing("board-old", [], webkitGone) }, "/en/board");
    await shows(notice);
    //? React runs this effect after the notice is on screen: left out, the next test's page reports it as its own.
    await until(() => told.mock.calls.length > 0, 10_000, 10);
    expect(restart()?.textContent).toBe("base.retry");
    expect([relaunched, loadedAgainAt]).toEqual([[], []]);
  });
});

describe("the errors of a web page booted as CSR", () => {
  const Broken = (): ReactNode => {
    throw new RangeError("page out of range");
  };
  const routes = () => ({
    "./board.tsx": drawing(
      <Boundary>
        <Broken />
      </Boundary>,
    ),
  });

  test("go to its server with its route, those a boundary caught included", async () => {
    navigation.serverTiming = [{ name: "akan-report", description: reportId }];
    await openTab(routes(), "/en/board");
    await shows("chart unavailable");
    window.dispatchEvent(new ErrorEvent("error", { error: new TypeError("price was undefined") }));
    window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("save failed") }));
    await until(() => reports.length >= 3, 10_000, 10);

    expect(reports.map(({ requestId, routeId, kind, message }) => [requestId, routeId, kind, message])).toEqual([
      [reportId, "/:lang/board", "caught", "page out of range"],
      [reportId, "/:lang/board", "error", "price was undefined"],
      [reportId, "/:lang/board", "rejection", "save failed"],
    ]);
  });

  test("include a page function that threw, and no failure the server answered with", async () => {
    navigation.serverTiming = [{ name: "akan-report", description: reportId }];
    const failing = (error: Error) =>
      pageOf(async () => ({
        default: client.page().render(() => {
          throw error;
        }),
      }));
    const refused = Object.assign(new Error("ticket.error.notFound"), { error: "ticket.error.notFound" });
    await openTab({
      "./refused.tsx": failing(refused),
      "./rows.tsx": failing(new TypeError("rows is not iterable")),
    });
    await shows("home");
    client.router.push("/refused");
    await until(() => currentPage()?.querySelector("[role=alert]"), 10_000, 10);
    client.router.push("/rows");
    const own = () => reports.filter(({ routeId }) => routeId !== "/:lang/board");
    await until(() => own().length > 0, 10_000, 10);
    await settle();
    expect(own().map(({ routeId, kind, message }) => [routeId, kind, message])).toEqual([
      ["/:lang/rows", "caught", "rows is not iterable"],
    ]);
  });

  test("stay in the page while the server lets none report, and in a shell, which reports its own", async () => {
    const listened = spyOn(window, "addEventListener");
    restorers.push(() => listened.mockRestore());
    const heard = () => listened.mock.calls.filter(([type]) => type === "error").length;
    await openTab(routes(), "/en/board");
    await shows("chart unavailable");
    const heardByNone = heard();
    installMockHost({ platform: "linux" });
    navigation.serverTiming = [{ name: "akan-report", description: `shell-${reportId}` }];
    await openTab(routes(), "/en/board");
    await shows("chart unavailable");
    await settle();
    expect(heard()).toBe(heardByNone * 2);
    expect(reports.map(({ requestId }) => requestId)).not.toContain(`shell-${reportId}`);
  });
});
