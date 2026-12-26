import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isolateEnv, tempDirs } from "@akanjs/devkit/test/testHelpers";
import { CodeSnapshotStore } from "./CodeSnapshotStore";

isolateEnv({ GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_GLOBAL: "/dev/null", PATH: process.env.PATH ?? "" });
const makeTempRoot = tempDirs("akan-code-undo-");

const isWindows = process.platform === "win32";
const canLock = !isWindows && process.getuid?.() !== 0;
const large = "x".repeat(CodeSnapshotStore.maxUntrackedBytes + 1);

const workspace = async (withGit = true) => {
  const root = await makeTempRoot();
  const at = (file: string) => path.join(root, "work", file);
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(at(file)), { recursive: true });
    writeFileSync(at(file), text);
  };
  const read = (file: string) => (existsSync(at(file)) ? readFileSync(at(file), "utf8") : undefined);
  const git = (...args: string[]) => {
    const { exitCode, stderr } = Bun.spawnSync(
      ["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args],
      { cwd: at("."), env: process.env },
    );
    if (exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${stderr.toString()}`);
  };
  write(".gitignore", ".env\nlocal/\n");
  write("agent.ts", "committed\n");
  write("mine.ts", "committed\n");
  write("big.bin", large);
  if (withGit) {
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "first");
  }
  const store = new CodeSnapshotStore(at("."), path.join(root, "stores"));
  return { root, at, write, read, store };
};

describe("a file the checkpoint left out", () => {
  test.skipIf(!canLock).each([true, false])(
    "costs no other file its place, when it cannot be read (git: %p)",
    async (withGit) => {
      const { at, write, read, store } = await workspace(withGit);
      write("locked.txt", "locked\n");
      write("mine-new.ts", "mine\n");
      chmodSync(at("locked.txt"), 0o000);
      await store.captureAsync("one");
      write("agent.ts", "by the agent\n");
      write("mine-new.ts", "by the agent\n");
      chmodSync(at("locked.txt"), 0o644);
      const result = await store.stageRevertAsync(undefined, { all: true });
      expect(result).toMatchObject({ restored: ["agent.ts", "mine-new.ts"], deleted: [], failed: [] });
      expect([read("agent.ts"), read("mine-new.ts"), read("locked.txt")]).toEqual([
        "committed\n",
        "mine\n",
        "locked\n",
      ]);
      await store.dispose();
    },
    60_000,
  );

  test.skipIf(!canLock)(
    "does not put a committed file in place of one with uncommitted edits",
    async () => {
      const { at, write, read, store } = await workspace();
      write("locked.ts", "locked\n");
      write("grown.ts", "small\n");
      await store.captureAsync("one");
      write("mine.ts", "not committed\n");
      write("grown.ts", large);
      write("locked.ts", "locked again\n");
      chmodSync(at("locked.ts"), 0o000);
      await store.captureAsync("two");
      write("agent.ts", "by the agent\n");
      write("grown.ts", "by the agent\n");
      chmodSync(at("locked.ts"), 0o644);
      expect(await store.stageRevertAsync(undefined, { all: true })).toMatchObject({
        restored: ["agent.ts", "grown.ts"],
        deleted: [],
      });
      expect([read("mine.ts"), read("locked.ts")]).toEqual(["not committed\n", "locked again\n"]);
      expect(read("grown.ts")).toBe(large);
      await store.dispose();
    },
    60_000,
  );

  test.skipIf(isWindows)(
    "is not deleted when it was gone for the moment git read it",
    async () => {
      const { root, at, write, read, store } = await workspace();
      const bin = path.join(root, "bin");
      mkdirSync(bin);
      const seen = path.join(root, "seen");
      const steps = [
        "#!/bin/sh",
        `case "$*" in *--force*saving.ts*) if [ ! -e "${seen}" ]; then mv "${at("saving.ts")}" "${seen}"; fi ;; esac`,
        `exec "${Bun.which("git")}" "$@"`,
      ];
      writeFileSync(path.join(bin, "git"), `${steps.join("\n")}\n`, { mode: 0o755 });
      write("saving.ts", "mine\n");
      write("mine-new.ts", "mine\n");
      const previous = process.env.PATH;
      process.env.PATH = `${bin}:${previous}`;
      await store.captureAsync("one");
      process.env.PATH = previous;
      expect(existsSync(seen)).toBe(true);
      write("saving.ts", "mine\n");
      write("mine-new.ts", "by the agent\n");
      expect(await store.stageRevertAsync(undefined, { all: true })).toMatchObject({
        restored: ["mine-new.ts"],
        deleted: [],
      });
      expect([read("saving.ts"), read("mine-new.ts")]).toEqual(["mine\n", "mine\n"]);
      await store.dispose();
    },
    60_000,
  );

  test("stays when the agent takes its line out of .gitignore", async () => {
    const { at, write, read, store } = await workspace();
    write(".env", "KEY=1\n");
    write("local/plan.md", "plan\n");
    write("notes/.gitignore", "*\n");
    write("notes/idea.md", "idea\n");
    write("notes/old/idea.md", "older idea\n");
    await store.captureAsync("one");
    write(".gitignore", "\n");
    rmSync(at("notes/.gitignore"));
    write("new.ts", "by the agent\n");
    expect(await store.stageRevertAsync(undefined, { all: true })).toMatchObject({
      restored: [".gitignore"],
      deleted: ["new.ts"],
    });
    expect([".env", "local/plan.md", "notes/idea.md", "notes/old/idea.md"].map(read)).toEqual([
      "KEY=1\n",
      "plan\n",
      "idea\n",
      "older idea\n",
    ]);
    await store.dispose();
  }, 60_000);

  test("is named when the agent changed it, and only then", async () => {
    const { at, write, read, store } = await workspace();
    write(".env", "KEY=1\n");
    write("also-big.bin", large);
    write("untouched.bin", large);
    await store.captureAsync("one");
    write(".gitignore", "local/\n");
    write(".env", "KEY=agent\n");
    write("big.bin", "small now\n");
    rmSync(at("also-big.bin"));
    write("download.bin", large);
    const undone = await store.stageRevertAsync(undefined, { all: true });
    expect(undone).toMatchObject({ restored: [".gitignore"], deleted: [], failed: [] });
    expect(undone?.leftOut.toSorted()).toEqual([".env", "also-big.bin", "big.bin", "download.bin"]);
    expect([read(".env"), read("big.bin"), read("download.bin")]).toEqual(["KEY=agent\n", "small now\n", large]);
    await store.dispose();
  }, 60_000);

  test("stays when it was replaced by a new file of the same name", async () => {
    const { at, write, read, store } = await workspace();
    const replaced = ["big.bin", ".env", "local/plan.md"];
    write(".env", "KEY=1\n");
    write("local/plan.md", "plan\n");
    await store.captureAsync("one");
    write(".gitignore", "\n");
    for (const file of replaced) {
      write("saved.tmp", "saved again\n");
      renameSync(at("saved.tmp"), at(file));
    }
    const undone = await store.stageRevertAsync(undefined, { all: true });
    expect(undone).toMatchObject({ restored: [".gitignore"], deleted: [] });
    expect(undone?.leftOut.toSorted()).toEqual(replaced.toSorted());
    expect(replaced.map(read)).toEqual(replaced.map(() => "saved again\n"));
    await store.dispose();
  }, 60_000);

  test("stays where the agent moved it", async () => {
    const { at, write, read, store } = await workspace();
    write(".env", "KEY=1\n");
    write("local/plan.md", "the only copy of a plan\n");
    await Bun.sleep(200);
    await store.captureAsync("one");
    renameSync(at(".env"), at("settings.txt"));
    renameSync(at("local/plan.md"), at("plan.md"));
    write("new.ts", "by the agent\n");
    const undone = await store.stageRevertAsync(undefined, { all: true });
    expect(undone).toMatchObject({ restored: [], deleted: ["new.ts"] });
    expect(undone?.leftOut.toSorted()).toEqual(["plan.md", "settings.txt"]);
    expect([read("settings.txt"), read("plan.md")]).toEqual(["KEY=1\n", "the only copy of a plan\n"]);
    await store.dispose();
  }, 60_000);

  test.skipIf(!canLock)(
    "is not deleted by a redo either",
    async () => {
      const { at, write, read, store } = await workspace();
      write("mine-new.ts", "mine\n");
      await store.captureAsync("one");
      write("agent.ts", "by the agent\n");
      chmodSync(at("mine-new.ts"), 0o000);
      expect((await store.stageRevertAsync(undefined, { all: true }))?.restored).toEqual(["agent.ts", "mine-new.ts"]);
      chmodSync(at("mine-new.ts"), 0o644);
      expect(await store.redoAsync()).toMatchObject({ restored: ["agent.ts"], deleted: [] });
      expect(read("mine-new.ts")).toBe("mine\n");
      await store.dispose();
    },
    60_000,
  );
});

describe("what the checkpoint holds", () => {
  test("still goes back after a rename, with or without an edit", async () => {
    const { at, write, read, store } = await workspace();
    const lines = Array.from({ length: 40 }, (_, idx) => `line ${idx}\n`).join("");
    write("edited.ts", lines);
    write("kept.ts", `${lines}kept\n`);
    await Bun.sleep(200);
    await store.captureAsync("one");
    renameSync(at("agent.ts"), at("renamed.ts"));
    renameSync(at("edited.ts"), at("edited-too.ts"));
    write("edited-too.ts", `${lines}by the agent\n`);
    renameSync(at("kept.ts"), at("kept.bak"));
    write("kept.ts", "rewritten\n");
    const undone = await store.stageRevertAsync(undefined, { all: true });
    expect(undone?.deleted).toEqual(["edited-too.ts", "kept.bak", "renamed.ts"]);
    expect(undone?.restored).toEqual(["agent.ts", "edited.ts", "kept.ts"]);
    expect(undone?.leftOut).toEqual([]);
    expect([read("agent.ts"), read("edited.ts"), read("kept.ts")]).toEqual(["committed\n", lines, `${lines}kept\n`]);
    await store.dispose();
  }, 60_000);

  test.skipIf(isWindows)(
    "includes a file whose name git reads as a pattern, and its neighbours",
    async () => {
      const { write, read, store } = await workspace();
      write(":odd.ts", "mine\n");
      write("page/[id]/_index.tsx", "mine\n");
      await store.captureAsync("one");
      write(":odd.ts", "by the agent\n");
      write("page/[id]/_index.tsx", "by the agent\n");
      expect(await store.stageRevertAsync(undefined, { all: true })).toMatchObject({
        restored: [":odd.ts", "page/[id]/_index.tsx"],
      });
      expect([read(":odd.ts"), read("page/[id]/_index.tsx")]).toEqual(["mine\n", "mine\n"]);
      await store.dispose();
    },
    60_000,
  );
});

describe("a file an undo cannot write", () => {
  test.skipIf(!canLock)(
    "is not called restored or removed, and the others go back",
    async () => {
      const { at, write, read, store } = await workspace();
      write("held/a.ts", "mine\n");
      await store.captureAsync("one");
      write("held/a.ts", "by the agent\n");
      write("held/new.ts", "by the agent\n");
      write("agent.ts", "by the agent\n");
      write("new.ts", "by the agent\n");
      chmodSync(at("held"), 0o555);
      const undone = await store.stageRevertAsync(undefined, { all: true });
      chmodSync(at("held"), 0o755);
      expect(undone).toMatchObject({ restored: ["agent.ts"], deleted: ["new.ts"], leftOut: [] });
      expect(undone?.failed.toSorted()).toEqual(["held/a.ts", "held/new.ts"]);
      expect(read("held/a.ts")).toBe("by the agent\n");
      expect(await store.stageRevertAsync("snap-1", { all: true })).toMatchObject({
        restored: ["held/a.ts"],
        deleted: ["held/new.ts"],
        failed: [],
      });
      expect([read("held/a.ts"), read("held/new.ts")]).toEqual(["mine\n", undefined]);
      await store.dispose();
    },
    60_000,
  );

  test("is named when a folder with files of no checkpoint took its place", async () => {
    const { at, write, read, store } = await workspace();
    write(".env", "KEY=1\n");
    await store.captureAsync("one");
    rmSync(at("mine.ts"));
    mkdirSync(at("mine.ts"));
    renameSync(at(".env"), at("mine.ts/.env"));
    write("agent.ts", "by the agent\n");
    expect(await store.stageRevertAsync(undefined, { all: true })).toMatchObject({
      restored: ["agent.ts"],
      failed: ["mine.ts"],
    });
    expect(read("mine.ts/.env")).toBe("KEY=1\n");
    await store.dispose();
  }, 60_000);
});
