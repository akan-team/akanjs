import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { BaseBuildArtifact } from "../buildArtifact";
import { RscWorker } from "../web/rscWorkerHost";

const withPages = async (run: (rsc: RscWorker) => Promise<void>, extra: Record<string, string> = {}) => {
  const vars: Record<string, string> = {
    AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "rscWorker.tsx"),
    AKAN_RSC_RESULT_CACHE: "1",
    AKAN_RSC_RESULT_CACHE_PATHS: "/en,/ko",
    ...extra,
  };
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  Object.assign(process.env, vars);
  const segmentOutlet = "pkgs/akanjs/server/browser/rscSegmentOutlet.tsx";
  const rsc = new RscWorker({
    pagesBundlePath: path.join(import.meta.dir, "rscPageCacheDrop.fixture.tsx"),
    pagesBundleBuildId: 1,
    rscRuntimeClientManifest: {
      [`${segmentOutlet}#AkanSegmentOutlet`]: { id: segmentOutlet, chunks: [], name: "AkanSegmentOutlet" },
      [`${segmentOutlet}#AkanRouteHead`]: { id: segmentOutlet, chunks: [], name: "AkanRouteHead" },
    },
    basePaths: [],
    i18n: { locales: ["en", "ko"], defaultLocale: "en", localePrefix: "always" },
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

const ask = async (rsc: RscWorker, pathname: string) => {
  const result = await rsc.renderWithMeta(new Request(`http://localhost${pathname}`));
  if (result.type !== "stream") throw new Error(`expected a rendered page, got ${result.type}`);
  await new Response(result.stream).text();
  return { cache: result.trace?.cache, state: await result.cacheState };
};

const cacheOf = async (rsc: RscWorker, pathname: string) => (await ask(rsc, pathname)).cache;

describe("dropping pages from the page worker's cache", () => {
  test("a render that began before a drop and ends after it is not kept", async () => {
    await withPages(async (rsc) => {
      const begun = [cacheOf(rsc, "/en/blog/a"), cacheOf(rsc, "/en/plain")];
      await Bun.sleep(100);
      rsc.invalidateRouteResultCache({ tags: ["blog"] });

      expect(await Promise.all(begun)).toEqual(["miss", "miss"]);
      expect(await cacheOf(rsc, "/en/blog/a")).toBe("miss");
      expect(await cacheOf(rsc, "/en/blog/a")).toBe("hit");
      expect(await cacheOf(rsc, "/en/plain")).toBe("hit");
    });
  }, 15_000);

  test("a path takes every language and everything under it, and a tag the pages of the layout that names it", async () => {
    await withPages(async (rsc) => {
      const pages = ["/en/blog", "/ko/blog", "/en/blog/a", "/ko/blog/%ED%95%9C%EA%B8%80", "/en/blogger"];
      const all = async () => await Promise.all(pages.map((pathname) => cacheOf(rsc, pathname)));
      await all();
      expect(await all()).toEqual(["hit", "hit", "hit", "hit", "hit"]);

      rsc.invalidateRouteResultCache({ paths: ["/blog/한글"] });
      expect(await all()).toEqual(["hit", "hit", "hit", "miss", "hit"]);
      rsc.invalidateRouteResultCache({ paths: ["/blog"] });
      expect(await all()).toEqual(["miss", "miss", "miss", "miss", "hit"]);
      rsc.invalidateRouteResultCache({ tags: ["post"] });
      expect(await all()).toEqual(["hit", "hit", "miss", "miss", "hit"]);
      rsc.invalidateRouteResultCache({ tags: ["blog"] });
      expect(await all()).toEqual(["miss", "miss", "miss", "miss", "hit"]);
    });
  }, 15_000);

  test("a page's own ttl outlives the server's, and a replay passes on only what is left of it", async () => {
    await withPages(
      async (rsc) => {
        expect([await cacheOf(rsc, "/en/blogger"), await cacheOf(rsc, "/en/plain")]).toEqual(["miss", "miss"]);
        await Bun.sleep(1_200);
        const kept = await ask(rsc, "/en/blogger");
        expect(kept.cache).toBe("hit");
        expect(kept.state.revalidate).toBeLessThan(3_599);
        expect(kept.state.revalidate).toBeGreaterThan(3_500);
        expect(await cacheOf(rsc, "/en/plain")).toBe("miss");
      },
      { AKAN_RSC_RESULT_CACHE_TTL: "1" },
    );
  }, 15_000);
});
