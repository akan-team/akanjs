import { describe, expect, test } from "bun:test";
import path from "node:path";
import { SCRIPT_NONCE_HEADER } from "akanjs/fetch";
import type { BaseBuildArtifact } from "../buildArtifact";
import { appendAkanRouterStateRequestHeaders, decodeAkanRouterState } from "../shared/routeState";
import type { RscTraceMetadata } from "../shared/ssrTypes";
import { RscWorker } from "../web/rscWorkerHost";

interface Drawn {
  body: string;
  trace?: RscTraceMetadata;
}
interface HeadCodeWorker {
  open: (path: string) => Promise<Drawn>;
  move: (from: Drawn, path: string) => Promise<Drawn>;
}

const withWorker = async (run: (worker: HeadCodeWorker) => Promise<void>) => {
  const vars: Record<string, string> = {
    AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "rscWorker.tsx"),
    AKAN_PUBLIC_APP_NAME: "headcode",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
    AKAN_RSC_RESULT_CACHE: "0",
  };
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  Object.assign(process.env, vars);
  const segmentOutlet = "pkgs/akanjs/server/browser/rscSegmentOutlet.tsx";
  const rsc = new RscWorker({
    pagesBundlePath: path.join(import.meta.dir, "rscWorkerHeadCode.fixture.tsx"),
    pagesBundleBuildId: 1,
    rscRuntimeClientManifest: {
      [`${segmentOutlet}#AkanSegmentOutlet`]: { id: segmentOutlet, chunks: [], name: "AkanSegmentOutlet" },
      [`${segmentOutlet}#AkanRouteHead`]: { id: segmentOutlet, chunks: [], name: "AkanRouteHead" },
    },
  } as unknown as BaseBuildArtifact);
  const render = async (page: string, headers: Headers): Promise<Drawn> => {
    const result = await rsc.renderWithMeta(new Request(`http://localhost/en/shop/${page}`, { headers }));
    if (result.type !== "stream") throw new Error(`expected a stream, got ${result.type}`);
    return { body: await new Response(result.stream).text(), trace: result.trace };
  };
  try {
    await rsc.ready;
    await run({
      open: async (page) => await render(page, new Headers({ [SCRIPT_NONCE_HEADER]: crypto.randomUUID() })),
      move: async (from, page) => {
        const headers = new Headers();
        appendAkanRouterStateRequestHeaders(headers, decodeAkanRouterState(from.trace?.routeState));
        return await render(page, headers);
      },
    });
  } finally {
    rsc.kill();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

describe("RscWorker and the scripts and styles of a head", () => {
  test("draws a page alone from a document whose layout's head holds them", async () => {
    await withWorker(async ({ open, move }) => {
      const shelf = await open("shelf");
      for (const code of ["globalThis.drawn = 1", "/tag.js", '\\"@type\\":\\"Store\\"', "main{color:red}"])
        expect(shelf.body).toContain(code);

      const cart = await move(shelf, "cart");
      expect(cart.trace).toMatchObject({ partial: "patch", patchHeadSafe: true });
      expect(cart.body).toContain("cart body");
      expect(cart.body).not.toContain("data-layout");
      expect(cart.body).not.toContain("globalThis.drawn");
      expect((await move(cart, "shelf")).trace).toMatchObject({ partial: "patch" });
    });
  }, 20_000);

  test("draws one alone from a page with a script of its own, and that page whole", async () => {
    await withWorker(async ({ open, move }) => {
      const item = await open("item");
      expect(item.body).toContain('\\"@type\\":\\"Product\\"');

      const cart = await move(item, "cart");
      expect(cart.trace).toMatchObject({ partial: "patch" });
      const back = await move(cart, "item");
      expect(back.trace).toMatchObject({ partial: "full", partialReason: "head-missing" });
      expect(back.body).toContain('\\"@type\\":\\"Product\\"');
    });
  }, 20_000);

  test("leaves a layout behind alone where its head had a script that has run, and whole where it had a style", async () => {
    await withWorker(async ({ open, move }) => {
      expect((await move(await open("news/today"), "cart")).trace).toMatchObject({ partial: "patch" });
      const fromSale = await move(await open("sale/today"), "cart");
      expect(fromSale.trace).toMatchObject({ partial: "full", partialReason: "layouts-head-changed" });
    });
  }, 20_000);
});
