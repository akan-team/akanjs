import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { BaseBuildArtifact } from "../buildArtifact";
import { RscWorker } from "../web/rscWorkerHost";

const withWorker = async (run: (render: (pathname: string) => Promise<string>) => Promise<void>) => {
  const vars: Record<string, string> = {
    AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "rscWorker.tsx"),
    AKAN_PUBLIC_APP_NAME: "datelocale",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
    AKAN_PUBLIC_LOCALES: "en,ko,ja",
  };
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  Object.assign(process.env, vars);
  const segmentOutlet = "pkgs/akanjs/server/browser/rscSegmentOutlet.tsx";
  const rsc = new RscWorker({
    pagesBundlePath: path.join(import.meta.dir, "rscWorkerDateLocale.fixture.tsx"),
    pagesBundleBuildId: 1,
    i18n: { defaultLocale: "en", locales: ["en", "ko", "ja"] },
    rscRuntimeClientManifest: {
      [`${segmentOutlet}#AkanSegmentOutlet`]: { id: segmentOutlet, chunks: [], name: "AkanSegmentOutlet" },
      [`${segmentOutlet}#AkanRouteHead`]: { id: segmentOutlet, chunks: [], name: "AkanRouteHead" },
    },
  } as unknown as BaseBuildArtifact);
  try {
    await rsc.ready;
    await run(async (pathname) => {
      const result = await rsc.renderWithMeta(new Request(`http://localhost${pathname}`));
      if (result.type !== "stream") throw new Error(`expected a rendered page, got ${result.type}`);
      return await new Response(result.stream).text();
    });
  } finally {
    rsc.kill();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

describe("the language a server component writes a date in", () => {
  test("is its own page's, while pages in other languages render beside it", async () => {
    await withWorker(async (render) => {
      const [english, korean, japanese] = await Promise.all(["/en/day", "/ko/day", "/ja/day"].map(render));
      expect(english).toContain("early Friday parsed Friday now en");
      expect(english).toContain("late Friday");
      expect(korean).toContain("early 금요일 parsed 금요일 now ko");
      expect(korean).toContain("late 금요일");
      expect(japanese).toContain("early 金曜日 parsed 金曜日 now ja");
      expect(japanese).toContain("late 金曜日");
    });
  }, 20_000);

  test("is kept to the page that sets it", async () => {
    await withWorker(async (render) => {
      const [forced, korean] = await Promise.all(["/en/forced", "/ko/day"].map(render));
      expect(forced).toContain("forced 金曜日");
      expect(korean).toContain("early 금요일 parsed 금요일 now ko");
      expect(await render("/en/day")).toContain("early Friday");
    });
  }, 20_000);
});
