import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Logger } from "akanjs/common";
import { ArtifactRouting } from "./artifactRouting";

const built = {
  pagesBundlePath: "server/pages.js",
  domains: ["shop.example.com"],
  subRoutes: { docs: ["docs.example.com"] },
  basePaths: ["docs", "blog"],
};

describe("ArtifactRouting", () => {
  let root = "";
  let artifactDir = "";
  const subRouteHosts = process.env.AKAN_SUB_ROUTE_HOSTS;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "akan-artifact-routing-"));
    artifactDir = path.join(root, ".akan", "artifact");
    await mkdir(artifactDir, { recursive: true });
    delete process.env.AKAN_SUB_ROUTE_HOSTS;
  });

  afterEach(async () => {
    if (subRouteHosts === undefined) delete process.env.AKAN_SUB_ROUTE_HOSTS;
    else process.env.AKAN_SUB_ROUTE_HOSTS = subRouteHosts;
    await rm(root, { recursive: true, force: true });
  });

  test("reads the routing alone, as nothing when the artifact is missing or broken", async () => {
    expect(ArtifactRouting.read(artifactDir)).toBeNull();
    await writeFile(path.join(artifactDir, ArtifactRouting.fileName), "{ not json");
    expect(ArtifactRouting.read(artifactDir)).toBeNull();

    await writeFile(path.join(artifactDir, ArtifactRouting.fileName), JSON.stringify(built));
    expect(ArtifactRouting.read(artifactDir, "docs=help.example.com")).toEqual({
      subRoutes: { docs: ["docs.example.com", "help.example.com"] },
      ignoredBasePaths: [],
      hosts: ["shop.example.com", "docs.example.com", "help.example.com"],
    });
    expect(ArtifactRouting.of({})).toEqual({ subRoutes: {}, ignoredBasePaths: [], hosts: [] });
  });

  test("finds the artifact under the cwd", async () => {
    const cwd = spyOn(process, "cwd").mockReturnValue(root);
    try {
      await writeFile(path.join(artifactDir, ArtifactRouting.fileName), JSON.stringify(built));
      expect(ArtifactRouting.dir()).toBe(artifactDir);
    } finally {
      cwd.mockRestore();
    }
  });

  test("warns once about the same ignored basePaths", () => {
    const logger = new Logger("ArtifactRoutingTest");
    const warn = spyOn(logger, "warn").mockImplementation(() => undefined);

    ArtifactRouting.warnIgnoredBasePaths(logger, []);
    ArtifactRouting.warnIgnoredBasePaths(logger, ["artifactRoutingTest"]);
    ArtifactRouting.warnIgnoredBasePaths(logger, ["artifactRoutingTest"]);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain("artifactRoutingTest");
  });
});
