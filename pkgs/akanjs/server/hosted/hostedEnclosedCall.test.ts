import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Logger } from "akanjs/common";
import { enclosedCallContract } from "../../common/enclosedCall";
import { configureTestEnv } from "../../test/testBaseEnv";
import { TestFolders } from "../../test/testFolders";
import { HostedApps } from "./hostedApps";
import type { HostedWsData } from "./hostedAppSocket";

configureTestEnv("hostedEnclosedCall");

describe("a read of an app that another server hosts", () => {
  const headers = { accept: "application/json", authorization: "Bearer mallory" };
  let dir = "";
  let hosted: HostedApps | null = null;
  let server: Bun.Server<HostedWsData>;

  beforeAll(async () => {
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
    await hosted?.stop();
    await server.stop(true);
    await TestFolders.remove(dir);
  }, 20_000);

  test.each<[string, RequestInit]>([
    ["by itself", { headers }],
    [
      "enclosed",
      {
        method: "POST",
        headers: { origin: "app://localhost", "content-type": enclosedCallContract.type },
        body: enclosedCallContract.seal({ method: "GET", headers, body: "" }),
      },
    ],
  ])(
    "is made in the name its host gives the caller, %s",
    async (_, init) => {
      const real = await fetch(`http://localhost:${server.port}/apps/real/api/mine`, init);
      const echo = await fetch(`http://localhost:${server.port}/apps/echo/api/mine`, init);
      const names = [((await real.json()) as { account: string }).account, (await echo.json()).hostContext];
      expect(names).toEqual(["host", { role: "member" }]);
    },
    50_000,
  );
});
