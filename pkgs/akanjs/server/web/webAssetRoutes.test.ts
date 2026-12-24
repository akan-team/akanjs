import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ImageOptimizer } from "./imageOptimizer";
import { WebAssetRoutes } from "./webAssetRoutes";
import type { WebRouteContext } from "./webRouteContext";

const artifactDir = await mkdtemp(path.join(os.tmpdir(), "akan-asset-routes-"));
await Promise.all(
  ["layers-abc.png", "icons-abc.woff2", "root-abc.css"].map((name) =>
    Bun.write(path.join(artifactDir, "styles", name), name),
  ),
);
afterAll(async () => await rm(artifactDir, { recursive: true, force: true }));

const stylesRoute = (prodMode: boolean) => {
  const context = {
    prodMode,
    stats: { staticAsset: 0, image: 0 },
    renderState: { cssBytesByUrl: { "/_akan/styles/root-now.css": new TextEncoder().encode("a{}") } },
  } as unknown as WebRouteContext;
  const routes = WebAssetRoutes.build(context, { artifactDir, imageOptimizer: {} as ImageOptimizer });
  const { "/_akan/styles/*": route } = routes as unknown as Record<string, (req: Request) => Promise<Response>>;
  return async (name: string) => {
    const res = await route?.(new Request(`https://example.test/_akan/styles/${name}`));
    return [res?.status, res?.headers.get("Content-Type"), res?.headers.get("Access-Control-Allow-Origin")];
  };
};

describe("the files served beside a stylesheet", () => {
  test.each([true, false])("an image and a font go out as what they are (production: %p)", async (prodMode) => {
    const answer = stylesRoute(prodMode);
    expect(await answer("layers-abc.png")).toEqual([200, "image/png", null]);
    expect(await answer("icons-abc.woff2")).toEqual([200, "font/woff2", "*"]);
    expect((await answer("gone-abc.png"))[0]).toBe(404);
    expect(await answer(prodMode ? "root-abc.css" : "root-now.css")).toEqual([200, "text/css; charset=utf-8", null]);
  });

  test("in development a stylesheet comes from the last compile alone, never from an older file", async () => {
    expect((await stylesRoute(false)("root-abc.css"))[0]).toBe(404);
    expect((await stylesRoute(true)("root-abc.css"))[0]).toBe(200);
  });
});
