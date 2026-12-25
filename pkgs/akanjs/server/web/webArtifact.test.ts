import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_AKAN_I18N } from "akanjs/common";
import { ArtifactRouting } from "./artifactRouting";
import { WebArtifact } from "./webArtifact";

const built = {
  pagesBundlePath: "server/pages.js",
  domains: ["shop.example.com"],
  subRoutes: { docs: ["docs.example.com"] },
  basePaths: ["docs", "blog"],
};

describe("WebArtifact", () => {
  let root = "";
  let artifactDir = "";
  const subRouteHosts = process.env.AKAN_SUB_ROUTE_HOSTS;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "akan-web-artifact-"));
    artifactDir = path.join(root, ".akan", "artifact");
    await mkdir(artifactDir, { recursive: true });
    delete process.env.AKAN_SUB_ROUTE_HOSTS;
  });

  afterEach(async () => {
    if (subRouteHosts === undefined) delete process.env.AKAN_SUB_ROUTE_HOSTS;
    else process.env.AKAN_SUB_ROUTE_HOSTS = subRouteHosts;
    await rm(root, { recursive: true, force: true });
  });

  test("loads the artifact normalized, with the hosts it answers and its sub-routes resolved", async () => {
    await writeFile(path.join(artifactDir, ArtifactRouting.fileName), JSON.stringify(built));
    process.env.AKAN_SUB_ROUTE_HOSTS = "blog=blog.example.com;gone=gone.example.com";

    const site = await WebArtifact.load(artifactDir);

    expect(site?.artifactDir).toBe(artifactDir);
    expect(site?.artifact.pagesBundlePath).toBe(path.join(artifactDir, "server", "pages.js"));
    expect(site?.artifact.i18n).toEqual(DEFAULT_AKAN_I18N);
    expect(site?.subRoutes).toEqual({ docs: ["docs.example.com"], blog: ["blog.example.com"] });
    expect(site?.ignoredBasePaths).toEqual(["gone"]);
    expect(site?.hosts).toEqual(["shop.example.com", "docs.example.com", "blog.example.com"]);
  });

  test("a build copied beside its original loads its own modules, not the original's", async () => {
    const original = path.join(root, "original", ".akan", "artifact", "client-ssr", "page.js");
    const outside = path.join(root, "outside.js");
    for (const file of [original, outside, path.join(artifactDir, "client-ssr", "page.js")]) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, "");
    }
    const moduleMap = {
      "/_akan/client/page.js": {
        Page: { id: original, name: "Page", chunks: [original] },
        Outside: { id: outside, name: "Outside", chunks: [outside] },
      },
    };
    await writeFile(
      path.join(artifactDir, ArtifactRouting.fileName),
      JSON.stringify({ ...built, rscRuntimeSsrManifest: { moduleLoading: null, moduleMap } }),
    );

    const site = await WebArtifact.load(artifactDir);

    const own = path.join(artifactDir, "client-ssr", "page.js");
    expect(site?.artifact.rscRuntimeSsrManifest?.moduleMap["/_akan/client/page.js"]).toEqual({
      Page: { id: own, name: "Page", chunks: [own] },
      Outside: { id: outside, name: "Outside", chunks: [outside] },
    });
  });

  test("loads nothing where no artifact was written, and throws on one that is not JSON", async () => {
    expect(ArtifactRouting.written(artifactDir)).toBe(false);
    expect(await WebArtifact.load(artifactDir)).toBeNull();

    await writeFile(path.join(artifactDir, ArtifactRouting.fileName), "{ not json");
    expect(ArtifactRouting.written(artifactDir)).toBe(true);
    await expect(WebArtifact.load(artifactDir)).rejects.toThrow();
  });

  test("finds the CSR build beside the server before the one in the artifact", async () => {
    const cwd = spyOn(process, "cwd").mockReturnValue(root);
    try {
      expect(WebArtifact.csrDir(artifactDir)).toBe(path.join(artifactDir, "csr"));

      await mkdir(path.join(root, "csr"));
      expect(WebArtifact.csrDir(artifactDir)).toBe(path.join(root, "csr"));
      expect(WebArtifact.publicDir(root)).toBe(path.join(root, "public"));
    } finally {
      cwd.mockRestore();
    }
  });
});
