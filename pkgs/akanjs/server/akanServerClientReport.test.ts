import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_AKAN_I18N } from "akanjs/common";
import { ClientErrorSession } from "../client/clientErrorSession";
import { BrowserError } from "../signal/browserError";
import { type ErrorReportContext, ErrorReporting } from "../signal/errorReporting";
import { TestFolders } from "../test/testFolders";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { AkanServer } from "./akanServer";
import { ROUTE_SEED_INDEX_JSON } from "./artifact";
import { ClientErrorReport } from "./clientErrorReport";
import { ClientReportId } from "./clientReportId";
import { defaultAkanImageConfig } from "./imageConfig";
import { makeSqliteEnv, serverResolverTestModule } from "./resolver/resolver.contract.fixture";

const pageId = "0af7651916cd43dd8448eb211c80319c";
const processEvents = ["SIGTERM", "SIGINT", "uncaughtException", "unhandledRejection"] as const;
const env = {
  AKAN_PUBLIC_APP_NAME: "clientReportTest",
  AKAN_PUBLIC_REPO_NAME: "akan",
  AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
  AKAN_PUBLIC_ENV: "local",
  AKAN_PUBLIC_OPERATION_MODE: "local",
  SERVER_MODE: "all",
  NODE_ENV: "test",
  AKAN_SSR: "false",
  AKAN_CSR: undefined,
  AKAN_CLIENT_REPORT_KEY: undefined,
  AKAN_COMMAND_TYPE: undefined,
  AKAN_CHILD_SOCKET: undefined,
  AKAN_CHILD_WS_PORT: undefined,
  AKAN_RUNTIME_DIR: undefined,
  PORT: undefined,
} as Record<string, string | undefined>;
const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
const setEnv = (values: Record<string, string | undefined>) => {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  ErrorReporting.use(null);
  setEnv(saved);
});

const freePort = () => {
  const probe = Bun.serve({ port: 0, fetch: () => new Response(null) });
  const { port } = probe;
  probe.stop(true);
  return port;
};

const serve = async (option: AkanOption, extra: Record<string, string> = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "akan-client-report-"));
  const port = freePort();
  setEnv({ ...env, ...extra, AKAN_RUNTIME_DIR: join(dir, "runtime"), PORT: String(port) });
  const listeners = new Map(processEvents.map((event) => [event, [...process.listeners(event)]]));
  const lib = new AkanLib("clientReportTest", {
    databases: [serverResolverTestModule()],
    services: [],
    scalars: [],
    option,
  });
  const server = new AkanServer("clientReportTest", makeSqliteEnv(dir), "all", lib);
  cleanups.push(async () => {
    await server.stop();
    for (const event of processEvents)
      for (const listener of process.listeners(event))
        if (!listeners.get(event)?.includes(listener)) process.removeListener(event, listener as never);
    TestFolders.removeNow(dir);
  });
  await server.start({ listen: true, schedules: false });
  const origin = `http://127.0.0.1:${port}`;
  return () =>
    fetch(`${origin}/_akan/client-report`, {
      method: "POST",
      headers: { "content-type": "text/plain;charset=UTF-8", origin, "sec-fetch-site": "same-origin" },
      body: JSON.stringify({
        requestId: ClientReportId.sign(pageId),
        routeId: "/:lang/orders/:orderId",
        kind: "error",
        name: "TypeError",
        message: "price was undefined",
      }),
    });
};

test("a server takes a browser report at /_akan/client-report once its option turns reports on, and has no such route without", async () => {
  const reported: [Error, ErrorReportContext][] = [];
  const reporter = (error: Error, context: ErrorReportContext) => void reported.push([error, context]);

  const withoutOption = await serve(new AkanOption().setErrorReporter(reporter));
  const missing = await withoutOption();
  await ErrorReporting.flush();
  expect(missing.status).toBe(404);
  expect(reported).toEqual([]);
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();

  const withOption = await serve(new AkanOption().setErrorReporter(reporter).setClientReport());
  const taken = await withOption();
  await ErrorReporting.flush();
  expect([taken.status, await taken.text(), taken.headers.get("cache-control")]).toEqual([204, "", "no-store"]);
  expect(reported).toHaveLength(1);
  expect(reported[0]?.[0]).toBeInstanceOf(BrowserError);
  expect(reported[0]?.[1]).toMatchObject({ source: "client", traceId: pageId, routeId: "/:lang/orders/:orderId" });
}, 30_000);

test("a server gives a native shell's page an id over the network and takes that page's report with its shell", async () => {
  const reported: [Error, ErrorReportContext][] = [];
  const send = await serve(
    new AkanOption().setErrorReporter((error, context) => void reported.push([error, context])).setClientReport(),
  );
  const url = new URL((await send()).url);
  const shellOrigin = "app://localhost";
  const asked = await fetch(url, { headers: { origin: shellOrigin, "sec-fetch-site": "cross-site" } });
  const requestId = await asked.text();
  const traceId = ClientReportId.verify(requestId);
  const posted = await fetch(url, {
    method: "POST",
    headers: { "content-type": "text/plain;charset=UTF-8", origin: shellOrigin, "sec-fetch-site": "cross-site" },
    body: JSON.stringify({ requestId, kind: "rejection", name: "Error", message: "save failed", shell: "ios" }),
  });
  await ErrorReporting.flush();

  expect([asked.status, asked.headers.get("access-control-allow-origin")]).toEqual([200, shellOrigin]);
  expect(traceId).toMatch(/^[0-9a-f]{32}$/);
  expect([posted.status, posted.headers.get("access-control-allow-origin")]).toEqual([204, shellOrigin]);
  expect(reported.map(([error, context]) => [(error as BrowserError).data.shell, context.traceId])).toEqual([
    [null, pageId],
    ["ios", traceId],
  ]);
}, 30_000);

//? What a browser adds to a request a page sends to its own origin; Bun's `fetch` names no origin.
const asBrowserPageOf = (origin: string) => {
  const send = globalThis.fetch;
  const own = spyOn(globalThis, "fetch").mockImplementation(
    (async (url: string, init: RequestInit = {}) =>
      await send(new URL(url, origin), {
        ...init,
        headers: { "content-type": "text/plain;charset=UTF-8", origin, "sec-fetch-site": "same-origin" },
      })) as typeof fetch,
  );
  cleanups.push(() => own.mockRestore());
};

const csrSiteIn = (dir: string) => {
  const artifactDir = join(dir, ".akan", "artifact");
  mkdirSync(join(artifactDir, "csr"), { recursive: true });
  writeFileSync(
    join(artifactDir, "csr", "index.html"),
    '<!doctype html><html><head></head><body><div id="root"></div>',
  );
  const seeds = [{ routeId: "/:lang/board", pattern: "/:lang/board", seeds: [] }];
  writeFileSync(join(artifactDir, ROUTE_SEED_INDEX_JSON), JSON.stringify({ entries: seeds, globalLayoutFiles: [] }));
  writeFileSync(
    join(artifactDir, "base-artifact.json"),
    JSON.stringify({
      ...{ rscClientUrl: "/_akan/rsc-client.js", vendorMap: {}, pagesBundlePath: "server/pages.js" },
      ...{ pagesBundleBuildId: 1, cssAssets: {}, domains: [], subRoutes: {}, basePaths: [], branches: [] },
      ...{ i18n: DEFAULT_AKAN_I18N, imageConfig: defaultAkanImageConfig, web: { ssr: false, csr: true } },
    }),
  );
};

test("a web page served as CSR reports for as long as its tab is open, five errors each half hour at most", async () => {
  const site = mkdtempSync(join(tmpdir(), "akan-client-report-site-"));
  const cwd = process.cwd();
  cleanups.push(() => {
    process.chdir(cwd);
    TestFolders.removeNow(site);
  });
  csrSiteIn(site);
  process.chdir(site);
  const reported: [Error, ErrorReportContext][] = [];
  const send = await serve(
    new AkanOption()
      .setErrorReporter((error, context) => void reported.push([error, context]))
      .setClientReport({ perAddress: 100 }),
    { AKAN_CSR: "true", NODE_ENV: "production" },
  );
  const { origin } = new URL((await send()).url);
  const opened = await fetch(`${origin}/en/board`, { headers: { "sec-fetch-dest": "document" } });
  const given = /akan-report;desc=([\w.-]+)/.exec(opened.headers.get("server-timing") ?? "")?.[1];
  expect([opened.status, ClientReportId.verify(given)]).toEqual([200, expect.stringMatching(/^[0-9a-f]{32}$/)]);

  asBrowserPageOf(origin);
  const openedAt = Date.now();
  const clock = spyOn(Date, "now").mockReturnValue(openedAt);
  cleanups.push(() => clock.mockRestore());
  const session = new ClientErrorSession(null, given);
  const failFor = async (hours: number) => {
    clock.mockReturnValue(openedAt + hours * 60 * 60_000);
    const due = reported.length + ClientErrorReport.perPageView;
    for (let i = 0; i < 200; i += 1) session.send(new Error(`${hours} h: feed ${i}`), "error", "/:lang/board");
    //? One that arrives after the clock has moved on is given another id.
    while (reported.length < due) await Bun.sleep(5);
    await Bun.sleep(100);
    await ErrorReporting.flush();
  };
  reported.length = 0;
  for (const hours of [0.1, 1.5, 10]) await failFor(hours);

  //? Each report is a request of its own, so those sent together arrive in any order.
  const messages = () => reported.map(([error]) => (error as BrowserError).data.message).sort();
  expect(messages()).toEqual(
    [0.1, 1.5, 10]
      .flatMap((hours) => Array.from({ length: ClientErrorReport.perPageView }, (_, i) => `${hours} h: feed ${i}`))
      .sort(),
  );
  expect(new Set(reported.map(([, { traceId }]) => traceId)).size).toBe(3);

  //? A server started again signs with another key, unless its operator gave it one.
  reported.length = 0;
  clock.mockReturnValue(openedAt + 20 * 60 * 60_000);
  session.send(new Error("before"), "error", "/:lang/board");
  await Bun.sleep(50);
  setEnv({ AKAN_CLIENT_REPORT_KEY: "k".repeat(32) });
  for (const message of ["first after", "second after"]) session.send(new Error(message), "error", "/:lang/board");
  await Bun.sleep(100);
  await ErrorReporting.flush();
  expect(messages()).toEqual(["before", "first after", "second after"]);
}, 30_000);
