import { describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import path from "node:path";
import { CommandExecutionError, Executor, LibExecutor, WorkspaceExecutor } from "../executors";
import { tempDirs, writeText as write } from "../test/testHelpers";
import { formatLibStatuses, LibSource } from "./libSource";

const makeTempRoot = tempDirs("akan-libsource-");

// `LibExecutor.from` memoises by name, so each fixture needs a name no other test has used.
const makeLib = async (libName: string, { gitInit = true }: { gitInit?: boolean } = {}) => {
  const root = await makeTempRoot();
  await write(
    path.join(root, "package.json"),
    '{ "name": "workspace", "version": "0.0.1", "description": "workspace" }\n',
  );
  await write(path.join(root, ".gitignore"), "node_modules\n");
  await write(path.join(root, `libs/${libName}/package.json`), `{ "name": "@${libName}", "version": "0.0.1" }\n`);
  await write(path.join(root, `libs/${libName}/common/helper.ts`), "export const helper = 1;\n");
  await write(path.join(root, `libs/${libName}/env/env.server.testing.ts`), "export const env = { key: 1 };\n");

  if (gitInit) {
    const git = new Executor("fixture", root);
    await git.spawn("git", ["init", "--quiet"]);
  }

  const workspace = WorkspaceExecutor.fromRoot({ workspaceRoot: root, repoName: `workspace-${libName}` });
  const lib = LibExecutor.from(workspace, libName);
  return { root, workspace, lib, source: new LibSource(lib) };
};

describe("LibSource", () => {
  test("reports an unstamped library", async () => {
    const { source } = await makeLib("plain-lib");
    const status = await source.status();

    expect(status.drift).toBe("unstamped");
    expect(status.stamp).toBeNull();
    expect(status.hash).toMatch(/^[0-9a-f]{32}$/);
  });

  test("stamps the origin into package.json and reads back clean", async () => {
    const { lib, source } = await makeLib("stamped-lib");
    const stamp = await source.write({ origin: "akanjs", sha: "3.0.0" });

    expect(stamp.origin).toBe("akanjs");
    expect(await source.read()).toEqual(stamp);
    expect((await source.status()).drift).toBe("clean");

    const manifest = await lib.getPackageJson();
    expect(manifest.name).toBe("@stamped-lib");
    expect((manifest.akan as { source: { sha: string } }).source.sha).toBe("3.0.0");
  });

  test("detects an edit to library source as drift", async () => {
    const { root, source } = await makeLib("drift-lib");
    await source.write({ origin: "akanjs", sha: "3.0.0" });
    await write(path.join(root, "libs/drift-lib/common/helper.ts"), "export const helper = 2;\n");

    expect((await source.status()).drift).toBe("drifted");
  });

  test("survives every other akan write to the manifest", async () => {
    const { lib, source } = await makeLib("merge-lib");
    const stamp = await source.write({ origin: "akanjs", sha: "3.0.0" });
    const manifest = await lib.getPackageJson();
    await lib.setPackageJson({ ...manifest, dependencies: { lodash: "4.0.0" } });

    expect(await source.read()).toEqual(stamp);
    expect((await source.status()).drift).toBe("drifted");
  });

  test("a package's version, which sync takes from the root, is no edit", async () => {
    const { root, lib, source } = await makeLib("synced-lib");
    const manifestFile = path.join(root, "libs/synced-lib/package.json");
    const manifest = { name: "@synced-lib", version: "0.0.1", dependencies: { mermaid: "^11.17.2" } };
    await write(manifestFile, JSON.stringify(manifest));
    await source.write({ origin: "akanjs", sha: "4.0.1", version: "4.0.1" });
    const stamped = await lib.getPackageJson({ refresh: true });

    await lib.setPackageJson({ ...stamped, dependencies: { mermaid: "^11.15.0" }, devDependencies: {} });
    expect((await source.status()).drift).toBe("clean");
    await lib.setPackageJson({ ...stamped, devDependencies: { vite: "8.0.0" } });
    expect((await source.status()).drift).toBe("drifted");
  });

  test("leaves env values out of the hash — they belong to the installing workspace", async () => {
    const { root, source } = await makeLib("env-lib");
    await source.write({ origin: "akanjs", sha: "3.0.0" });
    await write(path.join(root, "libs/env-lib/env/env.server.testing.ts"), "export const env = { key: 999 };\n");

    expect((await source.status()).drift).toBe("clean");
  });

  test("a checkout with CRLF is no edit, under a stamp of today and under one that hashed the files as they lay", async () => {
    const { root, lib, source } = await makeLib("crlf-lib");
    const helper = path.join(root, "libs/crlf-lib/common/helper.ts");
    await source.write({ origin: "akanjs", sha: "4.0.1", version: "4.0.1" });
    await write(helper, "export const helper = 1;\r\n");
    expect((await source.status()).drift).toBe("clean");

    const { version: _version, ...stamp } = await source.write({ origin: "akanjs", sha: "4.0.0" });
    const older = {
      ...stamp,
      hash: await source.computeHash({ textOf: (content) => content, manifestOf: LibSource.unstamped }),
    };
    expect(older.hash).not.toBe(stamp.hash);
    await lib.setPackageJson({ ...(await lib.getPackageJson()), akan: { source: older } });
    expect((await source.status()).drift).toBe("clean");
    await write(helper, "export const helper = 2;\r\n");
    expect((await source.status()).drift).toBe("drifted");
  });

  test("the baseline is no edit where git ignored it, begins to show it, or never had it", async () => {
    for (const release of [{ sha: "4.0.1", version: "4.0.1" }, { sha: "4.0.0" }]) {
      const { root, source } = await makeLib(`baseline-lib-${release.sha.replaceAll(".", "-")}`);
      const baseline = path.join(root, `libs/baseline-lib-${release.sha.replaceAll(".", "-")}/akan.baseline.json`);
      await write(path.join(root, ".gitignore"), "**/akan.*.json\n");
      await write(baseline, '{ "files": 1 }\n');
      await source.write({ origin: "akanjs", ...release });
      expect((await source.status()).drift).toBe("clean");
      await write(path.join(root, ".gitignore"), "**/akan.*.json\n!akan.baseline.json\n");
      expect((await source.status()).drift).toBe("clean");
      await rm(baseline);
      expect((await source.status()).drift).toBe("clean");
    }
  });

  test("a stamp of an older release that counted the baseline still reads clean", async () => {
    const { root, lib, source } = await makeLib("counted-lib");
    await write(path.join(root, "libs/counted-lib/akan.baseline.json"), '{ "files": 1 }\r\n');
    const folder = "libs/counted-lib";
    const files = ["akan.baseline.json", "common/helper.ts", "package.json"].map((file) => `${folder}/${file}`);
    const read = async (file: string) => await Bun.file(path.join(root, file)).text();
    for (const textOf of [undefined, (content: string) => content]) {
      const { version: _version, ...stamp } = await source.write({ origin: "akanjs", sha: "4.0.0" });
      const hash = await LibSource.hashFiles(files, `${folder}/package.json`, read, textOf, LibSource.unstamped);
      await lib.setPackageJson({ ...(await lib.getPackageJson()), akan: { source: { ...stamp, hash } } });
      expect((await source.status()).drift).toBe("clean");
    }
    await write(path.join(root, "libs/counted-lib/common/helper.ts"), "export const helper = 2;\n");
    expect((await source.status()).drift).toBe("drifted");
  });

  test("a file deleted and not committed is drift, and an older release is named behind", async () => {
    const { root, source } = await makeLib("behind-lib");
    await source.write({ origin: "akanjs", sha: "4.0.0", version: "4.0.0" });
    await new Executor("fixture", root).spawn("git", ["add", "."]);
    await rm(path.join(root, "libs/behind-lib/common/helper.ts"));
    const status = await source.status("4.0.1");
    expect(status).toMatchObject({ drift: "drifted", behind: "4.0.1" });
    expect(formatLibStatuses([status])).toContain("4.0.0, behind akanjs 4.0.1: akan update-library behind-lib");
    expect((await source.status("4.0.0")).behind).toBeUndefined();
  });

  test("a stamp of twelve characters is of a CLI before 4.0.1, so behind; one of a default branch is not known to be", async () => {
    const { source } = await makeLib("short-lib");
    const behindOf = async (sha: string) => {
      await source.write({ origin: "https://github.com/akan-team/akanjs.git", sha });
      return (await source.status("4.0.1")).behind;
    };
    expect(await behindOf("81ab8063996a")).toBe("4.0.1");
    expect(await behindOf("81ab8063996a4e4cc1b5eaaae4cb167ceb43af44")).toBeUndefined();
  });

  test("hashes and stamps outside a git repository, matching git ls-files once git init runs", async () => {
    const { root, source } = await makeLib("nogit-lib", { gitInit: false });
    await write(path.join(root, ".gitignore"), "node_modules\n**/ignored.ts\n**/override.ts\nFoo.ts\n");
    await write(path.join(root, "libs/nogit-lib/.gitignore"), "local-ignored.ts\n!override.ts\n");
    await write(path.join(root, "libs/nogit-lib/common/ignored.ts"), "export const ignored = 1;\n");
    await write(path.join(root, "libs/nogit-lib/common/override.ts"), "export const override = 1;\n");
    await write(path.join(root, "libs/nogit-lib/common/foo.ts"), "export const foo = 1;\n");
    await write(path.join(root, "libs/nogit-lib/local-ignored.ts"), "export const local = 1;\n");
    await write(path.join(root, "libs/nogit-lib/node_modules/pkg/index.js"), "module.exports = 1;\n");

    const stamp = await source.write({ origin: "akanjs", sha: "3.0.0" });
    expect((await source.status()).drift).toBe("clean");

    await new Executor("fixture", root).spawn("git", ["init", "--quiet"]);
    const afterInit = await source.status();
    expect(afterInit.drift).toBe("clean");
    expect(afterInit.hash).toBe(stamp.hash);

    await write(path.join(root, "libs/nogit-lib/common/override.ts"), "export const override = 2;\n");
    expect((await source.status()).drift).toBe("drifted");
    if (process.platform === "linux") {
      await write(path.join(root, "libs/nogit-lib/common/override.ts"), "export const override = 1;\n");
      await write(path.join(root, "libs/nogit-lib/common/foo.ts"), "export const foo = 2;\n");
      expect((await source.status()).drift).toBe("drifted");
    }
  });

  test("rethrows git ls-files failures inside a git repository", async () => {
    const { workspace, source } = await makeLib("git-err-lib");
    const failure = new CommandExecutionError({
      command: "git",
      args: ["ls-files"],
      cwd: workspace.workspaceRoot,
      code: 128,
      signal: null,
      stderr: "fatal: corrupt index",
    });
    workspace.listGitFiles = async () => {
      throw failure;
    };

    await expect(source.computeHash()).rejects.toBe(failure);
  });
});

describe("formatLibStatuses", () => {
  test("marks drifted libraries and counts them", () => {
    const text = formatLibStatuses([
      {
        lib: "util",
        drift: "clean",
        hash: "a".repeat(32),
        stamp: { origin: "akanjs", sha: "3.0.0", hash: "a".repeat(32), syncedAt: "now" },
      },
      {
        lib: "shared",
        drift: "drifted",
        hash: "b".repeat(32),
        stamp: { origin: "akanjs", sha: "3.0.0", hash: "a".repeat(32), syncedAt: "now" },
      },
      { lib: "local", drift: "unstamped", hash: "c".repeat(32), stamp: null },
    ]);

    expect(text).toContain("DRIFTED   libs/shared  akanjs@3.0.0");
    expect(text).toContain("unstamped libs/local  no akan.source in package.json");
    expect(text).toContain("drifted: 1 / 3");
  });
});
