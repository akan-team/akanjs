import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import { TrustedProxy } from "akanjs/common";
import { HttpPeer } from "../signal/httpPeer";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";
import { AkanApp } from "./akanApp";
import { ROUTE_SEED_INDEX_JSON } from "./artifact";
import { outletClientManifest, outletSsrModuleMap } from "./browser/rscOutletManifest.fixture";
import { defaultAkanImageConfig } from "./imageConfig";

const probeId = "pagecalls/probe";
const probeName = "PageCallsProbe";
const probeModule = path.join(import.meta.dir, "pageCallsProbe.fixture.tsx");
const clientManifest = {
  ...outletClientManifest,
  [`${probeId}#${probeName}`]: { id: probeId, chunks: [], name: probeName },
};
const ssrManifest = {
  moduleLoading: null,
  moduleMap: {
    ...outletSsrModuleMap,
    [probeId]: { [probeName]: { id: probeModule, chunks: [probeModule, probeModule], name: probeName } },
  },
};

const writeArtifact = async (dir: string) => {
  const artifactDir = path.join(dir, ".akan", "artifact");
  await mkdir(artifactDir, { recursive: true });
  const files = {
    "base-artifact.json": {
      rscClientUrl: "/_akan/rsc-client.js",
      vendorMap: {},
      pagesBundlePath: path.join(import.meta.dir, "pageCallsPages.fixture.tsx"),
      pagesBundleBuildId: 1,
      rscRuntimeClientManifest: clientManifest,
      rscRuntimeSsrManifest: ssrManifest,
      cssAssets: {},
      domains: [],
      subRoutes: {},
      basePaths: [],
      branches: [],
      imageConfig: defaultAkanImageConfig,
    },
    "routes-manifest.json": { routeIds: ["/:lang/who/:label"], clientManifest, ssrManifest },
    [ROUTE_SEED_INDEX_JSON]: { entries: [{ routeId: "/:lang/who/:label" }] },
  };
  for (const [name, content] of Object.entries(files))
    await Bun.write(path.join(artifactDir, name), JSON.stringify(content));
};

//? The one way to be a peer other than loopback here; a machine with no network has none.
const ownAddress = Object.values(networkInterfaces())
  .flatMap((addresses) => addresses ?? [])
  .find(({ family, internal }) => family === "IPv4" && !internal)?.address;

const modes = [
  { name: "one process", options: { solo: true } },
  { name: "a gateway with two replicas", options: { replica: 2 } },
];

describe.each(modes)("what a page's calls to its own server say of the caller, with $name", ({ options }) => {
  let dir = "";
  let port = 0;
  let app: AkanApp;
  let running: Promise<void>;
  let saved: Record<string, string | undefined> = {};
  const cwd = process.cwd();
  const behindProxy = (address: string) => ({ "x-forwarded-for": address });

  const toldTo = async (as: string) => JSON.parse(await Bun.file(path.join(dir, `asked-${as}`)).text()) as string;
  const visit = async (label: string, headers: Record<string, string>, host = "127.0.0.1") => {
    const answer = await fetch(`http://${host}:${port}/en/who/${label}`, { headers });
    const html = await answer.text();
    expect(html).toContain(`component-${label}`);
    return await Promise.all(["guard", `page-${label}`, `component-${label}`].map(toldTo));
  };
  const rpc = async (method: string, params: object, headers: Record<string, string>) => {
    const answer = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return await answer.text();
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "akan-pc-"));
    await writeArtifact(dir);
    port = TestPort.next();
    saved = { ...process.env };
    Object.assign(process.env, {
      AKAN_TEST_PAGE_CALLS_DIR: dir,
      AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "worker/rscWorker.tsx"),
      AKAN_PUBLIC_APP_NAME: "pageCallsTest",
      AKAN_PUBLIC_REPO_NAME: "akan",
      AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
      AKAN_PUBLIC_ENV: "local",
      AKAN_PUBLIC_OPERATION_MODE: "local",
      AKAN_CSR: "0",
      NODE_ENV: "production",
      PORT: String(port),
    });
    app = new AkanApp(path.join(import.meta.dir, "pageCalls.fixture.ts"), {
      runtimeDir: path.join(dir, "run"),
      port,
      ...options,
    });
    running = app.start();
    await until(async () => (await fetch(`http://127.0.0.1:${port}/api/callerAddress`).catch(() => null))?.ok, 30_000);
  }, 40_000);
  afterAll(async () => {
    await app.stop();
    await running;
    //? In one process the server is this one's: `AkanApp` ends it with the process, and Windows keeps its open files.
    if ("solo" in options) await (await import("./pageCalls.fixture")).server.stop();
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    process.chdir(cwd);
    await TestFolders.remove(dir);
  }, 20_000);

  test("is the visitor's address, from its guard, its body and a client component alike", async () => {
    expect(await visit("visitor", behindProxy("203.0.113.9"))).toEqual(["203.0.113.9", "203.0.113.9", "203.0.113.9"]);
  }, 30_000);

  //* In one process this test can set the server's own list, and be a visitor off it.
  test.if("solo" in options && !!ownAddress)(
    "is the address the server resolved, not one a header names",
    async () => {
      TrustedProxy.configure("none");
      try {
        const claims = { "x-real-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9" };
        expect<(string | undefined)[]>(await visit("direct", claims, ownAddress)).toEqual([
          ownAddress,
          ownAddress,
          ownAddress,
        ]);
      } finally {
        TrustedProxy.reset();
      }
    },
    20_000,
  );

  //* In one process this test stands in for a visitor who reset the connection before Bun could name its peer.
  test.if("solo" in options)(
    "is that nobody can be named, never this server's own address, for a visitor or client gone at once",
    async () => {
      const { resolver } = HttpPeer;
      HttpPeer.resolver = (req) => (req.headers.has("x-test-gone") ? undefined : resolver?.(req));
      try {
        const gone = { ...behindProxy("203.0.113.9"), "x-test-gone": "1" };
        expect(await visit("gone", gone)).toEqual(["unknown", "unknown", "unknown"]);
        await rpc("prompts/get", { name: "askWho", arguments: { label: "client-gone" } }, gone);
        expect(await toldTo("page-client-gone")).toBe("unknown");
      } finally {
        HttpPeer.resolver = resolver;
      }
    },
    20_000,
  );

  test("is the MCP client's address, where prompts are listed and where one is drawn", async () => {
    expect(await rpc("prompts/list", {}, behindProxy("203.0.113.21"))).toContain("askWho");
    await until(async () => (await toldTo("guard")) === "203.0.113.21");
    expect(await rpc("prompts/list", {}, behindProxy("203.0.113.22"))).toContain("askWho");
    await until(async () => (await toldTo("guard")) === "203.0.113.22");

    const params = { name: "askWho", arguments: { label: "prompted" } };
    expect(await rpc("prompts/get", params, behindProxy("203.0.113.23"))).toContain("messages");
    expect(await Promise.all([toldTo("guard"), toldTo("page-prompted")])).toEqual(["203.0.113.23", "203.0.113.23"]);
  }, 20_000);
});
