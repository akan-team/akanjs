import { afterEach, describe, expect, test } from "bun:test";
import { Logger } from "akanjs/common";
import { HostedAppSocket, type HostedWsData } from "./hostedAppSocket";
import { HostedApps, type HostedAppsOption } from "./hostedApps";

interface Echo {
  pid: number;
  method: string;
  path: string;
  body: string;
  host: string | null;
  forwardedHost: string | null;
  prefix: string | null;
  added: string | null;
  secret: string | null;
  given: string | null;
}

const fixture = { dir: import.meta.dir, entry: "hostedApp.fixture.ts" };
const stops: (() => Promise<void>)[] = [];

const host = (option: Partial<HostedAppsOption> & Pick<HostedAppsOption, "apps">) => {
  const hosted = HostedApps.from([{ path: "/apps", ...option }], new Logger("HostedAppsTest"), "0,0,1");
  if (!hosted) throw new Error("no hosted apps");
  const server: Bun.Server<HostedWsData> = Bun.serve<HostedWsData>({
    port: 0,
    routes: hosted.routes((req, data) => server.upgrade(req, { data })),
    fetch: () => new Response("host", { status: 404 }),
    websocket: {
      open: (ws) => HostedAppSocket.open(ws),
      message: (ws, message) => HostedAppSocket.message(ws, message),
      close: (ws, code, reason) => HostedAppSocket.close(ws, code, reason),
    },
  });
  stops.push(async () => {
    await hosted.stop();
    await server.stop(true);
  });
  return { hosted, origin: `http://localhost:${server.port}`, ws: `ws://localhost:${server.port}` };
};

const until = async (met: () => boolean, ms = 5_000) => {
  const deadline = Date.now() + ms;
  while (!met() && Date.now() < deadline) await Bun.sleep(20);
  return met();
};

afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

describe("HostedApps", () => {
  test("starts an app on its first request and hands it the path under its mount", async () => {
    process.env.HOST_ONLY_SECRET = "host-secret";
    const { hosted, origin } = host({
      apps: { ticket: { ...fixture, env: { HOSTED_FIXTURE_GIVEN: "yes" } } },
      admit: () => ({ "x-added": "by-host" }),
    });
    expect(hosted.running).toEqual([]);
    const first = (await (await fetch(`${origin}/apps/ticket/api/list?page=2`)).json()) as Echo;
    expect(first).toMatchObject({
      method: "GET",
      path: "/api/list?page=2",
      host: "akan-child",
      prefix: "/apps/ticket",
      added: "by-host",
      secret: null,
      given: "yes",
    });
    expect(first.forwardedHost).toStartWith("localhost:");
    expect(hosted.running).toEqual(["ticket"]);
    const root = (await (await fetch(`${origin}/apps/ticket`)).json()) as Echo;
    expect(root).toMatchObject({ path: "/", pid: first.pid });
    const posted = (await (
      await fetch(`${origin}/apps/ticket/api/save`, { method: "POST", body: "payload" })
    ).json()) as Echo;
    expect(posted).toMatchObject({ method: "POST", path: "/api/save", body: "payload", pid: first.pid });
  }, 20_000);

  test("keeps a redirect and the app's cookies under the mount", async () => {
    const { origin } = host({ apps: { ticket: fixture } });
    const redirected = await fetch(`${origin}/apps/ticket/redirect`, { redirect: "manual" });
    expect(redirected.status).toBe(302);
    expect(redirected.headers.get("location")).toBe("/apps/ticket/next?a=1");
    const cookies = (await fetch(`${origin}/apps/ticket/cookie`)).headers.getSetCookie();
    expect(cookies).toEqual([
      "rooted=1; Path=/apps/ticket; HttpOnly",
      "nested=1; Path=/apps/ticket/api",
      "bare=1; Path=/apps/ticket",
    ]);
  }, 20_000);

  test("answers from admit without starting the app, and 404 for a name it does not host", async () => {
    const { hosted, origin } = host({
      apps: (name) => (name === "ticket" ? fixture : null),
      admit: (req) => (req.headers.has("authorization") ? undefined : new Response("sign in", { status: 401 })),
    });
    expect((await fetch(`${origin}/apps/ticket/api`)).status).toBe(401);
    expect((await fetch(`${origin}/apps/wiki/api`)).status).toBe(404);
    expect((await fetch(`${origin}/apps/..%2Fetc/api`)).status).toBe(404);
    expect(hosted.running).toEqual([]);
    expect((await fetch(`${origin}/apps/ticket/api`, { headers: { authorization: "Bearer t" } })).status).toBe(200);
  }, 20_000);

  test("stops an idle app and starts it again on the next request", async () => {
    const { hosted, origin } = host({ apps: { ticket: { ...fixture, idleMs: 150 } } });
    const first = (await (await fetch(`${origin}/apps/ticket/a`)).json()) as Echo;
    expect(await until(() => hosted.running.length === 0)).toBe(true);
    const second = (await (await fetch(`${origin}/apps/ticket/b`)).json()) as Echo;
    expect(second.path).toBe("/b");
    expect(second.pid).not.toBe(first.pid);
  }, 20_000);

  test("leaves an app up while it reports held work", async () => {
    const { hosted, origin } = host({
      apps: { ticket: { ...fixture, idleMs: 100, env: { HOSTED_FIXTURE_HOLD_MS: "900" } } },
    });
    await fetch(`${origin}/apps/ticket/a`);
    await Bun.sleep(500);
    expect(hosted.running).toEqual(["ticket"]);
    expect(await until(() => hosted.running.length === 0)).toBe(true);
  }, 20_000);

  test("relays a socket both ways and keeps the app up while it is open", async () => {
    const { hosted, ws: wsOrigin } = host({ apps: { ticket: { ...fixture, idleMs: 100 } } });
    const received: string[] = [];
    const socket = new WebSocket(`${wsOrigin}/apps/ticket/api/ws?room=1`);
    socket.onmessage = (event) => received.push(String(event.data));
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    socket.send("hello");
    expect(await until(() => received.length === 2)).toBe(true);
    expect(received).toEqual(["open:/api/ws?room=1", "echo:hello"]);
    await Bun.sleep(400);
    expect(hosted.running).toEqual(["ticket"]);
    socket.close();
    expect(await until(() => hosted.running.length === 0)).toBe(true);
  }, 20_000);

  test("holds an app up until a streamed answer ends", async () => {
    const { origin } = host({ apps: { ticket: { ...fixture, idleMs: 50 } } });
    expect(await (await fetch(`${origin}/apps/ticket/slow`)).text()).toBe("abcd");
  }, 20_000);

  test("starts an app again after it exits on its own", async () => {
    const { hosted, origin } = host({ apps: { ticket: fixture } });
    const first = (await (await fetch(`${origin}/apps/ticket/a`)).json()) as Echo;
    await fetch(`${origin}/apps/ticket/exit`);
    expect(await until(() => hosted.running.length === 0)).toBe(true);
    const second = (await (await fetch(`${origin}/apps/ticket/a`)).json()) as Echo;
    expect(second.pid).not.toBe(first.pid);
  }, 20_000);

  test("answers 503 while an app cannot start, without starting it on every request", async () => {
    const { origin } = host({
      apps: { ticket: { ...fixture, env: { HOSTED_FIXTURE_FAIL: "1" } }, gone: { dir: "/nowhere" } },
    });
    const failed = await fetch(`${origin}/apps/ticket/a`, { headers: { accept: "application/json" } });
    expect(failed.status).toBe(503);
    expect(((await failed.json()) as { details: string }).details).toContain("exited 2 before it listened");
    const again = await fetch(`${origin}/apps/ticket/a`);
    expect(again.status).toBe(503);
    expect(await again.text()).toContain("is tried again in");
    const missing = await fetch(`${origin}/apps/gone/a`);
    expect(missing.status).toBe(503);
    expect(await missing.text()).toContain("has no main.js in /nowhere");
  }, 20_000);

  test("runs one app name under two paths as two apps", async () => {
    const hosted = HostedApps.from(
      [
        { path: "/apps", apps: { ticket: fixture } },
        { path: "/trial", apps: { ticket: fixture } },
      ],
      new Logger("HostedAppsTest"),
      "0,0,1",
    );
    if (!hosted) throw new Error("no hosted apps");
    const server = Bun.serve({
      port: 0,
      routes: hosted.routes(() => false),
      fetch: () => new Response(null, { status: 404 }),
    });
    stops.push(async () => {
      await hosted.stop();
      await server.stop(true);
    });
    const origin = `http://localhost:${server.port}`;
    const [first, second] = (await Promise.all(
      ["/apps/ticket/a", "/trial/ticket/a"].map(async (path) => await (await fetch(`${origin}${path}`)).json()),
    )) as Echo[];
    expect(first?.prefix).toBe("/apps/ticket");
    expect(second?.prefix).toBe("/trial/ticket");
    expect(first?.pid).not.toBe(second?.pid);
    expect(hosted.running).toEqual(["ticket", "ticket"]);
  }, 20_000);

  test("refuses a path of `/`, a shared path, and more than one traffic replica", () => {
    const logger = new Logger("HostedAppsTest");
    const option = { path: "/apps", apps: {} };
    expect(HostedApps.from([], logger)).toBeNull();
    expect(() => HostedApps.from([{ ...option, path: "/" }], logger, "0,0,1")).toThrow("needs a path of its own");
    expect(() => HostedApps.from([option, { ...option, path: "apps/" }], logger, "0,0,1")).toThrow("share the path");
    expect(() => HostedApps.from([option], logger, "2,1,0")).toThrow("one traffic replica");
    expect(HostedApps.from([option], logger, "1,1,0")?.paths).toEqual(["/apps"]);
  });
});
