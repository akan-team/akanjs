import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Logger } from "akanjs/common";
import { CallerHops } from "../../signal/callerHops";
import { OwnCall } from "../../signal/ownCall";
import { SignalContext } from "../../signal/signalContext";
import { configureTestEnv } from "../../test/testBaseEnv";
import { TestFolders } from "../../test/testFolders";
import { HostedApps, type HostedAppsOption } from "./hostedApps";
import { HostedAppSocket, type HostedWsData } from "./hostedAppSocket";
import { HostedAppWake } from "./hostedAppWake";

interface Echo {
  pid: number;
  method: string;
  path: string;
  body: string;
  host: string | null;
  forwardedHost: string | null;
  prefix: string | null;
  added: string | null;
  cookie: string | null;
  secret: string | null;
  given: string | null;
  hostHeaders: string[];
  hostContext: unknown;
  byOffice: string | null;
}

configureTestEnv("hostedApps");

const fixture = { dir: import.meta.dir, entry: "hostedApp.fixture.ts" };
const stops: { dir?: string; stop: () => Promise<void> }[] = [];

const host = (
  option: Partial<HostedAppsOption> & Pick<HostedAppsOption, "apps">,
  more: HostedAppsOption[] = [],
  runtimeDir?: string,
) => {
  const hosted = HostedApps.from(
    [{ path: "/apps", ...option }, ...more],
    new Logger("HostedAppsTest"),
    "0,0,1",
    runtimeDir,
  );
  if (!hosted) throw new Error("no hosted apps");
  const server: Bun.Server<HostedWsData> = Bun.serve<HostedWsData>({
    port: 0,
    routes: hosted.routes({ upgrade: (req, data) => server.upgrade(req, { data }) }),
    fetch: () => new Response("host", { status: 404 }),
    websocket: {
      open: (ws) => HostedAppSocket.open(ws),
      message: (ws, message) => HostedAppSocket.message(ws, message),
      close: (ws, code, reason) => HostedAppSocket.close(ws, code, reason),
    },
  });
  stops.push({
    dir: runtimeDir,
    stop: async () => {
      await hosted.stop();
      await server.stop(true);
    },
  });
  return { hosted, origin: `http://localhost:${server.port}`, ws: `ws://localhost:${server.port}` };
};

const until = async (met: () => boolean, ms = 5_000) => {
  const deadline = Date.now() + ms;
  while (!met() && Date.now() < deadline) await Bun.sleep(20);
  return met();
};

//? By folder: the tests with one of their own run side by side, and each ends only its own hosts.
const stopHosts = async (dir?: string) => {
  for (const host of stops.filter((host) => host.dir === dir)) {
    stops.splice(stops.indexOf(host), 1);
    await host.stop();
  }
};

afterEach(() => stopHosts());

describe("HostedApps", () => {
  test("starts an app on its first request and hands it the path under its mount", async () => {
    process.env.HOST_ONLY_SECRET = "host-secret";
    const { hosted, origin } = host({
      apps: { ticket: { ...fixture, env: { HOSTED_FIXTURE_GIVEN: "yes" } } },
      admit: () => ({ headers: { "x-added": "by-host" } }),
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

  test("names the caller to the app, which reads nothing a caller or another host sent under the host's names", async () => {
    const forged = Buffer.from(JSON.stringify({ role: "admin" })).toString("base64url");
    const claims = { "x-akan-host-context": forged, "x-akan-host-token": "guess", "x-akan-host-role": "admin" };
    const caller = { userId: "u1", role: "member", nickname: "민선" };
    const { origin } = host(
      {
        apps: { ticket: fixture, wiki: fixture },
        admit: (req, name) =>
          name === "wiki"
            ? { headers: { "x-akan-host-context": forged, "x-added": "kept" } }
            : { context: req.headers.has("authorization") ? caller : null },
      },
      [{ path: "/other", apps: { ticket: fixture }, admit: () => ({ context: { role: "admin" } }) }],
    );
    const named = (await (
      await fetch(`${origin}/apps/ticket/api`, { headers: { ...claims, authorization: "Bearer session" } })
    ).json()) as Echo;
    expect(named.hostContext).toEqual(caller);
    expect(named.hostHeaders).toEqual(["x-akan-host-context", "x-akan-host-token"]);
    const anonymous = (await (await fetch(`${origin}/apps/ticket/api`, { headers: claims })).json()) as Echo;
    expect(anonymous).toMatchObject({ hostContext: null, hostHeaders: [] });
    const unnamed = (await (await fetch(`${origin}/apps/wiki/api`, { headers: claims })).json()) as Echo;
    expect(unnamed).toMatchObject({ hostContext: null, hostHeaders: [], added: "kept" });
    const other = (await (await fetch(`${origin}/other/ticket/api`)).json()) as Echo;
    expect(other.hostContext).toEqual({ role: "admin" });
    expect(other.pid).not.toBe(named.pid);

    const socket = new WebSocket(`${origin.replace("http", "ws")}/apps/ticket/api/ws`, {
      headers: { ...claims, authorization: "Bearer session" },
    } as unknown as string[]);
    const opened = await new Promise<string>((resolve, reject) => {
      socket.onmessage = (event) => resolve(String(event.data));
      socket.onerror = () => reject(new Error("socket failed"));
    });
    socket.close();
    expect(opened).toBe(`open:/api/ws:${JSON.stringify(caller)}`);
  }, 20_000);

  describe("an app that issues no token for its guarded MCP tools", () => {
    const unsigned = { ...fixture, env: { HOSTED_FIXTURE_MCP_TOOLS: "3" } };
    const saidWhile = async (run: () => Promise<unknown>) => {
      const lines: string[] = [];
      const stop = Logger.addSink(({ message }) => void lines.push(message));
      try {
        await run();
      } finally {
        stop();
      }
      return lines.filter((line) => line.includes("guarded MCP tool(s)"));
    };
    const post = async (url: string, headers: Record<string, string> = {}) =>
      await fetch(url, { method: "POST", body: "{}", headers });

    test("has its host say so once, where a call there got through with no caller named", async () => {
      const { origin } = host({
        apps: { ticket: unsigned },
        admit: (req) => (req.headers.has("x-session") ? { context: { userId: "u1" } } : undefined),
      });
      const quiet = await saidWhile(async () => {
        await post(`${origin}/apps/ticket/api/x`);
        await fetch(`${origin}/apps/ticket/mcp`, { method: "OPTIONS" });
        await post(`${origin}/apps/ticket/mcp`, { "x-session": "s" });
        await post(`${origin}/apps/ticket/mcp`, { authorization: "Bearer own" });
      });
      expect(quiet).toEqual([]);
      const said = await saidWhile(async () => {
        await post(`${origin}/apps/ticket/mcp?a=1`);
        await post(`${origin}/apps/ticket/mcp`);
      });
      expect(said).toHaveLength(1);
      expect(said[0]).toContain("publishes 3 guarded MCP tool(s) at /apps/ticket/mcp");
      expect(said[0]).toContain("`admit` let a call there through without naming its caller");
    }, 20_000);

    test("has its host say so on the first request where there is no admit to name one", async () => {
      const { origin } = host({ apps: { ticket: unsigned } });
      const said = await saidWhile(async () => await fetch(`${origin}/apps/ticket/`));
      expect(said).toHaveLength(1);
      expect(said[0]).toContain("hostApps has no `admit`");
    }, 20_000);

    test("is not spoken of where its host refuses such a call, nor is an app that has nothing to say", async () => {
      const refusing = host({
        apps: { ticket: unsigned },
        admit: (req) => (req.method === "POST" ? new Response("Sign in", { status: 401 }) : undefined),
      });
      const open = host({ apps: { ticket: fixture } });
      const said = await saidWhile(async () => {
        await fetch(`${refusing.origin}/apps/ticket/`);
        await post(`${refusing.origin}/apps/ticket/mcp`);
        await post(`${open.origin}/apps/ticket/mcp`);
      });
      expect(said).toEqual([]);
    }, 20_000);
  });

  test("hands the app what judging the caller's address by another proxy list takes, and nothing a caller made up", async () => {
    const { origin } = host({
      apps: { ticket: { ...fixture, env: { [OwnCall.keyEnv]: "the host's own" } } },
      admit: () => ({ headers: { [CallerHops.header]: "admitted" } }),
    });
    const ask = async (headers: Record<string, string>) =>
      ((await (await fetch(`${origin}/apps/ticket/api`, { headers })).json()) as Echo).byOffice;
    const own = CallerHops.sealed(CallerHops.from(new Headers(), { address: "203.0.113.5" }), "guess");
    try {
      SignalContext.setHttpPeerResolver(() => ({ address: "10.0.0.2", port: 1 }));
      expect(await ask({ "x-forwarded-for": "203.0.113.9, 10.0.0.3" })).toBe("10.0.0.3");
      expect(await ask({ "x-forwarded-for": "203.0.113.9", [CallerHops.header]: own })).toBe("203.0.113.9");
      const socket = new WebSocket(`${origin.replace("http", "ws")}/apps/ticket/api/ws?by`, {
        headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.3" },
      } as unknown as string[]);
      const opened = await new Promise<string>((resolve, reject) => {
        socket.onmessage = (event) => resolve(String(event.data));
        socket.onerror = () => reject(new Error("socket failed"));
      });
      socket.close();
      expect(opened).toBe("open:/api/ws?by10.0.0.3");
      SignalContext.setHttpPeerResolver(() => null);
      expect(await ask({ "x-forwarded-for": "203.0.113.9", [CallerHops.header]: own })).toBeNull();
    } finally {
      SignalContext.setHttpPeerResolver(null);
    }
  }, 20_000);

  test("keeps a redirect and the app's cookies under the mount", async () => {
    const { origin } = host({ apps: { ticket: fixture } });
    const redirected = await fetch(`${origin}/apps/ticket/redirect`, { redirect: "manual" });
    expect(redirected.status).toBe(302);
    expect(redirected.headers.get("location")).toBe("/apps/ticket/next?a=1");
    const own = await fetch(`${origin}/apps/ticket/redirect-own`, { redirect: "manual" });
    expect(own.headers.get("location")).toBe(`${origin}/apps/ticket/en/?a=1`);
    const out = await fetch(`${origin}/apps/ticket/redirect-out`, { redirect: "manual" });
    expect(out.headers.get("location")).toBe("http://other.example/en/?a=1");
    const answered = await fetch(`${origin}/apps/ticket/cookie`);
    const cookies = answered.headers.getSetCookie();
    expect(cookies).toEqual([
      "rooted=1; HttpOnly; Path=/apps/ticket",
      "nested=1; Path=/apps/ticket/api",
      "bare=1; Path=/apps/ticket",
      "__Host-akan|%2Fapps%2Fticket|jwt:ticket=t; Secure; HttpOnly; Path=/",
      "twice=1; HttpOnly; Path=/apps/ticket/x",
      "glued=1; Path=/apps/ticket",
      "dotted=1; Path=/apps/ticket",
      "valueless=1; HttpOnly; Path=/apps/ticket",
      "long=1; Path=/apps/ticket",
    ]);
    expect(answered.headers.get("service-worker-allowed")).toBeNull();
    const sent = await fetch(`${origin}/apps/ticket/api`, {
      headers: {
        cookie:
          "theme=dark; __Host-akan|%2Fapps%2Fticket|jwt:ticket=t; __Host-akan|%2Fapps%2Fwiki|jwt:wiki=w; __Host-jwt:host=h; __Host-jwt:ticket=planted; \u00a0__Host-akan|%2Fapps%2Fticket|jwt:ticket=spaced",
      },
    });
    //? Security: a name behind U+00A0 is no `__Host-` cookie to a browser, so another subdomain can set it.
    expect(((await sent.json()) as Echo).cookie).toBe(
      "theme=dark; __Host-jwt:host=h; \u00a0__Host-akan|%2Fapps%2Fticket|jwt:ticket=spaced; __Host-jwt:ticket=t",
    );
  }, 20_000);

  test("refuses a path whose dot segments leave the mount, before admit reads it", async () => {
    const admitted: string[] = [];
    const { hosted, origin } = host({
      apps: { ticket: fixture },
      admit: (req) => void admitted.push(new URL(req.url).pathname),
    });
    const raw = async (target: string) => {
      const { port } = new URL(origin);
      const answer = Promise.withResolvers<string>();
      const socket = await Bun.connect({
        hostname: "localhost",
        port: Number(port),
        socket: { data: (_, chunk) => answer.resolve(chunk.toString()), error: (_, error) => answer.reject(error) },
      });
      socket.write(`GET ${target} HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: close\r\n\r\n`);
      try {
        return (await answer.promise).split("\r\n", 1)[0];
      } finally {
        socket.end();
      }
    };
    expect(await raw("/apps/../zzzzzticket/admin/x")).toContain("404");
    expect(await raw("/apps/%2e%2e/zzzzzticket/admin/x")).toContain("404");
    expect(await raw("/apps/Ticket/admin/x")).toContain("404");
    expect(admitted).toEqual([]);
    expect(hosted.running).toEqual([]);
    expect(await raw("/apps/ticket/admin/x")).toContain("200");
    expect(admitted).toEqual(["/apps/ticket/admin/x"]);
  }, 20_000);

  test("answers from admit without starting the app, and 404 for a name it does not host", async () => {
    const { hosted, origin } = host({
      apps: (name) => (name === "ticket" ? fixture : null),
      admit: (req) => (req.headers.has("authorization") ? undefined : new Response("sign in", { status: 401 })),
    });
    const signedIn = { headers: { authorization: "Bearer t" } };
    expect((await fetch(`${origin}/apps/ticket/api`)).status).toBe(401);
    expect((await fetch(`${origin}/apps/wiki/api`)).status).toBe(401);
    expect((await fetch(`${origin}/apps/wiki/api`, signedIn)).status).toBe(404);
    expect((await fetch(`${origin}/apps/..%2Fetc/api`)).status).toBe(404);
    expect(hosted.running).toEqual([]);
    expect((await fetch(`${origin}/apps/ticket/api`, signedIn)).status).toBe(200);
  }, 20_000);

  describe("a segment admit takes off the path", () => {
    const pass = "~eyJhbGciOiJIUzI1NiJ9.eyJ1IjoiMSJ9.a-b_c";
    const admit: HostedAppsOption["admit"] = (req) => {
      const segment = new URL(req.url).pathname.split("/")[3] ?? "";
      if (!segment.startsWith("~")) return undefined;
      return { segment, context: { pass: segment.slice(1) }, frameAncestors: ["app://localhost"] };
    };
    const echo = async (url: string, init?: RequestInit) => (await (await fetch(url, init)).json()) as Echo;

    test("leaves it in the mount, on one process with the plain path", async () => {
      const { origin, ws } = host({ apps: { ticket: fixture }, admit });
      const plain = await echo(`${origin}/apps/ticket/api/list`);
      expect(plain).toMatchObject({ path: "/api/list", prefix: "/apps/ticket", hostContext: null });
      expect(await echo(`${origin}/apps/ticket/${pass}/api/list?page=2`)).toMatchObject({
        pid: plain.pid,
        path: "/api/list?page=2",
        prefix: `/apps/ticket/${pass}`,
        hostContext: { pass: pass.slice(1) },
      });
      expect(await echo(`${origin}/apps/ticket/${pass}`)).toMatchObject({ path: "/" });

      const location = async (path: string) =>
        (await fetch(`${origin}/apps/ticket/${pass}${path}`, { redirect: "manual" })).headers.get("location");
      expect(await location("/redirect")).toBe(`/apps/ticket/${pass}/next?a=1`);
      expect(await location("/redirect-own")).toBe(`${origin}/apps/ticket/${pass}/en/?a=1`);
      expect(await location("/redirect-out")).toBe("http://other.example/en/?a=1");

      const socket = new WebSocket(`${ws}/apps/ticket/${pass}/api/ws`);
      const opened = await new Promise<string>((resolve, reject) => {
        socket.onmessage = (event) => resolve(String(event.data));
        socket.onerror = () => reject(new Error("socket failed"));
      });
      socket.close();
      expect(opened).toBe(`open:/api/ws:${JSON.stringify({ pass: pass.slice(1) })}`);
    }, 20_000);

    test("keeps it out of the app's cookies, which every pass and the plain path share", async () => {
      const { origin } = host({ apps: { ticket: fixture }, admit });
      const cookies = (await fetch(`${origin}/apps/ticket/${pass}/cookie`)).headers.getSetCookie();
      expect(cookies.filter((cookie) => cookie.includes(pass))).toEqual([]);
      expect(cookies.slice(0, 4)).toEqual([
        "rooted=1; HttpOnly; Path=/apps/ticket",
        "nested=1; Path=/apps/ticket",
        "bare=1; Path=/apps/ticket",
        "__Host-akan|%2Fapps%2Fticket|jwt:ticket=t; Secure; HttpOnly; Path=/",
      ]);
      const sent = { headers: { cookie: "__Host-akan|%2Fapps%2Fticket|jwt:ticket=t" } };
      expect((await echo(`${origin}/apps/ticket/${pass}/api`, sent)).cookie).toBe("__Host-jwt:ticket=t");
    }, 20_000);

    test("lets the origins admit names frame that response alone", async () => {
      const { origin } = host({ apps: { ticket: fixture }, admit });
      const passed = await fetch(`${origin}/apps/ticket/${pass}/page`);
      expect(passed.headers.get("content-security-policy")).toBe(
        "frame-ancestors 'self' app://localhost; base-uri 'self'; script-src 'self' 'nonce-n1'",
      );
      expect(passed.headers.get("x-frame-options")).toBeNull();
      const plain = await fetch(`${origin}/apps/ticket/page`);
      expect(plain.headers.get("content-security-policy")).toBe(
        "frame-ancestors 'self'; base-uri 'self'; script-src 'self' 'nonce-n1'",
      );
      expect(plain.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    }, 20_000);

    test("answers 500 for one the path does not hold there, and for an origin that is not one, before the app starts", async () => {
      let admitted: ReturnType<NonNullable<HostedAppsOption["admit"]>>;
      const { origin, hosted } = host({ apps: { ticket: fixture }, admit: () => admitted });
      for (const segment of ["", "~other", "api", "a/b", `${pass}/api`, pass.slice(0, -1), "..", "%7Ea"]) {
        admitted = { segment };
        expect([segment, (await fetch(`${origin}/apps/ticket/${pass}/api/list`)).status]).toEqual([segment, 500]);
      }
      for (const source of ["", "a b", "app://localhost; script-src *", "app://localhost, default-src *", "'none'"]) {
        admitted = { frameAncestors: ["app://localhost", source] };
        expect([source, (await fetch(`${origin}/apps/ticket/page`)).status]).toEqual([source, 500]);
      }
      expect(hosted.running).toEqual([]);
    }, 20_000);
  });

  test("starts a copy of the app per tenant admit names, each with the spec asked for that tenant", async () => {
    const asked: [string, string | null][] = [];
    const { hosted, origin } = host(
      {
        apps: (name, tenant) => {
          asked.push([name, tenant]);
          if (name !== "ticket") return null;
          return tenant === "blocked" ? null : { ...fixture, env: { HOSTED_FIXTURE_GIVEN: tenant ?? "shared" } };
        },
        admit: (req) => ({ tenant: req.headers.get("x-org") ?? undefined, context: { org: req.headers.get("x-org") } }),
      },
      [{ path: "/fixed", apps: { ticket: fixture }, admit: () => ({ tenant: "acme" }) }],
    );
    const as = async (org?: string) =>
      (await (await fetch(`${origin}/apps/ticket/api`, { headers: org ? { "x-org": org } : {} })).json()) as Echo;
    const [acme, zeta, shared] = [await as("acme"), await as("zeta"), await as()];
    expect([acme.given, zeta.given, shared.given]).toEqual(["acme", "zeta", "shared"]);
    expect(new Set([acme.pid, zeta.pid, shared.pid]).size).toBe(3);
    expect(acme.hostContext).toEqual({ org: "acme" });
    expect((await as("acme")).pid).toBe(acme.pid);
    expect(acme.prefix).toBe("/apps/ticket");
    expect([...hosted.running].sort((a, b) => a.localeCompare(b))).toEqual(["ticket", "ticket@acme", "ticket@zeta"]);
    expect(asked).toEqual([
      ["ticket", "acme"],
      ["ticket", "zeta"],
      ["ticket", null],
    ]);

    expect((await fetch(`${origin}/apps/ticket/api`, { headers: { "x-org": "blocked" } })).status).toBe(404);
    expect((await fetch(`${origin}/apps/ticket/api`, { headers: { "x-org": "../etc" } })).status).toBe(500);
    expect((await fetch(`${origin}/fixed/ticket/api`)).status).toBe(500);
    expect(hosted.running).toHaveLength(3);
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
      apps: { ticket: { ...fixture, idleMs: 100, env: { HOSTED_FIXTURE_HOLD_MS: "3000" } } },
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
    const logged: string[] = [];
    const unsink = Logger.addSink(({ message }) => void logged.push(message));
    stops.push({ stop: async () => void unsink() });
    const { origin } = host({
      apps: { ticket: { ...fixture, env: { HOSTED_FIXTURE_FAIL: "1" } }, gone: { dir: "/nowhere" } },
    });
    const failed = await fetch(`${origin}/apps/ticket/a`, { headers: { accept: "application/json" } });
    expect(failed.status).toBe(503);
    expect(((await failed.json()) as { details: string }).details).toBe(
      'The hosted app "ticket" is not available right now.',
    );
    const again = await fetch(`${origin}/apps/ticket/a`);
    expect(again.status).toBe(503);
    const missing = await fetch(`${origin}/apps/gone/a`);
    expect(missing.status).toBe(503);
    expect(await missing.text()).toBe('The hosted app "gone" is not available right now.');
    expect(logged.some((line) => line.includes("exited 2 before it listened"))).toBe(true);
    expect(logged.some((line) => line.includes(`has no main.js in ${path.resolve("/nowhere")}`))).toBe(true);
    expect(logged.filter((line) => line.includes("exited 2 before it listened"))).toHaveLength(1);
  }, 20_000);

  test("a host that stops does not wait for an app still starting", async () => {
    const { hosted, origin } = host({
      apps: { ticket: { ...fixture, env: { HOSTED_FIXTURE_READY_DELAY_MS: "8000" } } },
    });
    const asked = fetch(`${origin}/apps/ticket/a`).then((res) => res.status);
    await Bun.sleep(300);
    const since = Date.now();
    await hosted.stop(500);
    expect(Date.now() - since).toBeLessThan(2_500);
    expect(await asked).toBe(503);
  }, 20_000);

  test("an app told to stay up for longer than a timer can count stays up", async () => {
    const { hosted, origin } = host({
      apps: {
        forever: { ...fixture, idleMs: Number.POSITIVE_INFINITY },
        month: { ...fixture, idleMs: 30 * 24 * 60 * 60 * 1000 },
      },
    });
    await fetch(`${origin}/apps/forever/a`);
    await fetch(`${origin}/apps/month/a`);
    await Bun.sleep(600);
    expect([...hosted.running].sort((a, b) => a.localeCompare(b))).toEqual(["forever", "month"]);
  }, 20_000);

  test.concurrent("starts a stopped app again for the work it named, and leaves one up whose work is near", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "akan-hosted-wake-"));
    const boots = path.join(dir, "boots");
    const waking = (wakeInMs: number) => ({
      ...fixture,
      idleMs: 100,
      env: { HOSTED_FIXTURE_WAKE_IN_MS: String(wakeInMs), HOSTED_FIXTURE_BOOT_FILE: boots },
    });
    const bootCount = async () => (await Bun.file(boots).text()).trim().split("\n").length;
    try {
      //? The host starts an app sooner the longer its last start took, so `far` is as far off as this machine is slow.
      const since = performance.now();
      await fetch(`${host({ apps: { probe: fixture } }, [], dir).origin}/apps/probe/a`);
      const farMs = 6_000 + 3 * (performance.now() - since);
      const { hosted, origin } = host({ apps: { far: waking(farMs), near: waking(3_000) } }, [], dir);
      await fetch(`${origin}/apps/far/a`);
      await fetch(`${origin}/apps/near/a`);
      expect(await until(() => hosted.running.join() === "near")).toBe(true);
      expect(await bootCount()).toBe(2);
      expect(await until(() => hosted.running.includes("far"), farMs)).toBe(true);
      expect(await bootCount()).toBe(3);
      expect(hosted.running).toContain("near");
    } finally {
      await stopHosts(dir);
      await TestFolders.remove(dir);
    }
  }, 40_000);

  //? Windows has no signal that freezes a process, which is how the app is kept from answering here.
  test.concurrent.skipIf(process.platform === "win32")(
    "keeps the wake time an app named while running when the app no longer answers at the stop",
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), "akan-hosted-silent-"));
      try {
        const { hosted, origin } = host(
          { apps: { ticket: { ...fixture, idleMs: 0, env: { HOSTED_FIXTURE_WAKE_IN_MS: "60000" } } } },
          [],
          dir,
        );
        const { pid } = (await (await fetch(`${origin}/apps/ticket/a`)).json()) as Echo;
        await Bun.sleep(200);
        //? Frozen as an app is that got the host's signal too: it answers no ask on its way down.
        process.kill(pid, "SIGSTOP");
        const before = Date.now();
        await hosted.stop(200);
        const [file] = (await readdir(dir)).filter((name) => name.endsWith(".wake"));
        const saved = (await Bun.file(path.join(dir, file ?? "none")).json()) as { wakeAt: number; startMs: number };
        expect(saved.wakeAt).toBeGreaterThan(before + 50_000);
        expect(saved.startMs).toBeGreaterThan(0);
      } finally {
        await stopHosts(dir);
        await TestFolders.remove(dir);
      }
    },
    20_000,
  );

  test.concurrent("starts an app that exited for the work it had named, with no request", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "akan-hosted-crash-"));
    const boots = path.join(dir, "boots");
    try {
      const env = { HOSTED_FIXTURE_WAKE_IN_MS: "4000", HOSTED_FIXTURE_BOOT_FILE: boots };
      const { hosted, origin } = host({ apps: { ticket: { ...fixture, idleMs: 0, env } } }, [], dir);
      await fetch(`${origin}/apps/ticket/a`);
      await Bun.sleep(200);
      await fetch(`${origin}/apps/ticket/exit`);
      expect(await until(() => hosted.running.length === 0)).toBe(true);
      expect(await until(() => hosted.running.length === 1, 6_000)).toBe(true);
      expect((await Bun.file(boots).text()).trim().split("\n")).toHaveLength(2);
    } finally {
      await stopHosts(dir);
      await TestFolders.remove(dir);
    }
  }, 30_000);

  test.concurrent("starts an app once more when it exits after the time it had named, to learn its next", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "akan-hosted-late-"));
    const boots = path.join(dir, "boots");
    try {
      const env = { HOSTED_FIXTURE_WAKE_IN_MS: "300", HOSTED_FIXTURE_BOOT_FILE: boots };
      const { hosted, origin } = host({ apps: { ticket: { ...fixture, idleMs: 0, env } } }, [], dir);
      await fetch(`${origin}/apps/ticket/a`);
      await Bun.sleep(700);
      await fetch(`${origin}/apps/ticket/exit`);
      expect(await until(() => hosted.running.length === 0)).toBe(true);
      expect(await until(() => hosted.running.length === 1, 8_000)).toBe(true);
      expect((await Bun.file(boots).text()).trim().split("\n")).toHaveLength(2);
    } finally {
      await stopHosts(dir);
      await TestFolders.remove(dir);
    }
  }, 30_000);

  test.concurrent("a wake record whose app the lookup throws on leaves the other apps restored", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "akan-hosted-throw-"));
    try {
      for (const name of ["broken", "ticket"])
        await Bun.write(
          path.join(dir, `akan-hosted-${name === "broken" ? "0a" : "0b"}.wake`),
          JSON.stringify({ mount: `/apps/${name}`, tenant: null, wakeAt: Date.now() + 500, startMs: 100 }),
        );
      const { hosted } = host(
        {
          apps: (name) => {
            if (name === "broken") throw new Error("lookup failed");
            return fixture;
          },
        },
        [],
        dir,
      );
      await hosted.restore();
      expect(await until(() => hosted.running.includes("ticket"), 5_000)).toBe(true);
    } finally {
      await stopHosts(dir);
      await TestFolders.remove(dir);
    }
  }, 20_000);

  test.concurrent("a restarted host starts an app ahead of its wake time by what its last start took, or by the most it allows", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "akan-hosted-lead-"));
    const record = async (id: string, mount: string, inMs: number, startMs?: number) =>
      await Bun.write(
        path.join(dir, `akan-hosted-${id}.wake`),
        JSON.stringify({ mount, tenant: null, wakeAt: Date.now() + inMs, ...(startMs ? { startMs } : {}) }),
      );
    try {
      await record("0000000001", "/apps/timed", 8_000, 200);
      await record("0000000002", "/apps/untimed", 25_000);
      await record("0000000003", "/apps-sub/nested", 25_000);
      const { hosted } = host(
        { apps: { timed: fixture, untimed: fixture } },
        [{ path: "/apps-sub", apps: { nested: fixture } }],
        dir,
      );
      await hosted.restore();
      expect(await until(() => hosted.running.length === 2)).toBe(true);
      expect([...hosted.running].sort((a, b) => a.localeCompare(b))).toEqual(["nested", "untimed"]);
      expect(await until(() => hosted.running.includes("timed"), 8_000)).toBe(true);
    } finally {
      await stopHosts(dir);
      await TestFolders.remove(dir);
    }
  }, 30_000);

  test.concurrent("a host that starts over a tenant's recorded wake time starts that tenant's copy", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "akan-hosted-tenant-"));
    const boots = path.join(dir, "boots");
    const option = {
      apps: (name: string, tenant: string | null) =>
        name === "ticket" && tenant
          ? {
              ...fixture,
              idleMs: 100,
              env: { HOSTED_FIXTURE_WAKE_IN_MS: "3500", HOSTED_FIXTURE_BOOT_FILE: `${boots}-${tenant}` },
            }
          : null,
      admit: () => ({ tenant: "acme" }),
    };
    try {
      const first = host(option, [], dir);
      expect((await fetch(`${first.origin}/apps/ticket/api`)).status).toBe(200);
      await stopHosts(dir);

      const second = host(option, [], dir);
      await second.hosted.restore();
      expect(second.hosted.running).toEqual([]);
      expect(await until(() => second.hosted.running.includes("ticket@acme"), 5_000)).toBe(true);
      expect((await Bun.file(`${boots}-acme`).text()).trim().split("\n")).toHaveLength(2);
    } finally {
      await stopHosts(dir);
      await TestFolders.remove(dir);
    }
  }, 30_000);

  test.concurrent("a host that starts over an app's recorded wake time starts the app for it", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "akan-hosted-restore-"));
    const boots = path.join(dir, "boots");
    const apps = {
      ticket: {
        ...fixture,
        idleMs: 100,
        env: { HOSTED_FIXTURE_WAKE_IN_MS: "3500", HOSTED_FIXTURE_BOOT_FILE: boots },
      },
    };
    const wakeFiles = async () => (await readdir(dir)).filter((file) => file.endsWith(".wake"));
    try {
      const first = host({ apps }, [], dir);
      await fetch(`${first.origin}/apps/ticket/a`);
      await stopHosts(dir);
      expect(await wakeFiles()).toHaveLength(1);

      const second = host({ apps }, [], dir);
      expect(second.hosted.running).toEqual([]);
      await second.hosted.restore();
      expect(await until(() => second.hosted.running.length === 1, 5_000)).toBe(true);
      expect((await Bun.file(boots).text()).trim().split("\n")).toHaveLength(2);
      //? Kept while the app runs, as the time it named next: a host that is killed has no stop to write it at.
      const [kept = "none"] = await wakeFiles();
      await Bun.sleep(300);
      const saved = (await Bun.file(path.join(dir, kept)).json()) as { wakeAt: number };
      expect(saved.wakeAt).toBeGreaterThan(Date.now() + 1_000);

      await Bun.write(path.join(dir, "akan-hosted-0123456789.wake"), JSON.stringify({ mount: "/gone/x", wakeAt: 1 }));
      await second.hosted.restore();
      expect(await wakeFiles()).toEqual([kept]);
    } finally {
      await stopHosts(dir);
      await TestFolders.remove(dir);
    }
  }, 20_000);

  test("records work an app took on while running, where a kill leaves it", async () => {
    const refreshMs = HostedAppWake.refreshMs;
    HostedAppWake.refreshMs = 300;
    const dir = await mkdtemp(path.join(tmpdir(), "akan-hosted-midrun-"));
    const wakeFiles = async () => (await readdir(dir)).filter((file) => file.endsWith(".wake"));
    try {
      const { hosted, origin } = host({ apps: { ticket: { ...fixture, idleMs: 0 } } }, [], dir);
      const { pid } = (await (await fetch(`${origin}/apps/ticket/a`)).json()) as Echo;
      await Bun.sleep(300);
      expect(await wakeFiles()).toEqual([]);
      const before = Date.now();
      await fetch(`${origin}/apps/ticket/work?in=60000`);
      await Bun.sleep(900);
      const [file = "none"] = await wakeFiles();
      const saved = (await Bun.file(path.join(dir, file)).json()) as { wakeAt: number };
      expect(saved.wakeAt).toBeGreaterThanOrEqual(before + 60_000);
      process.kill(pid, "SIGKILL");
      expect(await until(() => hosted.running.length === 0)).toBe(true);
      expect(await wakeFiles()).toEqual([file]);
    } finally {
      HostedAppWake.refreshMs = refreshMs;
      await stopHosts(dir);
      await TestFolders.remove(dir);
    }
  }, 20_000);

  test("runs one app name under two paths as two apps", async () => {
    const { hosted, origin } = host({ apps: { ticket: fixture } }, [{ path: "/trial", apps: { ticket: fixture } }]);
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
    expect(() => HostedApps.from([{ ...option, path: "/my apps" }], logger, "0,0,1")).toThrow("must be path segments");
    expect(() => HostedApps.from([option, { ...option, path: "/apps/sub" }], logger, "0,0,1")).toThrow(
      "lies under another hostApps path",
    );
    expect(() => HostedApps.from([option, { ...option, path: "apps/" }], logger, "0,0,1")).toThrow("share the path");
    expect(() => HostedApps.from([option], logger, "2,1,0")).toThrow("one traffic replica");
    expect(HostedApps.from([option], logger, "1,1,0")?.paths).toEqual(["/apps"]);
  });
});
