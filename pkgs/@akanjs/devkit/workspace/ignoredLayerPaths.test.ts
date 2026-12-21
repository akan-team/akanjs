import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { IgnoredLayerPaths } from "./ignoredLayerPaths";

const makeTempRoot = tempDirs("akan-ignored-layer-");

const appOf = async ({ git }: { git: boolean }) => {
  const root = await makeTempRoot();
  if (git) {
    expect(Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root }).exitCode).toBe(0);
    await writeText(path.join(root, ".gitignore"), "local/\napps/*/srvkit/index.ts\n");
  }
  const appRoot = path.join(root, "apps", "demo");
  for (const file of [
    "srvkit/local/x.ts",
    "srvkit/storageApi/index.ts",
    "srvkit/index.ts",
    "common/secret.ts",
    "common/plain.ts",
    "ui/Button.tsx",
  ])
    await writeText(path.join(appRoot, file), "export {};\n");
  return { root, appRoot };
};

describe("IgnoredLayerPaths", () => {
  test("reports a layer folder git ignores, never the generated index.ts", async () => {
    const { root, appRoot } = await appOf({ git: true });
    expect(await IgnoredLayerPaths.of(root, appRoot)).toEqual(["apps/demo/srvkit/local/"]);
  });

  test("reports a layer file git ignores", async () => {
    const { root, appRoot } = await appOf({ git: true });
    await writeText(path.join(root, ".gitignore"), "secret.ts\n");
    expect(await IgnoredLayerPaths.of(root, appRoot)).toEqual(["apps/demo/common/secret.ts"]);
  });

  test("reports nothing outside a git repository", async () => {
    const { root, appRoot } = await appOf({ git: false });
    expect(await IgnoredLayerPaths.of(root, appRoot)).toEqual([]);
  });
});
