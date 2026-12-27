import { describe, expect, test } from "bun:test";
import path from "node:path";
import { CARRIED_SERVER } from "akanjs/native/config";
import { resolveAcl } from "../../native/packages/cli/src/lib/acl";
import { type ResolvedAcl, withCarriedServer } from "../../native/packages/core/src/acl";
import { createDispatcher } from "../../native/packages/desktop/src/dispatcher";
import { createLifecycle } from "../../native/packages/desktop/src/lifecycle";
import { createServerStatus } from "../../native/packages/desktop/src/server";
import transfersManifest from "../../native/plugins/transfers/native-plugin.json";
import { createDesktopTransfers } from "../../native/plugins/transfers/src/desktop";
import type { AkanNativeTarget } from "../akanConfig";
import { tempDirs } from "../test/testHelpers";
import { NativeConfig } from "./nativeConfig";

const makeTempRoot = tempDirs("akan-carried-server-");

const build = (csp?: AkanNativeTarget["csp"], carried = true) => {
  const { config } = NativeConfig.build({
    appPath: "/repo/apps/minimal",
    target: {
      name: "default",
      appName: "minimal",
      appId: "com.minimal.dev.app",
      version: "0.0.1",
      buildNum: 1,
      background: ["transfers"],
      csp,
    },
    webDir: "/web",
    contributions: [],
    locales: ["en"],
    platform: "macos",
    publicEnv: { AKAN_PUBLIC_ENV: "main" },
    ...(carried ? { desktopServer: { dir: "/srv", entry: "main.js", env: {} } } : {}),
  });
  const permissions = (config.capabilities?.[0]?.permissions ?? []).filter(
    (permission) => typeof permission !== "string" && permission.identifier === "transfers:default",
  );
  const plugin = { spec: "transfers", dir: "/plugins/transfers", manifest: transfersManifest as never };
  return { config, acl: resolveAcl([{ identifier: "app", permissions }], [plugin], "macos") };
};
const urlsOf = (acl: ResolvedAcl) =>
  acl.grants.filter(({ plugin }) => plugin === "transfers").flatMap(({ allow = [] }) => allow.map(({ url }) => url));

const serve = (name: string, seen: string[], port = 0) =>
  Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch: (request) => {
      const { pathname, searchParams } = new URL(request.url);
      seen.push(`${name}${pathname}`);
      const to = searchParams.get("to");
      return to ? Response.redirect(to) : new Response(name);
    },
  });

const launch = (acl: ResolvedAcl, dir: string, server?: URL) => {
  const { status, setUrl } = createServerStatus();
  if (server) setUrl(server.origin);
  const lifecycle = createLifecycle({
    quitOnLastWindowClosed: true,
    exit: () => undefined,
    cancelSessionEnd: () => undefined,
    hideWindow: async () => undefined,
  });
  const ends: { id: string; result: string }[] = [];
  const base = (name: string) => path.join(dir, name);
  const dispatcher = createDispatcher(
    [
      createDesktopTransfers({
        dirsFor: () => ({
          data: base("data"),
          cache: base("cache"),
          documents: base("documents"),
          temp: base("temp"),
        }),
        retryAfter: 10,
        pageStarts: 10,
      }),
    ],
    {
      app: { id: "com.minimal.dev.app", name: "minimal", version: "0.0.1", build: 1 },
      appDataDir: base("state"),
      appLocalDataDir: base("local"),
      emit: (_window, message) => {
        const { event, data } = message as { event?: string; data?: { id: string; result: string } };
        if (event === "end" && data) ends.push(data);
      },
      registerFile: () => ({ url: "", mime: "", size: 0 }),
      server: server ? status : null,
      lifecycle,
    },
    { acl: server ? withCarriedServer(acl, server.origin) : acl },
  );
  const send = async (plugin: string, method: string, args: object) => {
    const answer = await dispatcher.handle(JSON.stringify({ v: 1, id: 1, plugin, method, args }));
    return answer.ok ? "started" : answer.error.code;
  };
  return {
    ends,
    listen: () => send("transfers", "$listen", { event: "end" }),
    download: (url: string) => send("transfers", "download", { url, to: { base: "data", path: "file" } }),
    quit: () => lifecycle.quit(0),
  };
};

describe("the server a desktop app carries, among the servers of transfers", () => {
  test("is named without a port in the build, and a port the app names itself stays", () => {
    expect(build().config.security?.csp).toMatchObject({
      "connect-src": expect.arrayContaining(["http://127.0.0.1:*"]),
    });
    expect(urlsOf(build().acl)).toEqual(["https://*:*", CARRIED_SERVER]);
    expect(urlsOf(build({ "connect-src": ["http://127.0.0.1:9100"] }).acl)).toEqual([
      "https://*:*",
      CARRIED_SERVER,
      "http://127.0.0.1:9100",
    ]);
    expect(urlsOf(build("connect-src 'self' http://127.0.0.1:*").acl)).toEqual([CARRIED_SERVER]);
    expect(urlsOf(build(undefined, false).acl)).toEqual(["https://*:*"]);
  });

  test("is reached at its own port once it runs, and nowhere before", async () => {
    const seen: string[] = [];
    using own = serve("own", seen);
    using other = serve("other", seen);
    const { acl } = build();

    const before = launch(acl, await makeTempRoot());
    expect(await before.download(`${own.url.origin}/file`)).toBe("NOT_ALLOWED");

    const running = launch(acl, await makeTempRoot(), own.url);
    await running.listen();
    expect(await running.download(`${other.url.origin}/file`)).toBe("NOT_ALLOWED");
    expect(seen).toEqual([]);
    expect(await running.download(`${own.url.origin}/file`)).toBe("started");
    while (running.ends.length < 1) await Bun.sleep(5);
    expect(await running.download(`${own.url.origin}/away?to=${other.url.origin}/file`)).toBe("started");
    while (running.ends.length < 2) await Bun.sleep(5);
    expect(running.ends.map(({ result }) => result)).toEqual(["done", "failed"]);
    expect(seen).toEqual(["own/file", "own/away"]);
  });

  test("is where a transfer goes on that a quit cut short, whatever port it has by then", async () => {
    const seen: string[] = [];
    const { acl } = build();
    const dir = await makeTempRoot();
    const asked = Promise.withResolvers<void>();
    const before = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => {
        asked.resolve();
        return new Promise<Response>(() => undefined);
      },
    });
    const { port, url } = before;
    const first = launch(acl, dir, url);
    expect(await first.download(`${url.origin}/file`)).toBe("started");
    await asked.promise;
    await first.quit();
    await before.stop(true);

    using last = serve("last", seen, port);
    using own = serve("own", seen);
    const next = launch(acl, dir, own.url);
    await next.listen();
    while (next.ends.length < 1) await Bun.sleep(5);
    expect(next.ends).toMatchObject([{ result: "done", url: `${own.url.origin}/file` }]);
    expect(seen).toEqual(["own/file"]);
    expect(last.port).toBe(port);
  });
});
