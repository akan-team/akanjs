import { describe, expect, spyOn, test } from "bun:test";
import { realpathSync } from "node:fs";
import path from "node:path";
import { AkanAppConfig } from "../akanConfig";
import { AppExecutor } from "../executors";
import { RouteClientBuilder } from "../frontendBuild/routeClientBuilder";
import { createTempApp, isolateEnv, tempRoots, writeText } from "../test/testHelpers";
import { ApplicationBuildRunner } from "./applicationBuildRunner";

const track = tempRoots();
isolateEnv({ AKAN_PUBLIC_REPO_NAME: "repo", AKAN_PUBLIC_SERVE_DOMAIN: "localhost", AKAN_PUBLIC_ENV: "local" });

const react = { react: "19.9.0", "react-dom": "19.9.0", "react-server-dom-webpack": "19.9.0" };
const exported = {
  "./package.json": "./package.json",
  "./fetch": "./fetch/index.ts",
  "./server": "./server/index.ts",
  "./server/rsc-worker": "./server/worker/rscWorker.tsx",
};

/** A workspace whose own `akanjs` is not the one this devkit runs beside, as under a global CLI of another release. */
const workspaceWithAkanjs = async (left: { [file: string]: string } = {}) => {
  const { root, workspace, app } = track(await createTempApp("portal"));
  const installed = path.join(root, "node_modules/akanjs");
  await writeText(
    path.join(installed, "package.json"),
    JSON.stringify({
      name: "akanjs",
      version: "9.9.9",
      exports: exported,
      dependencies: { croner: "9.9.8", ...react },
    }),
  );
  const files = ["fetch/index.ts", "server/index.ts", "server/worker/rscWorker.tsx"];
  for (const file of [...files, ...Object.keys(left)]) await writeText(path.join(installed, file), left[file] ?? "");
  for (const file of ["main.ts", "server.ts"]) await writeText(path.join(app.cwdPath, file), "");
  return { root, workspace, installed: realpathSync(installed) };
};

describe("a build run by a CLI whose akanjs is not the workspace's", () => {
  const bundledOf = async (workspace: Parameters<typeof AppExecutor.from>[0]) => {
    const app = AppExecutor.from(workspace, "portal");
    app.prepareCommand = async () => ({ env: {} });
    const bundle = spyOn(Bun, "build").mockImplementation(
      async () => ({ success: true, outputs: [], logs: [] }) as unknown as Bun.BuildOutput,
    );
    try {
      await new ApplicationBuildRunner(app, { verify: true }).build();
      return bundle.mock.calls.flatMap(([config]) => config.entrypoints.map((entry) => realpathSync(entry)));
    } finally {
      bundle.mockRestore();
    }
  };

  test("bundles the workspace's render worker, build env module and console runtime", async () => {
    const { workspace, installed } = await workspaceWithAkanjs({
      "server/lifecycle/loadBuildEnv.ts": "",
      "server/console.ts": "",
    });
    const bundled = await bundledOf(workspace);
    for (const file of ["worker/rscWorker.tsx", "lifecycle/loadBuildEnv.ts", "console.ts"])
      expect(bundled).toContain(path.join(installed, "server", file));
  });

  test("takes the CLI's own copy of a file the workspace's release does not have yet", async () => {
    const { workspace, installed } = await workspaceWithAkanjs();
    const bundled = await bundledOf(workspace);
    expect(bundled).toContain(path.join(installed, "server/worker/rscWorker.tsx"));
    const own = path.dirname(Bun.resolveSync("akanjs/server", import.meta.dir));
    expect(bundled).toContain(path.join(own, "lifecycle/loadBuildEnv.ts"));
  });

  test("leaves the workspace's akanjs/fetch outside a dev server's client chunks", async () => {
    const { root, installed } = await workspaceWithAkanjs();
    const { externalAliases } = RouteClientBuilder.resolveSsrClientBundleOptions({
      production: false,
      workspaceRoot: root,
    });
    expect(Object.keys(externalAliases ?? {}).map((file) => realpathSync(file))).toEqual([
      path.join(installed, "fetch/index.ts"),
    ]);
  });

  test("writes the workspace's akanjs version and dependency versions into the build", async () => {
    const { root } = await workspaceWithAkanjs();
    const config = new AkanAppConfig(
      { name: "portal" } as never,
      [],
      { name: "repo", version: "1.0.0", description: "repo" },
      { externalLibs: ["croner"] },
      { repoName: "repo", serveDomain: "localhost", env: "local", portOffset: 0, workspaceRoot: root },
    );
    expect(config.akanVersion).toBe("9.9.9");
    expect(config.getProductionPackageJson().dependencies).toMatchObject({ croner: "9.9.8", react: "19.9.0" });
  });
});
