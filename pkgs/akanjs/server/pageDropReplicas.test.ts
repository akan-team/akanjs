import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "../test/testFolders";
import { until } from "../test/until";
import { AkanApp } from "./akanApp";
import { ROUTE_SEED_INDEX_JSON } from "./artifact";
import { outletClientManifest, outletSsrModuleMap } from "./browser/rscOutletManifest.fixture";
import { defaultAkanImageConfig } from "./imageConfig";

const ssrManifest = { moduleLoading: null, moduleMap: outletSsrModuleMap };

const writeArtifact = async (dir: string) => {
  const artifactDir = path.join(dir, ".akan", "artifact");
  await mkdir(artifactDir, { recursive: true });
  const files = {
    "base-artifact.json": {
      rscClientUrl: "/_akan/rsc-client.js",
      vendorMap: {},
      pagesBundlePath: path.join(import.meta.dir, "pageDropPages.fixture.tsx"),
      pagesBundleBuildId: 1,
      rscRuntimeClientManifest: outletClientManifest,
      rscRuntimeSsrManifest: ssrManifest,
      cssAssets: {},
      domains: [],
      subRoutes: {},
      basePaths: [],
      branches: [],
      imageConfig: defaultAkanImageConfig,
    },
    "routes-manifest.json": { routeIds: ["/:lang/blog"], clientManifest: outletClientManifest, ssrManifest },
    [ROUTE_SEED_INDEX_JSON]: { entries: [{ routeId: "/:lang/blog" }] },
  };
  for (const [name, content] of Object.entries(files))
    await Bun.write(path.join(artifactDir, name), JSON.stringify(content));
};

describe("a page dropped by a write on one of two servers", () => {
  let dir = "";
  let app: AkanApp;
  let running: Promise<void>;
  let sockets: string[] = [];
  const saved: Record<string, string | undefined> = {};

  const show = async (idx: number, locale = "en") => {
    const answer = await fetch(`http://localhost/${locale}/blog`, { unix: sockets[idx] });
    const html = await answer.text();
    return /title:(.*?);/.exec(html)?.[1] ?? `${answer.status}: ${html.slice(0, 2_000)}`;
  };
  const rename = async (idx: number, title: string, fails: boolean) => {
    const answer = await fetch("http://localhost/api/renamePost", {
      unix: sockets[idx],
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, fails }),
    });
    await answer.text();
    return answer.status;
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "akan-pd-"));
    await writeArtifact(dir);
    await Bun.write(path.join(dir, "title"), "first");
    const runtimeDir = path.join(dir, "run");
    const vars = {
      AKAN_TEST_PAGE_DROP_DIR: dir,
      AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "worker/rscWorker.tsx"),
      AKAN_PUBLIC_APP_NAME: "pageDropTest",
      AKAN_PUBLIC_REPO_NAME: "akan",
      AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
      AKAN_PUBLIC_ENV: "local",
      AKAN_PUBLIC_OPERATION_MODE: "local",
      AKAN_CSR: "0",
      NODE_ENV: "production",
    };
    for (const [key, value] of Object.entries(vars)) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    app = new AkanApp(path.join(import.meta.dir, "pageDropReplica.fixture.ts"), { runtimeDir, port: 0, replica: 2 });
    running = app.start();
    sockets = await until(async () => {
      const names = (await readdir(runtimeDir).catch(() => [])).filter((name) => /^akan-child-.*\.sock$/.test(name));
      return names.length === 2 && names.sort().map((name) => path.join(runtimeDir, name));
    }, 30_000);
    //? A socket's file is there a moment before anybody listens on it.
    const answers = async (unix: string) => !!(await fetch("http://localhost/none", { unix }).catch(() => null));
    await until(async () => (await Promise.all(sockets.map(answers))).every(Boolean), 30_000);
  }, 40_000);
  afterAll(async () => {
    await app.stop();
    await running;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await TestFolders.remove(dir);
  }, 20_000);

  test("is drawn anew on both, in every language, once the write is stored, and stays where it is rolled back", async () => {
    const all = async () => await Promise.all([show(0), show(1), show(0, "ko"), show(1, "ko")]);
    expect(await all()).toEqual(["first", "first", "first", "first"]);

    expect(await rename(0, "lost", true)).toBe(500);
    await Bun.sleep(200);
    expect(await all()).toEqual(["first", "first", "first", "first"]);

    expect(await rename(0, "second", false)).toBe(200);
    expect(await show(0)).toBe("second");
    await until(async () => (await show(1)) === "second");
    expect(await all()).toEqual(["second", "second", "second", "second"]);
  }, 30_000);
});
