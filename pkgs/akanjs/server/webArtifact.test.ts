import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_AKAN_I18N, Logger } from "akanjs/common";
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
    await writeFile(path.join(artifactDir, WebArtifact.fileName), JSON.stringify(built));
    process.env.AKAN_SUB_ROUTE_HOSTS = "blog=blog.example.com;gone=gone.example.com";

    const site = await WebArtifact.load(artifactDir);

    expect(site?.artifactDir).toBe(artifactDir);
    expect(site?.artifact.pagesBundlePath).toBe(path.join(artifactDir, "server", "pages.js"));
    expect(site?.artifact.i18n).toEqual(DEFAULT_AKAN_I18N);
    expect(site?.subRoutes).toEqual({ docs: ["docs.example.com"], blog: ["blog.example.com"] });
    expect(site?.ignoredBasePaths).toEqual(["gone"]);
    expect(site?.hosts).toEqual(["shop.example.com", "docs.example.com", "blog.example.com"]);
  });

  test("loads nothing where no artifact was written, and throws on one that is not JSON", async () => {
    expect(WebArtifact.written(artifactDir)).toBe(false);
    expect(await WebArtifact.load(artifactDir)).toBeNull();

    await writeFile(path.join(artifactDir, WebArtifact.fileName), "{ not json");
    expect(WebArtifact.written(artifactDir)).toBe(true);
    await expect(WebArtifact.load(artifactDir)).rejects.toThrow();
  });

  test("reads the routing alone, as nothing when the artifact is missing or broken", async () => {
    expect(WebArtifact.routing(artifactDir)).toBeNull();
    await writeFile(path.join(artifactDir, WebArtifact.fileName), "{ not json");
    expect(WebArtifact.routing(artifactDir)).toBeNull();

    await writeFile(path.join(artifactDir, WebArtifact.fileName), JSON.stringify(built));
    expect(WebArtifact.routing(artifactDir, "docs=help.example.com")).toEqual({
      subRoutes: { docs: ["docs.example.com", "help.example.com"] },
      ignoredBasePaths: [],
      hosts: ["shop.example.com", "docs.example.com", "help.example.com"],
    });
    expect(WebArtifact.routingOf({})).toEqual({ subRoutes: {}, ignoredBasePaths: [], hosts: [] });
  });

  test("finds the artifact under the cwd, and the CSR build beside the server before the one in the artifact", async () => {
    const cwd = spyOn(process, "cwd").mockReturnValue(root);
    try {
      await writeFile(path.join(artifactDir, WebArtifact.fileName), JSON.stringify(built));
      expect(WebArtifact.dir()).toBe(artifactDir);
      expect(WebArtifact.csrDir(artifactDir)).toBe(path.join(artifactDir, "csr"));

      await mkdir(path.join(root, "csr"));
      expect(WebArtifact.csrDir(artifactDir)).toBe(path.join(root, "csr"));
      expect(WebArtifact.publicDir(root)).toBe(path.join(root, "public"));
    } finally {
      cwd.mockRestore();
    }
  });

  test("warns once about the same ignored basePaths", () => {
    const logger = new Logger("WebArtifactTest");
    const warn = spyOn(logger, "warn").mockImplementation(() => undefined);

    WebArtifact.warnIgnoredBasePaths(logger, []);
    WebArtifact.warnIgnoredBasePaths(logger, ["webArtifactTest"]);
    WebArtifact.warnIgnoredBasePaths(logger, ["webArtifactTest"]);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain("webArtifactTest");
  });
});
