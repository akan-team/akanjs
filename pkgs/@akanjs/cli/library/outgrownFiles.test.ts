import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { rm, symlink } from "node:fs/promises";
import path from "node:path";
import { CommandContainer } from "@akanjs/devkit/command";
import { isolateEnv, makeCliTempWorkspace, tempRoots, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";
import { Logger } from "akanjs/common";
import { LibraryRunner } from "./library.runner";
import { LibraryScript } from "./library.script";

const track = tempRoots();
isolateEnv();
beforeEach(() => {
  for (const role of ["AUTHOR", "COMMITTER"])
    Object.assign(process.env, { [`GIT_${role}_NAME`]: "Someone", [`GIT_${role}_EMAIL`]: "someone@example.com" });
});
afterEach(() => CommandContainer.clear());

const setup = async () => {
  const { root: akan, workspace: releases } = track(await makeCliTempWorkspace());
  const release = async (...args: string[]) => await releases.spawn("git", args);
  const publish = async (version: string, files: Record<string, string>) => {
    await release("rm", "-r", "--quiet", "--ignore-unmatch", "libs");
    await writeJson(path.join(akan, "libs/util/package.json"), { name: "@util", dependencies: { swiper: version } });
    await writeText(path.join(akan, "libs/util/env/env.server.example.ts"), "export default {};\n");
    for (const [file, content] of Object.entries(files)) await writeText(path.join(akan, "libs/util", file), content);
    await release("add", ".");
    await release("commit", "--quiet", "-m", version);
    await release("tag", `v${version}`);
  };
  await release("init", "--quiet", "--initial-branch=main");
  await release("config", "uploadpack.allowFilter", "true");
  await publish("4.0.0", {
    "common/a.ts": "export const a = 1;\n",
    "common/gone.ts": "export const gone = 1;\n",
    "page/demo.tsx": "export const demo = 1;\n",
    "srvkit/edited.ts": "export const edited = 1;\n",
    "env/env.old.ts": "export default {};\n",
  });
  await publish("4.0.1", { "common/a.ts": "export const a = 2;\n" });

  const { root, workspace } = track(await makeCliTempWorkspace());
  const spawn = workspace.spawn.bind(workspace);
  const git = async (...args: string[]) => await spawn("git", args);
  const calls: string[] = [];
  const offline = { isOn: false };
  spyOn(workspace, "spawn").mockImplementation(async (command, args = [], options) => {
    if (command === "bun") return "";
    calls.push(args.join(" "));
    if (offline.isOn && args.includes("fetch")) throw new Error("Could not resolve host");
    const local = args.map((arg) => (arg === LibraryRunner.libraryRepository ? Bun.pathToFileURL(akan).href : arg));
    return await spawn(command, local, options);
  });
  await writeText(path.join(root, ".gitignore"), "node_modules\n**/env.server.testing.ts\n");
  await writeJson(path.join(root, "package.json"), { name: "repo", version: "1.0.0", dependencies: { swiper: "1" } });
  await git("init", "--quiet");
  await git("add", ".");
  await git("commit", "--quiet", "-m", "start");
  const printed: string[] = [];
  spyOn(Logger, "rawLog").mockImplementation((message) => void printed.push(String(message)));
  const install = async (version: string) => {
    await writeJson(path.join(root, "node_modules/akanjs/package.json"), { name: "akanjs", version });
    printed.length = 0;
    calls.length = 0;
    CommandContainer.clear();
    await CommandContainer.get(LibraryScript).installLibrary(workspace, "util");
  };
  const commitAll = async () => {
    await git("add", ".");
    await git("commit", "--quiet", "-m", "own work");
  };
  return {
    ...{ root, printed, calls, offline, install, commitAll, git },
    has: (file: string) => existsSync(path.join(root, "libs/util", file)),
    write: async (file: string, content: string) => await writeText(path.join(root, "libs/util", file), content),
  };
};

describe("install-library over an earlier release", () => {
  test("takes away what the release dropped, and keeps what was edited, added or put in env/", async () => {
    const { root, printed, install, commitAll, git, has, write } = await setup();
    await install("4.0.0");
    expect(printed).toEqual([]);
    const manifest = await Bun.file(path.join(root, "libs/util/package.json")).json();
    await write("package.json", JSON.stringify({ ...manifest, dependencies: {} }, null, 2));
    await write("srvkit/edited.ts", "export const edited = 'mine';\n");
    await write("common/own.ts", "export const own = 1;\n");
    await commitAll();

    await install("4.0.1");

    expect(["common/gone.ts", "page", "srvkit/edited.ts", "common/own.ts", "env/env.old.ts"].map(has)).toEqual([
      ...[false, false],
      ...[true, true, true],
    ]);
    expect(await Bun.file(path.join(root, "libs/util/common/a.ts")).text()).toContain("a = 2");
    expect(printed).toEqual([
      "Removed, since this release has no such file: libs/util/common/gone.ts, libs/util/page/demo.tsx",
      expect.stringContaining("Kept, since they were edited here"),
    ]);
    expect(printed[1]).toContain("libs/util/srvkit/edited.ts.");
    expect((await git("status", "--porcelain")).trim()).toBe("");
  });

  test("names what it cannot place, and takes nothing away, for a copy without a stamp or of an unknown commit", async () => {
    const { root, printed, install, commitAll, has, write } = await setup();
    await install("4.0.0");
    const manifest = await Bun.file(path.join(root, "libs/util/package.json")).json();
    for (const akan of [undefined, { source: { ...manifest.akan.source, sha: "0123456789ab" } }]) {
      await write("package.json", JSON.stringify({ ...manifest, akan }));
      await write("common/gone.ts", "export const gone = 1;\n");
      await commitAll();

      await install("4.0.1");

      expect(has("common/gone.ts")).toBe(true);
      expect(printed).toEqual([expect.stringContaining("Not in this release: libs/util/common/gone.ts, ")]);
      expect(printed[0]).not.toContain("env/");
    }
  });

  test("stops before it changes anything when the earlier release cannot be read, and a second run mends it", async () => {
    const { offline, install, git, has } = await setup();
    await install("4.0.0");

    offline.isOn = true;
    await expect(install("4.0.1")).rejects.toThrow(
      "libs/util/ came from could not be read, so nothing in it was changed",
    );
    expect((await git("status", "--porcelain")).trim()).toBe("");

    offline.isOn = false;
    await install("4.0.1");
    expect(has("common/gone.ts")).toBe(false);
  });

  test("reads its own clone inside a git hook, and leaves the workspace's repository as it was", async () => {
    const { root, install, git, has } = await setup();
    await install("4.0.0");
    const config = await Bun.file(path.join(root, ".git/config")).text();

    process.env.GIT_DIR = path.join(root, ".git");
    await install("4.0.1");

    expect(has("common/gone.ts")).toBe(false);
    expect(await Bun.file(path.join(root, ".git/config")).text()).toBe(config);
    expect((await git("status", "--porcelain")).trim()).toBe("");
  });

  test("leaves a folder linked in from elsewhere, and a folder that has an old file's name", async () => {
    const { root, install, commitAll, has, write } = await setup();
    await install("4.0.0");
    const elsewhere = path.join(root, "elsewhere");
    await writeText(path.join(elsewhere, "demo.tsx"), "export const demo = 1;\n");
    await rm(path.join(root, "libs/util/page"), { recursive: true });
    await symlink(elsewhere, path.join(root, "libs/util/page"), "junction");
    await rm(path.join(root, "libs/util/common/gone.ts"));
    await write("common/gone.ts/mine.ts", "export const mine = 1;\n");
    await commitAll();

    await install("4.0.1");

    expect(existsSync(path.join(elsewhere, "demo.tsx"))).toBe(true);
    expect(has("common/gone.ts/mine.ts")).toBe(true);
  });

  test("asks for no earlier release at a first install, nor for the release already there", async () => {
    const { calls, install } = await setup();
    await install("4.0.0");
    expect(calls.filter((call) => call.includes("fetch"))).toEqual([]);
    await install("4.0.0");
    expect(calls.filter((call) => call.includes("fetch"))).toEqual([]);
  });
});
