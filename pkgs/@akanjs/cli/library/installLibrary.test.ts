import { afterEach, describe, expect, spyOn, test } from "bun:test";
import path from "node:path";
import { CommandContainer } from "@akanjs/devkit/command";
import { isolateEnv, makeCliTempWorkspace, tempRoots, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";
import { Logger } from "akanjs/common";
import { LibraryRunner } from "./library.runner";
import { LibraryScript } from "./library.script";

const track = tempRoots();
isolateEnv();
afterEach(() => CommandContainer.clear());

const identity = {
  GIT_AUTHOR_NAME: "Someone",
  GIT_AUTHOR_EMAIL: "someone@example.com",
  GIT_COMMITTER_NAME: "Someone",
  GIT_COMMITTER_EMAIL: "someone@example.com",
};
const noIdentity = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "user.useConfigOnly",
  GIT_CONFIG_VALUE_0: "true",
};

describe("install-library", () => {
  const setup = async ({ repository = true }: { repository?: boolean } = {}) => {
    const { root, workspace } = track(await makeCliTempWorkspace());
    const shipped = path.join(root, "node_modules/akanjs");
    await writeJson(path.join(shipped, "package.json"), { name: "akanjs", version: "9.9.9" });
    await writeJson(path.join(shipped, "libs/util/package.json"), { name: "@util", dependencies: { swiper: "1.0.0" } });
    await writeText(path.join(shipped, "libs/util/common/a.ts"), "export const a = 1;\n");
    await writeText(path.join(shipped, "libs/util/env/env.server.example.ts"), "export default {};\n");
    await writeText(path.join(root, ".gitignore"), "node_modules\n.env\n**/env.server.testing.ts\n");
    await writeJson(path.join(root, "package.json"), { name: "repo", version: "1.0.0", dependencies: {} });
    await writeText(path.join(root, "apps/shop/task.ts"), "export const task = 1;\n");
    const git = async (...args: string[]) => await spawn("git", args);
    const spawn = workspace.spawn.bind(workspace);
    spyOn(workspace, "spawn").mockImplementation(async (command, args = [], options) => {
      if (command === "bun") await writeText(path.join(root, "bun.lock"), "swiper\n");
      else if (args[0] === "clone")
        for (const name of ["util", "shared"])
          await writeJson(path.join(root, args.at(-1) ?? "", "libs", name, "package.json"), { name: `@${name}` });
      else if (args[0] === "ls-remote" || args.includes("HEAD")) return "0123456789abcdef\n";
      else return await spawn(command, args, options);
      return "";
    });
    let start = "";
    if (repository) {
      Object.assign(process.env, identity);
      await git("init", "--quiet");
      await git("add", ".");
      await git("commit", "--quiet", "-m", "start");
      start = (await git("rev-parse", "@")).trim();
    }
    const printed: string[] = [];
    spyOn(Logger, "rawLog").mockImplementation((message) => void printed.push(String(message)));
    const script = CommandContainer.get(LibraryScript);
    return {
      root,
      workspace,
      git,
      printed,
      install: async (name = "util", options: { overwrite?: boolean } = {}) =>
        await script.installLibrary(workspace, name, options),
      committed: async () =>
        (await git("log", "--name-only", "--format=%s", "HEAD", "--not", start))
          .split("\n")
          .filter(Boolean)
          .sort((a, b) => (a < b ? -1 : 1)),
      status: async () => (await git("status", "--porcelain")).split("\n").filter(Boolean),
    };
  };

  test("commits the library and the packages it brings, and leaves the person's own work as it was", async () => {
    const { root, git, install, committed, status } = await setup();
    await writeText(path.join(root, "apps/shop/task.ts"), "export const task = 2;\n");
    await writeText(path.join(root, "apps/shop/staged.ts"), "export const staged = 1;\n");
    await git("add", "apps/shop/staged.ts");
    await writeText(path.join(root, "notes-private.txt"), "mine\n");
    const before = await status();

    await install();

    expect(await committed()).toEqual([
      "Install util library from akanjs",
      "Merge util library dependencies",
      "bun.lock",
      "libs/util/common/a.ts",
      "libs/util/env/env.server.example.ts",
      "libs/util/package.json",
      "package.json",
    ]);
    expect(await status()).toEqual(before);
  });

  test("names a library the installed one uses and the workspace lacks, until it is there", async () => {
    const { root, install, printed } = await setup();
    const shared = path.join(root, "node_modules/akanjs/libs/shared");
    await writeJson(path.join(shared, "package.json"), { name: "@shared" });
    await writeText(path.join(shared, "common/b.ts"), 'export { a } from "@libs/util/common";\n');
    const hint = "libs/shared uses libs/util, which is not here yet: `akan install-library util`.";

    await install("shared");
    expect(printed).toContain(hint);

    printed.length = 0;
    await writeText(path.join(root, "node_modules/akanjs/libs/util/akan.config.ts"), "export default {};\n");
    await install("util");
    await install("shared");
    expect(printed).not.toContain(hint);
  });

  test("leaves a package.json with edits of the person's own uncommitted, and says so", async () => {
    const { root, install, committed, status, printed } = await setup();
    await writeJson(path.join(root, "package.json"), { name: "repo", version: "2.0.0", dependencies: {} });

    await install();

    expect(await committed()).not.toContain("package.json");
    expect(await status()).toEqual([" M package.json", "?? bun.lock"]);
    expect(printed.join("\n")).toContain("package.json already had changes of its own");
  });

  test("without a git identity it installs, merges the packages, commits nothing and says so", async () => {
    const { root, git, install, status, printed } = await setup();
    for (const name of Object.keys(identity)) delete process.env[name];
    Object.assign(process.env, noIdentity);

    await install();

    expect((await git("log", "--format=%s")).trim()).toBe("start");
    expect(await status()).toEqual([" M package.json", "?? bun.lock", "?? libs/"]);
    expect(((await Bun.file(path.join(root, "package.json")).json()) as { dependencies: object }).dependencies).toEqual(
      {
        swiper: "1.0.0",
      },
    );
    expect(printed.join("\n")).toContain("git has no user.name and user.email here");
  });

  test("refuses a library with changes in no commit, naming them, and with committed ones until told to overwrite", async () => {
    const { root, git, install, status } = await setup();
    await install();
    const edited = path.join(root, "libs/util/common/a.ts");
    await writeText(edited, "export const a = 'mine';\n");
    await writeText(path.join(root, "libs/util/common/own.ts"), "export const own = 1;\n");
    const before = await status();

    await expect(install()).rejects.toThrow(
      "libs/util has changes that are in no commit (common/a.ts, common/own.ts), and installing writes over the library",
    );
    expect(await status()).toEqual(before);
    expect(await Bun.file(edited).text()).toContain("mine");

    await git("add", "libs/util");
    await git("commit", "--quiet", "-m", "own edits");
    await expect(install()).rejects.toThrow("libs/util was edited since it was installed");
    await install("util", { overwrite: true });
    expect(await Bun.file(edited).text()).toBe("export const a = 1;\n");
  });

  test("outside a repository it refuses a library that changed since it was installed", async () => {
    const { root, install } = await setup({ repository: false });
    await install();
    await install();
    await writeText(path.join(root, "libs/util/common/a.ts"), "export const a = 'mine';\n");

    await expect(install()).rejects.toThrow("libs/util was edited since it was installed");
    expect(await Bun.file(path.join(root, "libs/util/common/a.ts")).text()).toContain("mine");
  });

  test("names the libraries there are for one it does not know, before it fetches anything", async () => {
    const { workspace, install, status } = await setup();
    const isFetch = (args: string[] = []) => ["clone", "ls-remote"].includes(args[0] ?? "");

    await expect(install("nosuch")).rejects.toThrow('Akan.js has no library "nosuch"; it has shared and util.');
    expect(spyOn(workspace, "spawn").mock.calls.filter(([, args]) => isFetch(args))).toEqual([]);
    expect(await status()).toEqual([]);
  });

  test("knows each library this repository holds", async () => {
    const libs = path.join(import.meta.dir, "../../../../libs");
    const held = [...new Bun.Glob("*/package.json").scanSync({ cwd: libs })].map((file) => path.dirname(file));
    expect(held.toSorted()).toEqual([...LibraryRunner.libraries]);
  });
});
