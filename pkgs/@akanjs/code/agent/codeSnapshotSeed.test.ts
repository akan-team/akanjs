import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import path from "node:path";
import { isolateEnv, tempDirs, writeText } from "@akanjs/devkit/test/testHelpers";
import { type CodeSnapshotGit, CodeSnapshotSeed } from "./CodeSnapshotSeed";
import { CodeSnapshotStore } from "./CodeSnapshotStore";

isolateEnv({ GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_GLOBAL: "/dev/null" });
const makeTempRoot = tempDirs("akan-code-seed-");

const git = (cwd: string, ...args: string[]) => {
  const { exitCode, stdout, stderr } = Bun.spawnSync(
    ["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args],
    { cwd, env: process.env },
  );
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${stderr.toString()}`);
  return stdout.toString();
};

const files = { "a.ts": "export const a = 1;\n", "lib/b.ts": "export const b = 1;\n", "lib/deep/c.ts": "c\n" };

//? git reads a file again when it is as young as the index, so a repository made this second would hide what is reused.
const aged = (work: string) => {
  const minuteAgo = new Date(Date.now() - 60_000);
  for (const file of git(work, "ls-files", "-z").split("\0").filter(Boolean))
    utimesSync(path.join(work, file), minuteAgo, minuteAgo);
  git(work, "update-index", "-q", "--refresh");
};

const repo = async (config: { [key: string]: string } = {}, written: { [file: string]: string } = files) => {
  const root = await makeTempRoot();
  const work = path.join(root, "work");
  await writeText(path.join(work, ".gitignore"), "ignored/\n");
  git(work, "init", "-q");
  for (const [key, value] of Object.entries(config)) git(work, "config", key, value);
  for (const [file, text] of Object.entries(written)) await writeText(path.join(work, file), text);
  git(work, "add", "-A");
  git(work, "commit", "-qm", "first");
  aged(work);
  return { root, work, at: (file: string) => path.join(work, file), stores: path.join(root, "stores") };
};

/** Every file below `dir` with its bytes and times, so a touched one shows as well as a changed one. */
const printOf = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .map((entry) => path.join(entry.parentPath, entry.name))
    .toSorted()
    .map((file) => {
      const { mtimeMs, size } = lstatSync(file);
      return `${path.relative(dir, file)} ${size} ${mtimeMs} ${statSync(file).isFile() ? Bun.hash(readFileSync(file)) : ""}`;
    });

const blobsIn = (stores: string) => {
  const dir = path.join(stores, readdirSync(stores)[0] ?? "");
  const env = { ...process.env, GIT_DIR: dir };
  const listed = Bun.spawnSync(["git", "cat-file", "--batch-all-objects", "--batch-check=%(objecttype)"], { env });
  return listed.stdout
    .toString()
    .split("\n")
    .filter((type) => type === "blob").length;
};

/** Checkpoint, run `change`, undo: every file of the folder has to hold the bytes it had, and git's own folder too. */
const undone = async (
  work: string,
  stores: string,
  change: () => Promise<unknown>,
  gitDir = path.join(work, ".git"),
) => {
  const bytes = () =>
    readdirSync(work, { withFileTypes: true, recursive: true })
      .map((entry) => path.relative(work, path.join(entry.parentPath, entry.name)))
      .filter((file) => !/^\.git(?:\/|\\|$)/.test(file) && statSync(path.join(work, file)).isFile())
      .toSorted()
      .map((file) => `${file} ${readFileSync(path.join(work, file)).toString("base64")}`);
  const before = { files: bytes(), git: printOf(gitDir) };
  const store = new CodeSnapshotStore(work, stores);
  try {
    expect(await store.captureAsync("one")).toBeDefined();
    const blobs = blobsIn(stores);
    await change();
    await store.stageRevertAsync(undefined, { all: true });
    expect(bytes()).toEqual(before.files);
    await store.redoAsync();
    await store.stageRevertAsync("snap-1", { all: true });
    expect(bytes()).toEqual(before.files);
    expect(printOf(gitDir)).toEqual(before.git);
    return blobs;
  } finally {
    await store.dispose();
  }
};

const edit = (at: (file: string) => string) => async () => {
  await writeText(at("a.ts"), "export const a = 2;\n");
  await writeText(at("lib/new.ts"), "new\n");
  await rm(at("lib/deep/c.ts"));
};

describe("a store started from the workspace's own git", () => {
  test("stores no file that is committed, and never touches the workspace's .git", async () => {
    const { work, stores, at } = await repo();
    expect(await undone(work, stores, edit(at))).toBe(0);
  }, 60_000);

  test("holds the trees of its first checkpoint before one is taken", async () => {
    const { root, work } = await repo();
    const gitDir = path.join(root, "store");
    const indexFile = path.join(gitDir, "index");
    git(root, "init", "-q", "--bare", gitDir);
    const own = { GIT_DIR: gitDir, GIT_WORK_TREE: work, GIT_INDEX_FILE: indexFile };
    const run: CodeSnapshotGit = async (args, { workspace, objects, stdin = "" } = {}) => {
      const borrowed = objects ? { GIT_ALTERNATE_OBJECT_DIRECTORIES: objects } : {};
      const env = { ...process.env, ...(workspace ? {} : { ...own, ...borrowed }) };
      const { exitCode, stdout } = Bun.spawnSync(["git", ...args], { cwd: work, env, stdin: new Blob([stdin]) });
      return { ok: exitCode === 0, stdout: stdout.toString() };
    };
    const planted = await CodeSnapshotSeed.plant({ git: run, workTree: work, indexFile, maxBytes: 1_000 });
    expect(planted).toBeDefined();
    const trees = ["HEAD^{tree}", "HEAD:lib", "HEAD:lib/deep"].map((name) => git(work, "rev-parse", name).trim());
    const { stdout } = await run(["cat-file", "--batch-check=%(objecttype)"], { stdin: `${trees.join("\n")}\n` });
    expect(stdout).toBe("tree\ntree\ntree\n");
  }, 60_000);

  test("reads what is changed, new or only staged", async () => {
    const { work, stores, at } = await repo();
    await writeText(at("a.ts"), "export const a = 3;\n");
    await writeText(at("lib/b.ts"), "staged\n");
    git(work, "add", "lib/b.ts");
    await writeText(at("untracked.ts"), "mine\n");
    await writeText(at("ignored/x.ts"), "not read\n");
    expect(await undone(work, stores, edit(at))).toBe(3);
  }, 60_000);

  test("works in a linked worktree, whose index and objects are in two places", async () => {
    const { root, work, stores } = await repo();
    const linked = path.join(root, "linked");
    git(work, "worktree", "add", "-q", linked);
    aged(linked);
    expect(
      await undone(
        linked,
        stores,
        edit((file) => path.join(linked, file)),
        path.join(work, ".git"),
      ),
    ).toBe(0);
  }, 60_000);

  test("gives the same checkpoint as an empty store, large, linked and ignored files included", async () => {
    const { work, stores, at, root } = await repo({}, { ...files, "big.bin": "x".repeat(3 * 1024 * 1024) });
    await writeText(at("ignored/kept.ts"), "tracked, though ignored\n");
    git(work, "add", "-f", "ignored/kept.ts");
    git(work, "commit", "-qm", "ignored");
    const seeded = new CodeSnapshotStore(work, stores);
    const tree = (await seeded.captureAsync("one"))?.tree;
    await seeded.dispose();
    await rename(at(".git"), path.join(root, "git-away"));
    const filled = new CodeSnapshotStore(work, stores);
    expect((await filled.captureAsync("one"))?.tree).toBe(tree ?? "");
    await filled.dispose();
  }, 60_000);

  test("notices an edit of the same length in the second the index was written", async () => {
    const { work, stores, at } = await repo();
    const second = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
    utimesSync(at("a.ts"), second, second);
    git(work, "update-index", "--refresh");
    writeFileSync(at("a.ts"), "export const a = 7;\n");
    for (const file of [at("a.ts"), at(".git/index")]) utimesSync(file, second, second);
    const store = new CodeSnapshotStore(work, stores);
    await store.captureAsync("one");
    await writeText(at("a.ts"), "export const a = 9;\n");
    await store.stageRevertAsync(undefined, { all: true });
    expect(readFileSync(at("a.ts"), "utf8")).toBe("export const a = 7;\n");
    await store.dispose();
  }, 60_000);
});

describe("an entry of the index that is not the file's own bytes", () => {
  const crlf = { ...files, "dos.txt": "one\r\ntwo\r\n", "unix.txt": "one\ntwo\n" };

  test.each([
    ["core.autocrlf=true", { "core.autocrlf": "true" }, ""],
    ["core.autocrlf=input", { "core.autocrlf": "input" }, ""],
    ["text=auto", {}, "* text=auto\n"],
    ["eol=crlf", {}, "* text=auto eol=crlf\n"],
  ])(
    "is read from the file: line endings by %s",
    async (_name, config, attributes) => {
      const { work, stores, at } = await repo(config, { ...crlf, ".gitattributes": attributes });
      git(work, "rm", "-rq", "--cached", ".");
      git(work, "reset", "-q", "--hard");
      aged(work);
      await writeText(at("mixed.txt"), "one\r\ntwo\n");
      await undone(work, stores, async () => {
        for (const file of ["dos.txt", "unix.txt", "mixed.txt"]) await writeText(at(file), "gone\n");
      });
    },
    60_000,
  );

  //? A filter may keep the length, as `tr` does, so its size tells nothing; `lfs` makes a short pointer of the file.
  test.skipIf(process.platform === "win32").each([
    ["of the same length", "tr a-z b-za"],
    ["of another length", "sed s/export/pointer-to-a-large-file/"],
  ])(
    "is read from the file: a clean filter %s",
    async (_name, clean) => {
      const config = { "filter.odd.clean": clean, "filter.odd.smudge": "cat" };
      const { work, stores, at } = await repo(config, { ...files, ".gitattributes": "*.ts filter=odd\n" });
      expect(git(work, "show", "HEAD:a.ts")).not.toBe(files["a.ts"]);
      await undone(work, stores, edit(at));
    },
    60_000,
  );

  test("is read from the file: marked as unchanged, in conflict, or only intended to be added", async () => {
    const { work, stores, at } = await repo();
    git(work, "checkout", "-qb", "side");
    await writeText(at("lib/b.ts"), "side\n");
    git(work, "commit", "-qam", "side");
    git(work, "checkout", "-q", "-");
    await writeText(at("lib/b.ts"), "main\n");
    git(work, "commit", "-qam", "main");
    expect(() => git(work, "merge", "-q", "side")).toThrow();
    git(work, "update-index", "--assume-unchanged", "a.ts");
    await writeText(at("a.ts"), "export const a = 8;\n");
    await writeText(at("intended.ts"), "intended\n");
    git(work, "add", "-N", "intended.ts");
    expect(readFileSync(at("lib/b.ts"), "utf8")).toContain("<<<<<<<");
    await undone(work, stores, async () => {
      for (const file of ["a.ts", "lib/b.ts", "intended.ts"]) await writeText(at(file), "gone\n");
    });
  }, 60_000);
});

describe("a workspace whose git cannot start the store", () => {
  const cases: { [name: string]: (work: string) => Promise<unknown> } = {
    "a sparse checkout": async (work) => git(work, "sparse-checkout", "set", "--cone", "--no-sparse-index", "lib"),
    "a sparse checkout with a sparse index": async (work) =>
      git(work, "sparse-checkout", "set", "--cone", "--sparse-index", "lib"),
    "a split index": async (work) => git(work, "update-index", "--split-index"),
    "no index": async (work) => await rm(path.join(work, ".git", "index")),
    "an index somebody holds locked": async (work) => await writeText(path.join(work, ".git", "index.lock"), ""),
    "a damaged index": async (work) => await writeText(path.join(work, ".git", "index"), "DIRC, or not"),
    "no commit": async (work) => git(work, "update-ref", "-d", "HEAD"),
    "a SHA-256 repository": async (work) => {
      await rm(path.join(work, ".git"), { recursive: true });
      git(work, "init", "-q", "--object-format=sha256");
      git(work, "add", "-A");
      git(work, "commit", "-qm", "first");
      aged(work);
    },
    "no git at all": async (work) => await rm(path.join(work, ".git"), { recursive: true }),
  };

  test.each(Object.keys(cases))(
    "keeps its checkpoints: %s",
    async (name) => {
      const { root, work, stores, at } = await repo();
      await cases[name]?.(work);
      const gitDir = existsSync(at(".git")) ? at(".git") : root;
      const change = async () => {
        await writeText(at("lib/b.ts"), "gone\n");
        await rm(at("lib/deep/c.ts"));
      };
      if (gitDir === root) {
        const store = new CodeSnapshotStore(work, stores);
        await store.captureAsync("one");
        await change();
        expect((await store.stageRevertAsync(undefined, { all: true }))?.restored.toSorted()).toEqual([
          "lib/b.ts",
          "lib/deep/c.ts",
        ]);
        await store.dispose();
      } else await undone(work, stores, change, gitDir);
      expect(readFileSync(at("lib/b.ts"), "utf8")).toBe(files["lib/b.ts"]);
    },
    60_000,
  );

  test("reads a folder inside a repository on its own", async () => {
    const { work, stores, at } = await repo();
    const change = async () => await writeText(at("lib/b.ts"), "gone\n");
    expect(await undone(at("lib"), stores, change, at(".git"))).toBe(2);
    expect(git(work, "status", "--porcelain")).toBe("");
  }, 60_000);
});

describe("objects git removes while a session runs", () => {
  const forget = (work: string) => {
    git(work, "reflog", "expire", "--expire=now", "--expire-unreachable=now", "--all");
    git(work, "gc", "-q", "--prune=now");
  };

  test("were never the only copy of what was staged and not committed", async () => {
    const { work, stores, at } = await repo();
    await writeText(at("a.ts"), "only staged\n");
    git(work, "add", "a.ts");
    aged(work);
    const store = new CodeSnapshotStore(work, stores);
    await store.captureAsync("one");
    await writeText(at("a.ts"), "by the agent\n");
    git(work, "reset", "-q");
    forget(work);
    expect(await store.captureAsync("two")).toBeDefined();
    await store.stageRevertAsync("snap-1", { all: true });
    expect(readFileSync(at("a.ts"), "utf8")).toBe("only staged\n");
    await store.dispose();
  }, 60_000);

  test("stop an undo that needs them before it changes any file", async () => {
    const { work, stores, at } = await repo();
    const store = new CodeSnapshotStore(work, stores);
    await store.captureAsync("one");
    await writeText(at("a.ts"), "by the agent\n");
    await writeText(at("new.ts"), "new\n");
    git(work, "add", "-A");
    git(work, "commit", "-q", "--amend", "-m", "another history");
    forget(work);
    await expect(store.stageRevertAsync(undefined, { all: true })).rejects.toThrow("a.ts");
    expect(readFileSync(at("a.ts"), "utf8")).toBe("by the agent\n");
    expect(existsSync(at("new.ts"))).toBe(true);
    expect(store.canRedo).toBe(false);
    await store.dispose();
  }, 60_000);
});
