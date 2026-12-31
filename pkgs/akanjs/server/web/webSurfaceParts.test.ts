import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_AKAN_I18N } from "akanjs/common";
import type { BaseBuildArtifact } from "../buildArtifact";
import { defaultAkanImageConfig } from "../imageConfig";
import { WebRouteContext } from "./webRouteContext";
import { WebSurfaceParts } from "./webSurfaceParts";

describe("WebSurfaceParts", () => {
  let root = "";
  const artifact: BaseBuildArtifact = {
    rscClientUrl: "/_akan/client/rsc.js",
    vendorMap: {},
    pagesBundlePath: "server/pages.js",
    pagesBundleBuildId: 1,
    cssAssets: {},
    domains: [],
    subRoutes: {},
    basePaths: ["docs"],
    branches: [],
    i18n: DEFAULT_AKAN_I18N,
    imageConfig: defaultAkanImageConfig,
  };
  const partsOf = () => {
    const context = new WebRouteContext({
      artifact,
      prodMode: true,
      renderState: { buildId: 0, cssAssets: {}, cssBytesByUrl: {} },
      subRoutes: {},
      seedIndex: { entries: [], globalLayoutFiles: [] },
      routeCache: WebSurfaceParts.prebuiltRoutes((routeId) => `no build of ${routeId}`),
      hub: () => null,
    });
    const parts = new WebSurfaceParts(context, {
      artifactDir: path.join(root, "artifact"),
      rsc: null,
      csrDir: path.join(root, "csr"),
      publicDir: path.join(root, "public"),
    });
    return { context, parts };
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "akan-web-parts-"));
    await mkdir(path.join(root, "public"), { recursive: true });
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("answers an image request under any basePath, counting it, and leaves every other path alone", async () => {
    const { context, parts } = partsOf();
    const ask = (pathname: string) => {
      const url = new URL(`http://localhost${pathname}`);
      return parts.answer(new Request(url), url);
    };

    expect(ask("/en/docs")).toBeNull();
    expect(ask("/_akan/image/extra")).toBeNull();
    expect(context.stats.image).toBe(0);

    expect((await ask("/_akan/image"))?.status).toBe(400);
    expect((await ask("/docs/_akan/image"))?.status).toBe(400);
    expect(context.stats.image).toBe(2);
  });

  test("mounts the build's asset and well-known routes, and takes the CSR folder it was given", () => {
    const { parts } = partsOf();

    expect(parts.csrDir).toBe(path.join(root, "csr"));
    expect(Object.keys(parts.assetRoutes() ?? {})).toContain("/_akan/client/*");
    expect(Object.keys(parts.wellKnownRoutes() ?? {}).every((route) => route.startsWith("/.well-known/"))).toBe(true);
  });

  test("answers a well-known address from the app's public files, and plainly where there is none", async () => {
    const wellKnown = path.join(root, "public", ".well-known");
    await mkdir(wellKnown, { recursive: true });
    const files = {
      "security.txt": "Contact: mailto:security@example.com\n",
      "apple-developer-merchantid-domain-association": "7B2270",
      "assetlinks.json": "[]\n",
    };
    for (const [name, text] of Object.entries(files)) await Bun.write(path.join(wellKnown, name), text);
    const routes = partsOf().parts.wellKnownRoutes() as Record<string, (req: Request) => Response | Promise<Response>>;
    const ask = async (name: string) => {
      const pathname = `/.well-known/${name}`;
      return await (routes[pathname] ?? routes["/.well-known/*"])?.(new Request(`http://localhost${pathname}`));
    };

    for (const [name, text] of Object.entries(files)) {
      const response = await ask(name);
      expect([name, response?.status, await response?.text()]).toEqual([name, 200, text]);
      expect(response?.headers.get("Cache-Control")).toContain("max-age=300");
    }
    for (const name of ["com.chrome.devtools.json", "apple-app-site-association", "%2e%2e/%2e%2e/artifact"]) {
      const response = await ask(name);
      expect([name, response?.status, await response?.text()]).toEqual([name, 404, "Not Found"]);
      expect(response?.headers.get("Cache-Control")).toBe("no-store");
    }
  });

  test("a route its prebuilt cache lacks fails as a missing artifact, in the surface's own words", async () => {
    const cache = WebSurfaceParts.prebuiltRoutes((routeId) => `no build of ${routeId}`);

    await expect(cache.ensure("/:lang/gone", [])).rejects.toMatchObject({
      code: "artifactMissing",
      message: "no build of /:lang/gone",
    });
  });
});
