import { mkdir } from "node:fs/promises";
import path from "node:path";
import { AkanApp } from "../../../pkgs/akanjs/server/akanApp";
import { ROUTE_SEED_INDEX_JSON } from "../../../pkgs/akanjs/server/artifact";
import {
  outletClientManifest,
  outletSsrModuleMap,
} from "../../../pkgs/akanjs/server/browser/rscOutletManifest.fixture";
import { defaultAkanImageConfig } from "../../../pkgs/akanjs/server/imageConfig";

// What `main.ts` is to an app, run by `OutageApp` in the folder the app keeps its files in.
const routeIds = ["/:lang/plain", "/:lang/shelf/:shelf"];
const ssrManifest = { moduleLoading: null, moduleMap: outletSsrModuleMap };
const artifactDir = path.resolve(".akan", "artifact");
await mkdir(artifactDir, { recursive: true });
const files = {
  "base-artifact.json": {
    rscClientUrl: "/_akan/rsc-client.js",
    vendorMap: {},
    pagesBundlePath: path.join(import.meta.dir, "outagePages.fixture.tsx"),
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
  "routes-manifest.json": { routeIds, clientManifest: outletClientManifest, ssrManifest },
  [ROUTE_SEED_INDEX_JSON]: { entries: routeIds.map((routeId) => ({ routeId })) },
};
for (const [name, content] of Object.entries(files))
  await Bun.write(path.join(artifactDir, name), JSON.stringify(content));

const replicas = Number(process.env.OUTAGE_REPLICAS ?? 0);
const app = new AkanApp(path.join(import.meta.dir, "outageServer.fixture.ts"), {
  runtimeDir: path.resolve("run"),
  ...(replicas ? { replica: replicas } : { solo: true }),
});
await app.start();
