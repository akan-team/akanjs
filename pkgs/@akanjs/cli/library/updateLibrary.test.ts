import { afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CommandContainer } from "@akanjs/devkit/command";
import { Executor, LibExecutor } from "@akanjs/devkit/executors";
import { LibReleasedTree } from "@akanjs/devkit/library/libReleasedTree";
import { isolateEnv, makeCliTempWorkspace, tempRoots, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";
import { LibSource, type LibSourceStamp } from "@akanjs/devkit/workspace/libSource";
import type { PackageJson } from "@akanjs/devkit/workspace/types";
import { Logger } from "akanjs/common";
import { LibraryRunner } from "./library.runner";
import { LibraryScript } from "./library.script";

setDefaultTimeout(60_000);

const track = tempRoots();
isolateEnv({
  GIT_AUTHOR_NAME: "Someone",
  GIT_AUTHOR_EMAIL: "someone@example.com",
  GIT_COMMITTER_NAME: "Someone",
  GIT_COMMITTER_EMAIL: "someone@example.com",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
});
beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  CommandContainer.clear();
  process.exitCode = 0;
});

const lines = (name: string, changed: Record<number, string> = {}) =>
  `${Array.from({ length: 30 }, (_, idx) => changed[idx] ?? `export const ${name}${idx} = ${idx};`).join("\n")}\n`;
const manifestOf = (dependencies: Record<string, string>) =>
  `${JSON.stringify({ name: "@util", version: "0.0.1", description: "util", dependencies }, null, 2)}\n`;

type Files = Record<string, string | null>;
const releases: Record<string, Files> = {
  "1.0.0": {
    "package.json": manifestOf({ swiper: "1.0.0", leaflet: "1.0.0", katex: "1.0.0" }),
    "akan.config.ts": "export default {};\n",
    "common/a.ts": lines("a"),
    "common/b.ts": lines("b"),
    "common/Respelled.ts": lines("respelled"),
    "ui/Dropped.tsx": lines("dropped"),
    "ui/Old.tsx": lines("moved"),
    "env/env.server.example.ts": "export default {};\n",
    "akan.baseline.json": '{ "files": 1 }\n',
    "public/logo.bin": "logo\0one",
  },
  "1.1.0": {
    "package.json": manifestOf({ swiper: "1.1.0", yjs: "2.0.0" }),
    "common/a.ts": lines("a", { 3: "export const a3 = 'release';" }),
    "common/new.ts": "export const isNew = true;\n",
    "common/Respelled.ts": null,
    "common/respelled.ts": lines("respelled"),
    "ui/Dropped.tsx": null,
    "ui/Old.tsx": null,
    "ui/New.tsx": lines("moved", { 20: "export const moved20 = 'release';" }),
    "env/env.server.example.ts": 'export default { key: "" };\n',
    "akan.baseline.json": '{ "files": 2 }\n',
    "public/logo.bin": "logo\0two",
  },
  "1.2.0": { "common/b.ts": lines("b", { 5: "export const b5 = 'release';" }) },
};

let origin = "";
const libOf = async (version: string) => {
  const git = new Executor("origin", origin);
  const listed = await git.spawn("git", ["ls-tree", "-r", "--name-only", `v${version}:libs/util`]);
  const names = listed.split("\n").filter(Boolean);
  return Object.fromEntries(
    await Promise.all(
      names.map(async (name) => [name, await git.spawn("git", ["show", `v${version}:libs/util/${name}`])] as const),
    ),
  );
};

beforeAll(async () => {
  origin = await mkdtemp(path.join(os.tmpdir(), "akan-releases-"));
  const git = async (...args: string[]) =>
    await new Executor("origin", origin).spawn("git", [
      ...["-c", "user.name=Akan", "-c", "user.email=akan@example.com", "-c", "core.autocrlf=false"],
      ...args,
    ]);
  await git("init", "--quiet");
  await git("config", "uploadpack.allowFilter", "true");
  await git("config", "core.ignorecase", "false");
  await writeText(path.join(origin, "libs/shared/package.json"), manifestOf({}));
  await writeText(path.join(origin, "libs/shared/akan.config.ts"), "export default {};\n");
  for (const [version, files] of Object.entries(releases)) {
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(origin, "libs/util", name);
      if (content === null) await git("rm", "--quiet", `libs/util/${name}`);
      else await writeText(file, content);
    }
    await writeText(
      path.join(origin, "libs/shared/common/uses.ts"),
      `import { a3 } from "@libs/util/common/a";\nexport const uses = [a3, "${version}"];\n`,
    );
    await git("add", "-A");
    await git("commit", "--quiet", "-m", version);
    await git("tag", `v${version}`);
  }
  return async () => await rm(origin, { recursive: true, force: true });
});

const setup = async ({
  below = "",
  installed = "1.0.0",
  config = {},
}: {
  below?: string;
  installed?: string;
  config?: Record<string, string>;
} = {}) => {
  const { root: top } = track(await makeCliTempWorkspace());
  const settings = Object.entries({
    [`url.${pathToFileURL(origin).href}.insteadOf`]: LibraryRunner.libraryRepository,
    "commit.gpgsign": "false",
    ...config,
  });
  process.env.GIT_CONFIG_COUNT = String(settings.length);
  for (const [idx, [key, value]] of settings.entries()) {
    process.env[`GIT_CONFIG_KEY_${idx}`] = key;
    process.env[`GIT_CONFIG_VALUE_${idx}`] = value;
  }
  const { WorkspaceExecutor } = await import("@akanjs/devkit/executors");
  const root = path.join(top, below);
  const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
  await writeText(
    path.join(top, ".gitignore"),
    "node_modules\n.akan\n.env\n**/env.server.testing.ts\n**/akan.*.json\n*.log\n",
  );
  await writeJson(path.join(root, "package.json"), {
    name: "repo",
    version: "1.0.0",
    dependencies: { swiper: "0.9.0" },
  });
  await writeText(path.join(root, "apps/shop/task.ts"), "export const task = 1;\n");
  const setAkan = async (version: string) => {
    CommandContainer.clear();
    await writeJson(path.join(root, "node_modules/akanjs/package.json"), { name: "akanjs", version });
  };
  await setAkan(installed);
  const spawn = workspace.spawn.bind(workspace);
  spyOn(workspace, "spawn").mockImplementation(async (command, args = [], options) =>
    command === "bun" ? "" : await spawn(command, args, options),
  );
  const git = async (...args: string[]) => await spawn("git", args);
  await new Executor("top", top).spawn("git", ["init", "--quiet"]);
  await git("add", ":/");
  await git("commit", "--quiet", "-m", "start");
  const printed: string[] = [];
  spyOn(Logger, "rawLog").mockImplementation((message) => void printed.push(String(message)));
  const at = (name: string) => path.join(root, "libs/util", name);
  const read = async (name: string) => await Bun.file(at(name)).text();
  const status = async () => (await git("status", "--porcelain")).split("\n").filter(Boolean);
  const drift = async () => (await new LibSource(LibExecutor.from(workspace, "util")).status()).drift;
  return {
    ...{ root, workspace, git, printed, at, read, status, drift, setAkan },
    manifest: async () => JSON.parse(await read("package.json")) as PackageJson & { akan: { source: LibSourceStamp } },
    install: async (options: { overwrite?: boolean } = {}, name = "util") =>
      await CommandContainer.get(LibraryScript).installLibrary(workspace, name, options),
    update: async (options: { to?: string; from?: string } = {}, name = "util") =>
      await CommandContainer.get(LibraryScript).updateLibrary(LibExecutor.from(workspace, name), options),
    commit: async (message = "own") => {
      await git("add", "-A");
      await git("commit", "--quiet", "-m", message);
    },
    /** Everything git holds, in the last commit, the index and the folder. */
    state: async () =>
      await Promise.all([git("rev-parse", "HEAD"), git("ls-files", "-s"), git("status", "--porcelain")]),
  };
};

const installed = async (options: Parameters<typeof setup>[0] = {}) => {
  const app = await setup(options);
  await app.install();
  await app.setAkan("1.1.0");
  app.printed.length = 0;
  return app;
};

describe("update-library", () => {
  test("a copy nobody edited becomes the new release byte for byte, reads clean, and is left uncommitted", async () => {
    const { git, update, manifest, read, at, status, drift, printed } = await installed();
    const head = await git("rev-parse", "HEAD");
    expect(await drift()).toBe("clean");

    await update();

    const { "package.json": _package, "env/env.server.example.ts": _env, ...files } = await libOf("1.1.0");
    for (const [name, content] of Object.entries(files)) expect([name, await read(name)]).toEqual([name, content]);
    for (const gone of ["ui/Dropped.tsx", "ui/Old.tsx"]) expect([gone, existsSync(at(gone))]).toEqual([gone, false]);
    const { akan, ...rest } = await manifest();
    expect(rest).toEqual(JSON.parse(releases["1.1.0"]?.["package.json"] ?? "") as never);
    expect(akan.source).toMatchObject({ origin: LibraryRunner.libraryRepository, version: "1.1.0" });
    expect(akan.source.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(await drift()).toBe("clean");
    expect(await git("rev-parse", "HEAD")).toBe(head);
    expect(await status()).toEqual([
      "M  libs/util/common/a.ts",
      "A  libs/util/common/new.ts",
      "R  libs/util/common/Respelled.ts -> libs/util/common/respelled.ts",
      "M  libs/util/package.json",
      "M  libs/util/public/logo.bin",
      "D  libs/util/ui/Dropped.tsx",
      "R  libs/util/ui/Old.tsx -> libs/util/ui/New.tsx",
      " M package.json",
    ]);
    expect(process.exitCode).toBe(0);
    expect(printed.join("\n")).toContain("env/env.server.example.ts  (1.1.0 has another; env/ is left alone)");
    expect(await read("env/env.server.example.ts")).toBe("export default {};\n");
  });

  test("names the packages the release no longer lists, but for one another library does", async () => {
    const { root, update, commit, printed } = await installed();
    await writeJson(path.join(root, "libs/own/package.json"), { name: "@own", dependencies: { katex: "1.0.0" } });
    await writeText(path.join(root, "libs/own/akan.config.ts"), "export default {};\n");
    await commit();
    await update();
    expect(printed).toContain(
      "libs/util no longer lists leaflet. If your own code imports none of that: bun remove leaflet",
    );
  });

  test("says nothing of a package the workspace had taken out of its copy, which both releases list", async () => {
    const { manifest, install, setAkan, update, commit, at, printed } = await setup({ installed: "1.1.0" });
    await install();
    await writeJson(at("package.json"), { ...(await manifest()), dependencies: { yjs: "2.0.0" } });
    await commit();
    await setAkan("1.2.0");
    printed.length = 0;

    await update();

    expect((await manifest()).dependencies).toEqual({ yjs: "2.0.0" });
    expect(printed.filter((line) => line.includes("bun remove"))).toEqual([]);
  });

  test("tells the lines of the workspace from those the release wrote, until the update is taken back", async () => {
    const { workspace, git, update, commit, at, read } = await installed();
    const files = ["a.ts", "new.ts", "own.ts"].map((name) => `libs/util/common/${name}`);
    const ownLines = async () => {
      const own = await new LibReleasedTree(LibExecutor.from(workspace, "util")).ownLines(files);
      return own && files.map((file) => [...(own.get(file) ?? ["all"])]);
    };
    await writeText(at("common/a.ts"), lines("a", { 25: "export const a25 = 'mine';" }));
    await writeText(at("common/own.ts"), "export const own = 1;\n");
    await commit();
    expect(await ownLines()).toBeNull();

    await update();
    expect(await ownLines()).toEqual([[26], [], [1]]);
    await writeText(at("common/new.ts"), `${await read("common/new.ts")}export const more = 1;\n`);
    await writeText(at("common/own.ts"), "export const own = 2;\n");
    await commit("update");
    expect(await ownLines()).toEqual([[26], [2], [1]]);

    await git("revert", "--no-edit", "HEAD");
    expect(await ownLines()).toBeNull();
  });

  test("an edit stays beside the release's changes, also in a file the release moved, and the copy reads drifted", async () => {
    const { update, commit, read, at, drift } = await installed();
    await writeText(at("common/a.ts"), lines("a", { 25: "export const a25 = 'mine';" }));
    await writeText(at("common/own.ts"), "export const own = 1;\n");
    await writeText(at("ui/Old.tsx"), lines("moved", { 2: "export const moved2 = 'mine';" }));
    await writeText(at("common/Respelled.ts"), lines("respelled", { 2: "export const respelled2 = 'mine';" }));
    await commit();

    await update();

    expect(await read("common/a.ts")).toBe(
      lines("a", { 3: "export const a3 = 'release';", 25: "export const a25 = 'mine';" }),
    );
    expect(await read("common/own.ts")).toBe("export const own = 1;\n");
    expect(await read("ui/New.tsx")).toBe(
      lines("moved", { 2: "export const moved2 = 'mine';", 20: "export const moved20 = 'release';" }),
    );
    expect((await readdir(at("common"))).filter((name) => /respelled/i.test(name))).toEqual(["respelled.ts"]);
    expect(await read("common/respelled.ts")).toContain("'mine'");
    expect(process.exitCode).toBe(0);
    expect(await drift()).toBe("drifted");
  });

  test("a line both changed carries git's markers and ends with 1, and the next update brings no old conflict back", async () => {
    const { update, commit, read, at, printed, setAkan, manifest, git } = await installed();
    await writeText(at("common/a.ts"), lines("a", { 3: "export const a3 = 'mine';" }));
    await commit();

    await update();

    const text = await read("common/a.ts");
    expect(text).toContain("<<<<<<<");
    expect(text).toContain("export const a3 = 'mine';");
    expect(text).toContain("export const a3 = 'release';");
    expect(process.exitCode).toBe(1);
    expect(printed).toContain("  conflict  common/a.ts");
    expect(printed.at(-1)).toContain("Resolve and `git add` what is listed, then run `akan verify`, then commit.");
    await expect(update()).rejects.toThrow(
      "Resolve and `git add` the conflicts git has open first: libs/util/common/a.ts",
    );

    await writeText(at("common/a.ts"), lines("a", { 3: "export const a3 = 'mine';" }));
    await commit("resolved");
    await setAkan("1.2.0");
    process.exitCode = 0;
    await update();

    expect(await read("common/a.ts")).toBe(lines("a", { 3: "export const a3 = 'mine';" }));
    expect(await read("common/b.ts")).toBe(releases["1.2.0"]?.["common/b.ts"] ?? "");
    expect(process.exitCode).toBe(0);
    expect((await manifest()).akan.source.version).toBe("1.2.0");
    expect((await git("ls-files", "-u")).trim()).toBe("");
  });

  test("an edited file the release dropped, and one the app removed and the release changed, are conflicts", async () => {
    const { update, commit, read, at, printed } = await installed();
    await writeText(at("ui/Dropped.tsx"), lines("dropped", { 4: "export const dropped4 = 'mine';" }));
    await writeText(at("public/logo.bin"), "logo\0mine");
    await rm(at("common/a.ts"));
    await commit();

    await update();

    expect(await read("ui/Dropped.tsx")).toContain("'mine'");
    expect(await read("public/logo.bin")).toBe("logo\0mine");
    expect(process.exitCode).toBe(1);
    const conflicts = printed.filter((line) => line.startsWith("  conflict"));
    expect(conflicts).toEqual([
      "  conflict  common/a.ts  (removed here, changed by 1.1.0; the release's is there)",
      "  conflict  public/logo.bin  (changed here and by 1.1.0, and no text to merge; yours is still there)",
      "  conflict  ui/Dropped.tsx  (changed here, dropped by 1.1.0; yours is still there)",
    ]);
  });

  test("refuses work that is in no commit, a file where the release brings one among it, and changes nothing", async () => {
    const { root, update, at, read, state, git } = await installed();
    for (const [name, content, isStaged] of [
      ["common/new.ts", "export const mine = 1;\n", false],
      ["common/b.ts", "export const b = 'mine';\n", false],
      ["common/b.ts", "export const b = 'staged';\n", true],
    ] as const) {
      await writeText(at(name), content);
      if (isStaged) await git("add", "libs/util");
      const before = await state();
      await expect(update()).rejects.toThrow(`libs/util has changes that are in no commit (${name})`);
      expect(await state()).toEqual(before);
      expect(await read(name)).toBe(content);
      await git("reset", "--quiet", "--hard");
      await rm(at("common/new.ts"), { force: true });
    }

    await writeText(path.join(root, "apps/shop/task.ts"), "export const task = 'mine';\n");
    await writeText(path.join(root, "apps/shop/staged.ts"), "export const staged = 1;\n");
    await git("add", "apps/shop/staged.ts");
    await update();
    expect(await Bun.file(path.join(root, "apps/shop/task.ts")).text()).toContain("'mine'");
    expect(await git("diff", "--name-only")).toBe("apps/shop/task.ts\npackage.json\n");
    expect(await git("diff", "--cached", "--name-only", "--", "apps")).toBe("apps/shop/staged.ts\n");
  });

  test("a file git ignores is replaced only when nobody edited it", async () => {
    const untouched = await installed();
    await untouched.update();
    expect(await untouched.read("akan.baseline.json")).toBe('{ "files": 2 }\n');
    expect(await untouched.git("ls-files", "libs/util/akan.baseline.json")).toBe("");

    const edited = await installed();
    await writeText(edited.at("akan.baseline.json"), '{ "files": 0 }\n');
    await edited.update();
    expect(await edited.read("akan.baseline.json")).toBe('{ "files": 0 }\n');
    expect(edited.printed).toContain(
      "  conflict  akan.baseline.json  (git ignores it and yours is another; 1.1.0's is not brought in)",
    );
    expect(process.exitCode).toBe(1);
  });

  test("refuses an ignored folder where the release brings a file, which git would remove", async () => {
    const { update, at, read, state } = await installed();
    await writeText(at("common/new.ts/mine.log"), "mine\n");
    const before = await state();

    await expect(update()).rejects.toThrow("libs/util holds some that git ignores (common/new.ts/mine.log)");
    expect(await state()).toEqual(before);
    expect(await read("common/new.ts/mine.log")).toBe("mine\n");
  });

  test("an edit git was told not to look at stops the update instead of being written over", async () => {
    const { update, at, read, git, state } = await installed();
    for (const flag of ["skip-worktree", "assume-unchanged"]) {
      await git("update-index", `--${flag}`, "libs/util/common/a.ts");
      await writeText(at("common/a.ts"), "export const a = 'mine';\n");
      const before = await state();
      await expect(update()).rejects.toThrow("Nothing was changed");
      expect(await state()).toEqual(before);
      expect(await read("common/a.ts")).toBe("export const a = 'mine';\n");
      await git("update-index", `--no-${flag}`, "libs/util/common/a.ts");
      await git("checkout", "--", "libs/util");
    }
  });

  test("stopped before git wrote, it changed nothing; stopped halfway, the next run refuses and the commit is whole", async () => {
    const { update, at, state, git, commit, read } = await installed();
    await writeText(at("common/a.ts"), lines("a", { 25: "export const a25 = 'mine';" }));
    await commit();
    const lock = path.resolve(at("../.."), (await git("rev-parse", "--git-path", "index.lock")).trim());
    await writeText(lock, "");
    const before = await state();
    await expect(update()).rejects.toThrow("index.lock");
    expect(await state()).toEqual(before);
    await rm(lock);

    await update();
    await git("read-tree", "HEAD");
    await expect(update()).rejects.toThrow("libs/util has changes that are in no commit");
    const mark = path.resolve(at("../.."), (await git("rev-parse", "--git-path", "akan-library-update")).trim());
    expect(existsSync(mark)).toBe(false);
    await writeText(mark, `libs/util/\n${await git("rev-parse", "HEAD")}`);
    await expect(update()).rejects.toThrow("An update of libs/util was stopped halfway");
    await git("restore", "--staged", "--worktree", "libs/util");
    await git("clean", "-qf", "libs/util");
    expect(await read("common/a.ts")).toContain("'mine'");
    await update();
    expect(await read("common/a.ts")).toContain("'release'");
  });

  test("the update is taken back by the command it names", async () => {
    const { update, at, commit, state, printed, workspace, git } = await installed();
    await writeText(at("common/a.ts"), lines("a", { 3: "export const a3 = 'mine';" }));
    await commit();
    const before = await state();
    await update();
    const [, command = ""] = /`(git restore [^`]+)` takes the update back/.exec(printed.at(-1) ?? "") ?? [];
    const [program = "", ...args] = command.split(" ");
    await workspace.spawn(program, args);
    //? Where a file system ignores case, git removes a file only respelled after it wrote it; the second run brings it.
    if ((await git("status", "--porcelain", "libs/util")) === " D libs/util/common/Respelled.ts\n")
      await workspace.spawn(program, args);
    await git("checkout", "--", "package.json");
    expect(await state()).toEqual(before);
  });

  test("run again it changes nothing, and says which release the library is on", async () => {
    const { update, state, printed, workspace } = await installed();
    await update();
    const before = await state();
    const succeed: string[] = [];
    spyOn(LibExecutor.prototype, "spinning").mockReturnValue({
      succeed: (text: string) => succeed.push(text),
    } as never);
    await update();
    expect(await state()).toEqual(before);
    expect(succeed[0]).toBe("libs/util is on 1.1.0 already");
    expect(printed.join("\n")).not.toContain("conflict");
    expect(((await workspace.getPackageJson({ refresh: true })).dependencies ?? {}).yjs).toBe("2.0.0");
  });

  test("takes a stamp of twelve characters, and a copy without one once its release is named", async () => {
    const { update, at, commit, manifest, drift } = await installed();
    const stamped = await manifest();
    const { version: _version, ...source } = stamped.akan.source;
    await writeJson(at("package.json"), { ...stamped, akan: { source: { ...source, sha: source.sha.slice(0, 12) } } });
    await commit("an older CLI's stamp");
    await update();
    expect((await manifest()).akan.source.version).toBe("1.1.0");
    expect(await drift()).toBe("clean");
    await commit("updated");

    const { akan: _akan, ...unstamped } = await manifest();
    await writeJson(at("package.json"), unstamped);
    await commit("no stamp");
    await expect(update({ to: "1.2.0" })).rejects.toThrow("Name it with --from <version>");
    await expect(update({ to: "1.2.0", from: "1.0.7" })).rejects.toThrow("Akan.js has no release 1.0.7");
    await update({ to: "v1.2.0", from: "1.1.0" });
    expect((await manifest()).akan.source.version).toBe("1.2.0");
    expect(await drift()).toBe("clean");
  });

  test("refuses a release that has no tag, one older than the copy unless it is named, and a --from the stamp denies", async () => {
    const { update, setAkan, commit, state, manifest } = await installed();
    const before = await state();
    await expect(update({ to: "9.9.9" })).rejects.toThrow("Akan.js has no release 9.9.9");
    await expect(update({ from: "1.1.0" })).rejects.toThrow("The stamp of libs/util says it is of 1.0.0, not 1.1.0");
    expect(await state()).toEqual(before);

    await update();
    await commit("updated");
    await setAkan("1.0.0");
    await expect(update()).rejects.toThrow("libs/util is of 1.1.0, newer than the akanjs 1.0.0 installed here");
    await update({ to: "1.0.0" });
    expect((await manifest()).akan.source.version).toBe("1.0.0");
  });

  test("refuses the library of a subspace, one that is no library of Akan.js, and a workspace without git", async () => {
    const { root, update, at, commit, manifest, workspace } = await installed();
    const own = await manifest();
    await writeJson(at("package.json"), { ...own, akan: { source: { ...own.akan.source, origin: "hub#main" } } });
    await commit("a push");
    await expect(update()).rejects.toThrow("libs/util came from hub#main, not from Akan.js");

    await writeJson(path.join(root, "libs/payment/package.json"), { name: "@payment", version: "0.0.1" });
    await commit("payment");
    await expect(
      CommandContainer.get(LibraryScript).updateLibrary(LibExecutor.from(workspace, "payment"), { from: "1.0.0" }),
    ).rejects.toThrow('Akan.js 1.0.0 has no library "payment"; it has shared and util.');

    await rename(path.join(root, ".git"), path.join(root, "git-aside"));
    await expect(update()).rejects.toThrow("this workspace is in no git repository");
  });

  test("a workspace below the top of its repository is updated in its own folder alone", async () => {
    const { update, status, drift, read } = await installed({ below: "web/(site) app" });
    await update();
    expect(await read("common/new.ts")).toBe("export const isNew = true;\n");
    expect(await drift()).toBe("clean");
    expect((await status()).filter((line) => !line.includes("web/(site) app/"))).toEqual([]);
  });

  test("a checkout with CRLF reads clean and merges, and so does one that committed CRLF", async () => {
    const windows = await installed({ config: { "core.autocrlf": "true" } });
    await rm(windows.at("common"), { recursive: true });
    await windows.git("checkout", "--", "libs/util");
    expect(await windows.read("common/a.ts")).toContain("\r\n");
    expect(await windows.drift()).toBe("clean");
    await writeText(windows.at("common/a.ts"), lines("a", { 25: "mine" }).replaceAll("\n", "\r\n"));
    await windows.commit();
    await windows.update();
    expect(process.exitCode).toBe(0);
    expect(await windows.read("common/a.ts")).toBe(
      lines("a", { 3: "export const a3 = 'release';", 25: "mine" }).replaceAll("\n", "\r\n"),
    );

    const committed = await installed();
    await writeText(committed.at("common/a.ts"), lines("a", { 25: "mine" }).replaceAll("\n", "\r\n"));
    await committed.commit();
    await committed.update();
    expect(process.exitCode).toBe(0);
    expect((await committed.read("common/a.ts")).replaceAll("\r\n", "\n")).toBe(
      lines("a", { 3: "export const a3 = 'release';", 25: "mine" }),
    );
  });
});

describe("install-library over a copy that is there", () => {
  test("refuses committed edits, naming the update; --overwrite takes the release whole and names what it removed", async () => {
    const { install, commit, at, read, state, printed, drift, git } = await installed();
    await writeText(at("common/a.ts"), "export const a = 'mine';\n");
    await writeText(at("common/own.ts"), "export const own = 1;\n");
    await commit();
    const before = await state();

    await expect(install()).rejects.toThrow("libs/util was edited since it was installed");
    await expect(install()).rejects.toThrow("`akan update-library util` brings the newer release in");
    expect(await state()).toEqual(before);

    await writeText(at("common/b.ts"), "export const b = 'open';\n");
    await expect(install({ overwrite: true })).rejects.toThrow(
      "libs/util has changes that are in no commit (common/b.ts)",
    );
    expect(await read("common/b.ts")).toContain("'open'");
    await git("checkout", "--", "libs/util");

    await git("update-index", "--skip-worktree", "libs/util/common/b.ts");
    await writeText(at("common/b.ts"), "export const b = 'unseen';\n");
    await expect(install({ overwrite: true })).rejects.toThrow("Git is told not to look at libs/util/common/b.ts");
    expect(await read("common/b.ts")).toContain("'unseen'");
    await git("update-index", "--no-skip-worktree", "libs/util/common/b.ts");
    await git("checkout", "--", "libs/util");
    await writeText(at("akan.baseline.json"), '{ "files": 0 }\n');

    await install({ overwrite: true });
    expect(await read("akan.baseline.json")).toBe('{ "files": 0 }\n');
    expect(printed.join("\n")).toMatch(/Left as they are.*akan\.baseline\.json/);
    expect(await read("common/a.ts")).toBe(releases["1.1.0"]?.["common/a.ts"] ?? "");
    expect(printed).toContain(
      "Removed, since the release has no such file: common/Respelled.ts, common/own.ts, ui/Dropped.tsx, ui/Old.tsx",
    );
    expect(existsSync(at("common/own.ts"))).toBe(false);
    expect(await drift()).toBe("clean");
    expect(await git("log", "--format=%s", "-2")).toContain("Install util library");
  });

  test("a clean copy becomes the new release, without the files it dropped and with what no commit holds left alone", async () => {
    const { install, at, read, printed, drift, manifest } = await installed();
    await writeText(at("env/env.server.example.ts"), "export default { mine: 1 };\n");
    await install().catch(() => undefined);
    expect(await read("env/env.server.example.ts")).toContain("mine");
    await writeText(at("env/env.server.example.ts"), "export default {};\n");

    await install();

    for (const gone of ["ui/Dropped.tsx", "ui/Old.tsx"]) expect([gone, existsSync(at(gone))]).toEqual([gone, false]);
    expect(await read("common/new.ts")).toBe("export const isNew = true;\n");
    expect(await drift()).toBe("clean");
    expect((await manifest()).akan.source).toMatchObject({ version: "1.1.0" });
    expect(printed.join("\n")).toMatch(/Left as they are.*akan\.baseline\.json/);
    expect(printed.join("\n")).toMatch(/Left as they are.*env\/env\.server\.example\.ts/);
  });

  test("a baseline that git begins to keep makes no edit of the copy it came with", async () => {
    const { root, install, update, read, commit, drift, setAkan } = await installed();
    await writeText(path.join(root, ".gitignore"), "node_modules\n.env\n**/akan.*.json\n!akan.baseline.json\n");
    await commit("keep the baseline");
    expect(await drift()).toBe("clean");

    await update({ to: "1.1.0" });
    expect(await read("akan.baseline.json")).toBe('{ "files": 2 }\n');
    expect(process.exitCode).toBe(0);
    await commit("update");
    expect(await drift()).toBe("clean");

    await setAkan("1.2.0");
    await install();
    expect(await read("common/b.ts")).toBe(releases["1.2.0"]?.["common/b.ts"] ?? "");
  });

  test("refuses a copy without a stamp, and one that came from elsewhere", async () => {
    const { install, at, commit, manifest } = await installed();
    const { akan, ...unstamped } = await manifest();
    await writeJson(at("package.json"), unstamped);
    await commit();
    await expect(install()).rejects.toThrow("libs/util has no stamp of the release it came from");
    await writeJson(at("package.json"), { ...unstamped, akan: { source: { ...akan.source, origin: "hub#main" } } });
    await commit();
    await expect(install()).rejects.toThrow("libs/util came from hub#main, not from Akan.js");
  });
});

describe("libraries behind akanjs", () => {
  test("come behind those they import, and each update names the ones still left", async () => {
    const { workspace, install, update, setAkan, printed, read } = await setup();
    for (const name of ["shared", "util"]) await install({}, name);
    await setAkan("1.1.0");
    expect(await workspace.getLibs()).toEqual(["shared", "util"]);
    const behind = await new LibraryRunner().librariesBehind(workspace, "1.1.0");
    expect(behind.map(({ name }) => name)).toEqual(["util", "shared"]);

    await update({}, "shared");
    expect(printed.at(-1)).toBe(
      "libs/util is still of an older release. Run `akan update-library util`, then `akan verify`, then commit. `git restore --staged --worktree libs/shared` takes the update back.",
    );
    await update();
    expect(printed.at(-1)).toStartWith("Run `akan verify`, then commit.");
    expect(await read("../shared/common/uses.ts")).toContain("1.1.0");
    expect(await read("common/a.ts")).toContain("release");
  });

  test("are named with their release, a stamp of twelve characters among them", async () => {
    const { workspace, at, commit, manifest, printed } = await installed();
    const runner = new LibraryRunner();
    expect(await runner.librariesBehind(workspace, "1.0.0")).toEqual([]);
    expect(await runner.librariesBehind(workspace, "1.1.0")).toEqual([{ name: "util", version: "1.0.0" }]);
    await CommandContainer.get(LibraryScript).libraryStatus(workspace);
    expect(printed.at(-1)).toContain("1.0.0, behind akanjs 1.1.0: akan update-library util");

    const stamped = await manifest();
    const { version: _version, ...source } = stamped.akan.source;
    await writeJson(at("package.json"), { ...stamped, akan: { source: { ...source, sha: source.sha.slice(0, 12) } } });
    await commit();
    expect(await runner.librariesBehind(workspace, "1.1.0")).toEqual([{ name: "util", version: "1.0.0" }]);
  });
});
