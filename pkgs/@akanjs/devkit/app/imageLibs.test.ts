import { describe, expect, test } from "bun:test";
import path from "node:path";
import { AkanAppConfig } from "../akanConfig";
import type { DockerOption } from "../akanConfig/types";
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
const imageOf = async (
  used: string[],
  { bundled = {}, docker = {} }: { bundled?: Record<string, string>; docker?: DockerOption } = {},
) => {
  const root = await makeTempRoot();
  for (const [file, text] of Object.entries(bundled)) await writeText(path.join(root, file), text);
  const libs = [lib("report", ["puppeteer"], ["apt-get install -y chromium"]), lib("code", ["shiki"], ["echo code"])];
  const config = new AkanAppConfig(
    { name: "portal" } as never,
    ["report", "code"],
    packageJson,
    {
      externalLibs: ["sharp"],
      docker:
        typeof docker === "string" ? docker : { preRuns: ["echo app"], variants: { edge: { preRuns: [] } }, ...docker },
    },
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
    edgeRuns: typeof docker === "string" ? [] : await runsOf("Dockerfile.edge"),
    notes,
  };
};

const docker = { libs: "used" } as const;

describe("the parts of an app's image", () => {
  test("come from every lib of the workspace by default, and the build names what could go", async () => {
    const all = {
      packages: ["puppeteer", "sharp", "shiki"],
      trusted: ["puppeteer", "shiki"],
      runs: ["apt-get install -y chromium", "echo code", "echo app"],
      edgeRuns: ["apt-get install -y chromium", "echo code"],
    };
    const line = (declared: string) =>
      `${declared} that apps/portal does not use; \`docker: { libs: "used" }\` leaves them out of the image. Check first that the app runs none of the programs they install.`;
    expect(await imageOf(["code"])).toEqual({
      ...all,
      notes: [line("libs/report declares 1 package and 1 docker step")],
    });
    expect(await imageOf([], { docker: { libs: "all" } })).toEqual({
      ...all,
      notes: [line("libs/report declares 1 package and 1 docker step, libs/code declares 1 package and 1 docker step")],
    });
    expect(await imageOf(["report", "code"])).toEqual({ ...all, notes: [] });
  });

  test("by default, count neither a package a bundle imports nor a step every image runs all the same", async () => {
    const bundled = { "chunk-a.js": 'import p from"puppeteer";' };
    expect((await imageOf(["code"], { bundled })).notes).toEqual([]);
    const preRuns = ["apt-get install -y chromium"];
    expect((await imageOf(["code"], { docker: { preRuns, variants: { edge: {} } } })).notes).toEqual([
      expect.stringContaining("libs/report declares 1 package that apps/portal"),
    ]);
    expect((await imageOf(["code"], { docker: { preRuns, variants: { edge: { preRuns: [] } } } })).notes).toEqual([
      expect.stringContaining("libs/report declares 1 package and 1 docker step that apps/portal"),
    ]);
  });

  test('with libs: "used", come from the app and the libs it uses, in every variant', async () => {
    expect(await imageOf(["code"], { docker })).toEqual({
      packages: ["sharp", "shiki"],
      trusted: ["shiki"],
      runs: ["echo code", "echo app"],
      edgeRuns: ["echo code"],
      notes: [
        "The image leaves out what libs/report declares for one (puppeteer, 1 docker step), as apps/portal does not use the lib; what it needs all the same goes in apps/portal/akan.config.ts.",
      ],
    });
    expect((await imageOf(["report", "code"], { docker })).notes).toEqual([]);
  });

  test('with libs: "used", keep another lib\'s as long as a bundle still imports a package only that lib declares', async () => {
    const kept = { packages: ["puppeteer", "sharp"], runs: ["apt-get install -y chromium", "echo app"] };
    const bundling = async (file: string, text: string) => await imageOf([], { bundled: { [file]: text }, docker });
    expect(await bundling("chunk-a.js", 'import p from"puppeteer";')).toMatchObject(kept);
    expect(await bundling(".akan/artifact/server/pages-a.js", 'await import("puppeteer/lib/x.js")')).toMatchObject(
      kept,
    );
    expect(await bundling("chunk-a.js", 'const s = "no puppeteer here"')).toMatchObject({
      packages: ["sharp"],
      runs: ["echo app"],
    });
  });

  test("leave a Dockerfile written as a string as it is, with every lib's packages and no line on a setting it has no room for", async () => {
    expect(await imageOf([], { docker: "FROM scratch\nRUN echo own" })).toMatchObject({
      packages: ["puppeteer", "sharp", "shiki"],
      runs: ["echo own"],
      notes: [],
    });
  });

  test("refuse a libs that is neither", async () => {
    await expect(imageOf([], { docker: { libs: "none" } as never })).rejects.toThrow(
      '[docker] docker.libs is "none": write "all" or "used"',
    );
  });
});
