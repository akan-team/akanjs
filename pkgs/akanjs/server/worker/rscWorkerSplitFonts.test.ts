import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { BaseBuildArtifact, CssAsset } from "../buildArtifact";
import { RscWorker } from "../web/rscWorkerHost";

const cssAssetsWith = (served: string): Record<string, CssAsset> => ({
  "": { cssUrl: "/_akan/styles/root.css", cssRelPath: "styles/root.css", splitFontSrcs: { "/declared.woff2": served } },
});

const withSplitFontsWorker = async (run: (rsc: RscWorker) => Promise<void>) => {
  const vars: Record<string, string> = {
    AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "rscWorker.tsx"),
    AKAN_PUBLIC_APP_NAME: "splitfonts",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
  };
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  Object.assign(process.env, vars);
  const segmentOutlet = "pkgs/akanjs/server/browser/rscSegmentOutlet.tsx";
  const rsc = new RscWorker({
    pagesBundlePath: path.join(import.meta.dir, "rscWorkerSplitFonts.fixture.tsx"),
    pagesBundleBuildId: 1,
    cssAssets: cssAssetsWith("/_akan/fonts/booted.woff2"),
    rscRuntimeClientManifest: {
      [`${segmentOutlet}#AkanSegmentOutlet`]: { id: segmentOutlet, chunks: [], name: "AkanSegmentOutlet" },
      [`${segmentOutlet}#AkanRouteHead`]: { id: segmentOutlet, chunks: [], name: "AkanRouteHead" },
    },
  } as unknown as BaseBuildArtifact);
  try {
    await rsc.ready;
    await run(rsc);
  } finally {
    rsc.kill();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

const render = async (rsc: RscWorker, url: string) => {
  const result = await rsc.renderWithMeta(new Request(url));
  if (result.type !== "stream") throw new Error(`expected a rendered page, got ${result.type}`);
  return await new Response(result.stream).text();
};

describe("RscWorker split fonts", () => {
  test("tells a page the split files of the stylesheets it holds, booted and updated", async () => {
    await withSplitFontsWorker(async (rsc) => {
      expect(await render(rsc, "http://localhost/en/booted")).toContain("fonts /_akan/fonts/booted.woff2 end");
      rsc.updateCssAssets(cssAssetsWith("/_akan/fonts/updated.woff2"));
      expect(await render(rsc, "http://localhost/en/updated")).toContain("fonts /_akan/fonts/updated.woff2 end");
    });
  }, 20_000);
});
