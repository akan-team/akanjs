import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Logger } from "akanjs/common";
import { CrossSiteGuard } from "akanjs/signal";
import { enclosedCallContract } from "../../common/enclosedCall";
import { configureTestEnv } from "../../test/testBaseEnv";
import { TestFolders } from "../../test/testFolders";
import { UnixSocketPath } from "../lifecycle/unixSocketPath";
import { HostedApp } from "./hostedApp";
import { HostedApps } from "./hostedApps";
import type { HostedWsData } from "./hostedAppSocket";

configureTestEnv("hostedEnclosedCall");

describe("a read of an app that another server hosts", () => {
  const headers = { accept: "application/json", authorization: "Bearer mallory" };
  let dir = "";
  let hosted: HostedApps | null = null;
  let server: Bun.Server<HostedWsData>;

  beforeAll(async () => {
    CrossSiteGuard.configure({ enclosedCalls: true });
    dir = await mkdtemp(path.join(tmpdir(), "akan-he-"));
    const env = {
      AKAN_TEST_ENCLOSED_CALL_DIR: dir,
      AKAN_PUBLIC_APP_NAME: "enclosedCallTest",
      AKAN_PUBLIC_REPO_NAME: "akan",
      AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
      AKAN_PUBLIC_ENV: "testing",
      AKAN_PUBLIC_OPERATION_MODE: "cloud",
      SERVER_MODE: "all",
    };
    const real = { dir: import.meta.dir, entry: "hostedEnclosedCall.instance.ts", startTimeoutMs: 45_000, env };
    hosted = HostedApps.from(
      [
        {
          path: "/apps",
          apps: { real, echo: { dir: import.meta.dir, entry: "hostedApp.fixture.ts" } },
          admit: (req, name) =>
            name === "real"
              ? { headers: { authorization: "Bearer host" } }
              : { context: req.headers.has("authorization") ? { role: "member" } : null },
        },
      ],
      new Logger("HostedEnclosedCallTest"),
      "0,0,1",
      path.join(dir, "run"),
    );
    server = Bun.serve<HostedWsData>({
      port: 0,
      routes: hosted?.routes({ upgrade: () => false }),
      fetch: () => new Response("host", { status: 404 }),
      websocket: { message: () => undefined },
    });
  });
  afterAll(async () => {
    CrossSiteGuard.reset();
    await hosted?.stop();
    await server.stop(true);
    await TestFolders.remove(dir);
  }, 20_000);

  const mineOf = (app: string) => `/apps/${app}/api/mine`;
  const enclosedMineOf = (app: string) => enclosedCallContract.addressOf(`/apps/${app}/api`, "GET", mineOf(app));
  test.each<[string, (app: string) => string, RequestInit]>([
    ["by itself", mineOf, { headers }],
    [
      "enclosed",
      enclosedMineOf,
      {
        method: "POST",
        headers: { origin: "app://localhost", "content-type": enclosedCallContract.type },
        body: enclosedCallContract.seal({ headers, body: "" }),
      },
    ],
  ])(
    "is made in the name its host gives the caller, %s",
    async (_, addressOf, init) => {
      const real = await fetch(`http://localhost:${server.port}${addressOf("real")}`, init);
      const echo = await fetch(`http://localhost:${server.port}${addressOf("echo")}`, init);
      const names = [((await real.json()) as { account: string }).account, (await echo.json()).hostContext];
      expect(names).toEqual(["host", { role: "member" }]);
    },
    50_000,
  );

  const askReal = async (method: string, path: string, origin = "app://localhost") => {
    const base = `http://localhost:${server.port}/apps/real/api`;
    const body = enclosedCallContract.seal({ headers: { ...headers, authorization: "Bearer ann" }, body: "" });
    return await fetch(enclosedCallContract.addressOf(base, method, `${base}${path}`), {
      method: "POST",
      headers: { origin, cookie: "session=bob", "content-type": enclosedCallContract.type },
      body,
      redirect: "manual",
    });
  };
  const wordOf = ({ headers }: Response) => headers.get(enclosedCallContract.header);

  test("is taken by its host, which alone says so", async () => {
    const plain = await fetch(`http://localhost:${server.port}/apps/real/api/awake`, {
      headers: { origin: "app://localhost" },
    });
    expect([plain.status, wordOf(plain)]).toEqual([200, enclosedCallContract.words.soon]);
    expect(plain.headers.get("access-control-expose-headers")).toContain(enclosedCallContract.header);
    const unread = await fetch(`http://localhost:${server.port}/apps/real/api/awake`, {
      headers: { origin: "https://evil.example" },
    });
    expect([unread.status, wordOf(unread)]).toEqual([200, null]);
    expect((await askReal("GET", "/awake")).status).toBe(200);
    expect((await askReal("GET", "/awake", "https://evil.example")).status).toBe(403);
  }, 50_000);

  test("is told where the app moved it, under the app's own path", async () => {
    const answer = await askReal("POST", "/sayThenShow");
    const location = "/apps/real/api/mine";
    expect([answer.status, enclosedCallContract.moveIn(wordOf(answer))]).toEqual([204, { status: 303, location }]);
    expect(wordOf(await askReal("GET", "/picture"))).toBe(enclosedCallContract.words.apart);
  }, 50_000);

  test("is taken at one address alone, which a rule in front of the host can name", async () => {
    const init = {
      method: "POST",
      headers: { origin: "app://localhost", "content-type": enclosedCallContract.type },
      body: enclosedCallContract.seal({ headers, body: "" }),
    };
    const statusAt = async (address: string) => (await fetch(`http://localhost:${server.port}${address}`, init)).status;
    expect(await statusAt(enclosedMineOf("real"))).toBe(200);
    expect(await statusAt("/apps/real/_akan/call/GET/api/mine")).toBe(404);
    expect(await statusAt("/apps/_akan/call/GET/real/api/mine")).toBe(404);
  }, 50_000);

  test("is opened by no app that an older host hands its text to", async () => {
    const id = new Bun.CryptoHasher("sha256").update("/apps/real").digest("hex").slice(0, HostedApp.idLength);
    const answer = await fetch(`http://akan-child${enclosedCallContract.addressOf("/api", "GET", "/api/mine")}`, {
      unix: UnixSocketPath.pathFor(path.join(dir, "run"), `akan-hosted-${id}.sock`),
      method: "POST",
      headers: { origin: "app://localhost", "content-type": enclosedCallContract.type },
      body: enclosedCallContract.seal({ headers, body: "" }),
    });
    expect([answer.status, wordOf(answer)]).toEqual([404, null]);
  }, 50_000);
});
