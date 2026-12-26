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

const pathsOf = async (root: string, appRoot: string) =>
  (await IgnoredLayerPaths.of(root, appRoot)).map((ignored) => ignored.path);

describe("IgnoredLayerPaths", () => {
  test("reports a layer folder git ignores, never the generated index.ts", async () => {
    const { root, appRoot } = await appOf({ git: true });
    expect(await IgnoredLayerPaths.of(root, appRoot)).toEqual([
      { path: "apps/demo/srvkit/local/", pattern: "local/", source: ".gitignore, line 1" },
    ]);
  });

  test("reports a layer file git ignores", async () => {
    const { root, appRoot } = await appOf({ git: true });
    await writeText(path.join(root, ".gitignore"), "secret.ts\n");
    expect(await pathsOf(root, appRoot)).toEqual(["apps/demo/common/secret.ts"]);
  });

  test("reports a module and a page git ignores, once each, and no file sync writes", async () => {
    const { root, appRoot } = await appOf({ git: true });
    await writeText(
      path.join(root, ".gitignore"),
      "build/\nlocal\ndump\n**/secrets.*\n*/*/lib/cnst.ts\n*/*/lib/*/index.ts*\n*/*/lib/__client/**\n**/page/**/(libs)\n",
    );
    for (const file of [
      "lib/cnst.ts",
      "lib/option.ts",
      "lib/__client/build.ts",
      "lib/build/build.constant.ts",
      "lib/build/index.ts",
      "lib/_dump/dump.service.ts",
      "lib/__scalar/dump/dump.constant.ts",
      "lib/secrets/secrets.constant.ts",
      "lib/secrets/Vault.Unit.tsx",
      "lib/task/task.constant.ts",
      "lib/task/index.ts",
      "page/_index.tsx",
      "page/(shop)/local/_index.tsx",
      "page/(shop)/local/[localId]/_index.tsx",
      "page/(libs)/util/_index.tsx",
    ])
      await writeText(path.join(appRoot, file), "export {};\n");
    await writeText(path.join(appRoot, "srvkit/local/x.ts"), "export {};\n");

    expect((await pathsOf(root, appRoot)).sort()).toEqual([
      "apps/demo/lib/__scalar/dump/",
      "apps/demo/lib/build/",
      "apps/demo/lib/secrets/secrets.constant.ts",
      "apps/demo/page/(shop)/local/",
      "apps/demo/srvkit/local/",
    ]);
  });

  test("the line it offers brings exactly that folder or file back", async () => {
    const { root, appRoot } = await appOf({ git: true });
    const patterns = "build/\n**/secrets.*\n*/*/lib/*/index.ts*\n";
    await writeText(path.join(root, ".gitignore"), patterns);
    for (const file of [
      "lib/build/build.constant.ts",
      "lib/build/index.ts",
      "lib/secrets/secrets.constant.ts",
      "lib/secrets/secrets.store.ts",
      "page/[id]/build/_index.tsx",
      "build/out.js",
    ])
      await writeText(path.join(appRoot, file), "export {};\n");
    const ignored = (await IgnoredLayerPaths.of(root, appRoot)).filter(({ path: file }) => !file.endsWith(".store.ts"));
    const lines = ignored.map(
      (found) => /or add (\S+) as a line of its own at the end/.exec(IgnoredLayerPaths.hintOf(found))?.[1],
    );
    expect(lines).toEqual([
      "!/apps/demo/lib/build/",
      "!/apps/demo/lib/secrets/secrets.constant.ts",
      String.raw`!/apps/demo/page/\[id\]/build/`,
    ]);

    await writeText(path.join(root, ".gitignore"), `${patterns}${lines.join("\n")}\n`);
    expect(await pathsOf(root, appRoot)).toEqual(["apps/demo/lib/secrets/secrets.store.ts"]);
    const listed = Bun.spawnSync(["git", "ls-files", "--others", "--exclude-standard"], {
      cwd: root,
    }).stdout.toString();
    expect(listed.split("\n").filter((file) => /build|secrets/.test(file))).toEqual([
      "apps/demo/lib/build/build.constant.ts",
      "apps/demo/lib/secrets/secrets.constant.ts",
      "apps/demo/page/[id]/build/_index.tsx",
    ]);
  });

  test("reports a record git ignores with one line that brings back every app's, and no manifest sync writes", async () => {
    const { root, appRoot } = await appOf({ git: true });
    await writeText(path.join(root, ".gitignore"), "**/akan.*.json\n");
    for (const file of ["akan.app.json", "akan.baseline.json"]) await writeText(path.join(appRoot, file), "{}\n");
    const [found, ...others] = await IgnoredLayerPaths.of(root, appRoot);
    expect(others).toEqual([]);
    expect(found && IgnoredLayerPaths.hintOf(found)).toBe(
      "apps/demo/akan.baseline.json is ignored by git (the pattern **/akan.*.json in .gitignore, line 1), so it is never committed and is missing from every other checkout; add !akan.baseline.json as a line of its own at the end of .gitignore, and commit both",
    );

    await writeText(path.join(root, ".gitignore"), "**/akan.*.json\n!akan.baseline.json\n");
    expect(await pathsOf(root, appRoot)).toEqual([]);
    await writeText(path.join(root, ".gitignore"), "**/akan.*.json\n");
    expect(Bun.spawnSync(["git", "add", "-f", "apps/demo/akan.baseline.json"], { cwd: root }).exitCode).toBe(0);
    expect(await pathsOf(root, appRoot)).toEqual([]);
  });

  test("one hint names every record that one line brings back, and each other path has its own", async () => {
    const { root, appRoot } = await appOf({ git: true });
    const libRoots = ["shared", "util"].map((name) => path.join(root, "libs", name));
    for (const folder of [appRoot, ...libRoots]) await writeText(path.join(folder, "akan.baseline.json"), "{}\n");
    const hintsWith = async (ignored: string) => {
      await writeText(path.join(root, ".gitignore"), ignored);
      return IgnoredLayerPaths.hintsOf(await IgnoredLayerPaths.of(root, appRoot, ...libRoots));
    };
    expect(await hintsWith("**/akan.*.json\n")).toEqual([
      "apps/demo/akan.baseline.json, libs/shared/akan.baseline.json and libs/util/akan.baseline.json are ignored by git (the pattern **/akan.*.json in .gitignore, line 1), so they are never committed and are missing from every other checkout; add !akan.baseline.json as a line of its own at the end of .gitignore, and commit them all",
    ]);
    const others = await hintsWith("**/akan.*.json\n!akan.baseline.json\nlocal/\nsecret.ts\n");
    expect(others.map((hint) => hint.split(" ")[0])).toEqual(["apps/demo/srvkit/local/", "apps/demo/common/secret.ts"]);
  });

  test("reports nothing outside a git repository", async () => {
    const { root, appRoot } = await appOf({ git: false });
    expect(await IgnoredLayerPaths.of(root, appRoot)).toEqual([]);
  });
});
