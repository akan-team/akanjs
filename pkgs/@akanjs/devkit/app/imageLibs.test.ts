import { describe, expect, test } from "bun:test";
import path from "node:path";
import { AkanAppConfig } from "../akanConfig";
import type { App } from "../command";
import { Executor } from "../executors";
import { tempDirs, writeText } from "../test/testHelpers";
import { ApplicationBuildRunner } from "./applicationBuildRunner";

const makeTempRoot = tempDirs("akan-image-libs-");

const packageJson = {
  name: "repo",
  version: "1.0.0",
  description: "repo",
  dependencies: { puppeteer: "24.0.0", shiki: "3.0.0", sharp: "0.34.0" },
};
const lib = (name: string, externalLibs: string[], preRuns: string[]) => ({
  lib: name,
  externalLibs,
  trustedDependencies: externalLibs,
  docker: { preRuns, installRuns: [], postRuns: [] },
});

//? `report` brings a browser, `code` a highlighter; the app names a package of its own.
const imageOf = async (used: string[], bundled: Record<string, string> = {}, docker?: string) => {
  const root = await makeTempRoot();
  for (const [file, text] of Object.entries(bundled)) await writeText(path.join(root, file), text);
  const libs = [lib("report", ["puppeteer"], ["apt-get install -y chromium"]), lib("code", ["shiki"], ["echo code"])];
  const config = new AkanAppConfig(
    { name: "portal" } as never,
    ["report", "code"],
    packageJson,
    { externalLibs: ["sharp"], docker: docker ?? { preRuns: ["echo app"], variants: { edge: { preRuns: [] } } } },
    { repoName: "akanjs", serveDomain: "akanjs.com", env: "debug", portOffset: 0, workspaceRoot: root },
    [],
    {
      externalLibs: libs.flatMap(({ externalLibs }) => externalLibs),
      trustedDependencies: libs.flatMap(({ trustedDependencies }) => trustedDependencies),
      docker: { preRuns: libs.flatMap((entry) => entry.docker.preRuns), installRuns: [], postRuns: [] },
      byLib: libs,
    },
  );
  const notes: string[] = [];
  const app = {
    name: "portal",
    getConfig: async () => config,
    getScanInfo: () => ({ getLibs: () => used }),
    dist: new Executor("dist", root),
    workspace: { workspaceRoot: root },
    logger: { warn: () => undefined, info: (message: string) => notes.push(message) },
  } as unknown as App;
  await new ApplicationBuildRunner(app).buildAppMeta();
  const manifest = await Bun.file(path.join(root, "package.json")).json();
  const runsOf = async (file: string) =>
    [...(await Bun.file(path.join(root, file)).text()).matchAll(/^RUN (echo \w+|apt-get install -y chromium)$/gm)].map(
      ([, run]) => run,
    );
  return {
    packages: ["puppeteer", "sharp", "shiki"].filter((name) => name in manifest.dependencies),
    trusted: manifest.trustedDependencies ?? [],
    runs: await runsOf("Dockerfile"),
    edgeRuns: docker ? [] : await runsOf("Dockerfile.edge"),
    notes: notes.filter((note) => note.includes("leaves out")),
  };
};

describe("the parts of an app's image", () => {
  test("come from the app and the libs it uses, in every variant", async () => {
    expect(await imageOf(["code"])).toEqual({
      packages: ["sharp", "shiki"],
      trusted: ["shiki"],
      runs: ["echo code", "echo app"],
      edgeRuns: ["echo code"],
      notes: [
        "The image leaves out what libs/report declares for one (puppeteer, 1 docker step), as apps/portal does not use the lib; what it needs all the same goes in apps/portal/akan.config.ts.",
      ],
    });
    expect((await imageOf(["report", "code"])).notes).toEqual([]);
  });

  test("keep another lib's as long as a bundle still imports a package only that lib declares", async () => {
    const kept = { packages: ["puppeteer", "sharp"], runs: ["apt-get install -y chromium", "echo app"] };
    expect(await imageOf([], { "chunk-a.js": 'import p from"puppeteer";' })).toMatchObject(kept);
    expect(
      await imageOf([], { ".akan/artifact/server/pages-a.js": 'await import("puppeteer/lib/x.js")' }),
    ).toMatchObject(kept);
    expect(await imageOf([], { "chunk-a.js": 'const s = "no puppeteer here"' })).toMatchObject({
      packages: ["sharp"],
      runs: ["echo app"],
    });
  });

  test("leave a Dockerfile written as a string as it is, with the packages of the used libs", async () => {
    expect(await imageOf(["report"], {}, "FROM scratch\nRUN echo own")).toMatchObject({
      packages: ["puppeteer", "sharp"],
      runs: ["echo own"],
    });
  });
});
