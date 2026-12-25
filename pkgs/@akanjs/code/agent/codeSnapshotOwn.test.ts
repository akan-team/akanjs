import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isolateEnv, tempDirs } from "@akanjs/devkit/test/testHelpers";
import { CodeSnapshotStore } from "./CodeSnapshotStore";

isolateEnv({ GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_GLOBAL: "/dev/null" });
const makeTempRoot = tempDirs("akan-code-own-");

const large = "x".repeat(CodeSnapshotStore.maxUntrackedBytes + 1);

const session = async () => {
  const root = await makeTempRoot();
  const at = (file: string) => path.join(root, "work", file);
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(at(file)), { recursive: true });
    writeFileSync(at(file), text);
  };
  const read = (file: string) => (existsSync(at(file)) ? readFileSync(at(file), "utf8") : undefined);
  const git = (...args: string[]) => {
    const identity = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"];
    const { exitCode, stderr } = Bun.spawnSync(["git", ...identity, ...args], { cwd: at("."), env: process.env });
    if (exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${stderr.toString()}`);
  };
  write(".gitignore", ".env\nlocal/\n");
  for (const file of ["agent.ts", "mine.ts", "both.ts", "old.ts"]) write(file, "first\n");
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "first");
  const store = new CodeSnapshotStore(at("."), path.join(root, "stores"));
  const edit = (file: string, text: string) => {
    const written = store.watchFile(at(file));
    write(file, text);
    written();
  };
  const command = async (run: () => unknown) => {
    const ended = await store.watchCommand();
    await run();
    await ended();
  };
  return { at, write, read, edit, command, store };
};

describe("/undo", () => {
  test("takes back what the session did and leaves what the person did", async () => {
    const { write, read, edit, store } = await session();
    await store.captureAsync("one");
    edit("agent.ts", "by the agent\n");
    edit("lib/new.ts", "by the agent\n");
    write("mine.ts", "by me\n");
    write("mine-new.ts", "by me\n");
    const undone = await store.stageRevertAsync();
    expect(undone).toEqual({
      checkpointId: "snap-1",
      restored: ["agent.ts"],
      deleted: ["lib/new.ts"],
      leftOut: [],
      failed: [],
      kept: ["mine-new.ts", "mine.ts"],
    });
    expect([read("agent.ts"), read("lib/new.ts")]).toEqual(["first\n", undefined]);
    expect([read("mine.ts"), read("mine-new.ts")]).toEqual(["by me\n", "by me\n"]);
    await store.dispose();
  }, 60_000);

  test("takes back all a command did", async () => {
    const { at, write, read, command, store } = await session();
    await store.captureAsync("one");
    await command(() => {
      write("agent.ts", "by the agent\n");
      write("made/one.ts", "by the agent\n");
      write("made/two.ts", "by the agent\n");
      rmSync(at("old.ts"));
    });
    write("mine.ts", "by me\n");
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: ["agent.ts", "old.ts"],
      deleted: ["made/one.ts", "made/two.ts"],
      kept: ["mine.ts"],
    });
    expect([read("agent.ts"), read("old.ts"), read("made/one.ts")]).toEqual(["first\n", "first\n", undefined]);
    await store.dispose();
  }, 60_000);

  test.each([
    ["after", ["agent", "me"]],
    ["before", ["me", "agent"]],
    ["between", ["agent", "me", "agent"]],
  ])(
    "leaves a file the person changed too: %s the agent",
    async (_, hands) => {
      const { write, read, edit, store } = await session();
      await store.captureAsync("one");
      let text = "first\n";
      for (const hand of hands) {
        text += `${hand}\n`;
        if (hand === "agent") edit("both.ts", text);
        else write("both.ts", text);
      }
      expect(await store.stageRevertAsync()).toMatchObject({ restored: [], kept: ["both.ts"] });
      expect(read("both.ts")).toBe(text);
      expect(await store.stageRevertAsync(undefined, { all: true })).toMatchObject({
        checkpointId: "snap-1",
        restored: ["both.ts"],
        kept: [],
      });
      expect(read("both.ts")).toBe("first\n");
      await store.dispose();
    },
    60_000,
  );

  test("leaves a file the person deleted, and one the person made again", async () => {
    const { at, write, read, edit, store } = await session();
    await store.captureAsync("one");
    edit("agent.ts", "by the agent\n");
    rmSync(at("agent.ts"));
    rmSync(at("old.ts"));
    edit("new.ts", "by the agent\n");
    write("new.ts", "by me\n");
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: [],
      deleted: [],
      kept: ["agent.ts", "new.ts", "old.ts"],
    });
    expect([read("agent.ts"), read("old.ts"), read("new.ts")]).toEqual([undefined, undefined, "by me\n"]);
    await store.dispose();
  }, 60_000);

  test("goes back prompt by prompt, also over what `all` took back", async () => {
    const { write, read, edit, store } = await session();
    await store.captureAsync("one");
    edit("agent.ts", "1\n");
    await store.captureAsync("two");
    edit("agent.ts", "2\n");
    write("mine.ts", "by me\n");
    await store.captureAsync("three");
    edit("agent.ts", "3\n");
    expect(await store.stageRevertAsync()).toMatchObject({ checkpointId: "snap-3", restored: ["agent.ts"], kept: [] });
    expect(await store.stageRevertAsync()).toMatchObject({ checkpointId: "snap-2", kept: ["mine.ts"] });
    expect([read("agent.ts"), read("mine.ts")]).toEqual(["1\n", "by me\n"]);
    expect(await store.stageRevertAsync(undefined, { all: true })).toMatchObject({
      checkpointId: "snap-2",
      restored: ["mine.ts"],
    });
    expect(await store.stageRevertAsync()).toMatchObject({ checkpointId: "snap-1", restored: ["agent.ts"], kept: [] });
    expect([read("agent.ts"), read("mine.ts")]).toEqual(["first\n", "first\n"]);
    for (const [agent, mine] of [
      ["1\n", "first\n"],
      ["1\n", "by me\n"],
      ["2\n", "by me\n"],
      ["3\n", "by me\n"],
    ]) {
      expect((await store.redoAsync())?.kept).toEqual([]);
      expect([read("agent.ts"), read("mine.ts")]).toEqual([agent, mine]);
    }
    await store.dispose();
  }, 60_000);

  test("goes back past several prompts at once", async () => {
    const { write, read, edit, command, store } = await session();
    await store.captureAsync("one");
    edit("agent.ts", "1\n");
    await store.captureAsync("two");
    await command(() => write("agent.ts", "2\n"));
    write("both.ts", "by me\n");
    await store.captureAsync("three");
    edit("both.ts", "by me, then the agent\n");
    expect(await store.stageRevertAsync("snap-1")).toMatchObject({ restored: ["agent.ts"], kept: ["both.ts"] });
    expect(read("agent.ts")).toBe("first\n");
    await store.dispose();
  }, 60_000);

  test("does not take the person's work for its own of an earlier prompt", async () => {
    const { write, read, edit, store } = await session();
    await store.captureAsync("one");
    edit("agent.ts", "1\n");
    write("agent.ts", "first\n");
    await store.captureAsync("two");
    write("agent.ts", "1\n");
    expect(await store.stageRevertAsync()).toMatchObject({ checkpointId: "snap-2", restored: [], kept: ["agent.ts"] });
    expect(read("agent.ts")).toBe("1\n");
    await store.dispose();
  }, 60_000);

  test("goes back to a prompt that an earlier undo had gone behind", async () => {
    const { read, edit, store } = await session();
    await store.captureAsync("one");
    edit("agent.ts", "1\n");
    await store.captureAsync("two");
    edit("agent.ts", "2\n");
    await store.stageRevertAsync("snap-1");
    await store.captureAsync("three");
    edit("agent.ts", "3\n");
    expect(await store.stageRevertAsync("snap-2")).toMatchObject({ restored: ["agent.ts"], kept: [] });
    expect(read("agent.ts")).toBe("1\n");
    await store.dispose();
  }, 60_000);

  test.skipIf(process.platform === "win32")(
    "takes back a command's `chmod`, and leaves the person's",
    async () => {
      const { at, command, store } = await session();
      const isExecutable = (file: string) => (statSync(at(file)).mode & 0o100) > 0;
      await store.captureAsync("one");
      await command(() => chmodSync(at("agent.ts"), 0o755));
      chmodSync(at("mine.ts"), 0o755);
      expect(await store.stageRevertAsync()).toMatchObject({ restored: ["agent.ts"], kept: ["mine.ts"] });
      expect(["agent.ts", "mine.ts"].map(isExecutable)).toEqual([false, true]);
      await store.dispose();
    },
    60_000,
  );

  test("takes back a background command that ran on through a new prompt", async () => {
    const { write, read, store } = await session();
    await store.captureAsync("one");
    const ended = await store.watchCommand();
    write("agent.ts", "1\n");
    await store.captureAsync("two");
    write("agent.ts", "2\n");
    expect(store.isChanging).toBe(true);
    const settled = ended();
    expect(store.isChanging).toBe(false);
    await settled;
    write("mine.ts", "by me\n");
    expect(await store.stageRevertAsync()).toMatchObject({ checkpointId: "snap-2", restored: ["agent.ts"] });
    expect(read("agent.ts")).toBe("1\n");
    expect(await store.stageRevertAsync()).toMatchObject({ checkpointId: "snap-1", restored: ["agent.ts"] });
    expect(read("agent.ts")).toBe("first\n");
    await store.dispose();
  }, 60_000);

  test("counts two commands at once as one, until the last has ended", async () => {
    const { write, edit, store } = await session();
    await store.captureAsync("one");
    const first = await store.watchCommand();
    write("one.ts", "by the agent\n");
    const second = await store.watchCommand();
    await first();
    await first();
    edit("agent.ts", "1\n");
    write("two.ts", "by the agent\n");
    expect(store.isChanging).toBe(true);
    await second();
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: ["agent.ts"],
      deleted: ["one.ts", "two.ts"],
      kept: [],
    });
    await store.dispose();
  }, 60_000);

  test("takes back a rename that was then rewritten", async () => {
    const { at, write, read, edit, command, store } = await session();
    await Bun.sleep(200);
    await store.captureAsync("one");
    await command(() => renameSync(at("agent.ts"), at("renamed.ts")));
    edit("renamed.ts", "nothing of the first is left\n");
    write("mine.ts", "by me\n");
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: ["agent.ts"],
      deleted: ["renamed.ts"],
      leftOut: [],
      kept: ["mine.ts"],
    });
    expect([read("agent.ts"), read("renamed.ts")]).toEqual(["first\n", undefined]);
    await store.dispose();
  }, 60_000);

  test("knows a file by its place on disk, whatever the tool called it", async () => {
    const { at, read, edit, store } = await session();
    const composed = "한글.ts".normalize("NFC");
    await store.captureAsync("one");
    edit("lib/../agent.ts", "by the agent\n");
    edit(composed.normalize("NFD"), "by the agent\n");
    const outside = store.watchFile(at("../outside.ts"));
    writeFileSync(at("../outside.ts"), "by the agent\n");
    outside();
    const undone = await store.stageRevertAsync();
    expect(undone).toMatchObject({ restored: ["agent.ts"], kept: [] });
    expect(undone?.deleted).toHaveLength(1);
    expect(read("../outside.ts")).toBe("by the agent\n");
    await store.dispose();
  }, 60_000);
});

describe("what no checkpoint holds", () => {
  test("is never deleted, also when a command of the session put it there", async () => {
    const { at, write, read, command, store } = await session();
    write(".env", "KEY=1\n");
    write("local/plan.md", "the only copy of a plan\n");
    write("big.bin", large);
    await Bun.sleep(200);
    await store.captureAsync("one");
    await command(() => {
      renameSync(at("local/plan.md"), at("plan.md"));
      write(".gitignore", "\n");
      write("big.bin", "small now\n");
    });
    const undone = await store.stageRevertAsync();
    expect(undone).toMatchObject({ restored: [".gitignore"], deleted: [], kept: [], failed: [] });
    expect(undone?.leftOut.toSorted()).toEqual(["big.bin", "plan.md"]);
    expect([read(".env"), read("plan.md"), read("big.bin")]).toEqual([
      "KEY=1\n",
      "the only copy of a plan\n",
      "small now\n",
    ]);
    await store.dispose();
  }, 60_000);

  test("leaves its place alone, though a file of the session's stands there now", async () => {
    const { at, write, read, command, store } = await session();
    write("big.bin", large);
    await store.captureAsync("one");
    await command(() => rmSync(at("big.bin")));
    await command(() => renameSync(at("agent.ts"), at("big.bin")));
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: ["agent.ts"],
      deleted: [],
      leftOut: ["big.bin"],
      failed: [],
    });
    expect([read("agent.ts"), read("big.bin")]).toEqual(["first\n", "first\n"]);
    await store.dispose();
  }, 60_000);

  test("is not the session's work once a command brought it to light", async () => {
    const { write, read, edit, command, store } = await session();
    await store.captureAsync("one");
    write(".env", "KEY=1\n");
    write("big.bin", large);
    write("big-too.bin", large);
    await command(() => {
      write(".gitignore", "local/\n");
      write("big.bin", "small now\n");
    });
    edit("big-too.bin", "small now\n");
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: [".gitignore"],
      deleted: [],
      kept: [".env", "big-too.bin", "big.bin"],
    });
    expect([read(".env"), read("big.bin")]).toEqual(["KEY=1\n", "small now\n"]);
    await store.dispose();
  }, 60_000);

  test("is not what the session made large", async () => {
    const { write, read, edit, command, store } = await session();
    await store.captureAsync("one");
    edit("agent.ts", large);
    await command(() => write("both.ts", large));
    write("mine.ts", large);
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: ["agent.ts", "both.ts"],
      leftOut: [],
      kept: ["mine.ts"],
    });
    expect([read("agent.ts"), read("both.ts"), read("mine.ts")]).toEqual(["first\n", "first\n", large]);
    expect(await store.redoAsync()).toMatchObject({ restored: ["agent.ts", "both.ts"], leftOut: [], kept: [] });
    expect(read("agent.ts")).toBe(large);
    await store.dispose();
  }, 60_000);

  test("is named when a tool changed it, though git ignores it", async () => {
    const { write, read, edit, store } = await session();
    write(".env", "KEY=1\n");
    write("local/plan.md", "plan\n");
    write("local/log.md", "log\n");
    await store.captureAsync("one");
    edit(".env", "KEY=agent\n");
    edit("local/plan.md", "by the agent\n");
    edit("local/plan.md", "plan\n");
    edit("local/new.md", "by the agent\n");
    write("local/log.md", "by a program\n");
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: [],
      deleted: [],
      leftOut: [".env", "local/new.md"],
      kept: [],
    });
    expect(read(".env")).toBe("KEY=agent\n");
    await store.dispose();
  }, 60_000);

  test("keeps a file of the person's that stands where a folder was", async () => {
    const { at, write, read, edit, command, store } = await session();
    edit("lib/a.ts", "first\n");
    await store.captureAsync("one");
    await command(() => rmSync(at("lib"), { recursive: true }));
    edit("agent.ts", "by the agent\n");
    write("lib", "by me\n");
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: ["agent.ts"],
      failed: ["lib/a.ts"],
      kept: ["lib"],
    });
    expect(read("lib")).toBe("by me\n");
    await store.dispose();
  }, 60_000);
});

describe("/redo", () => {
  test("brings back only what the undo took, and leaves what changed since", async () => {
    const { write, read, edit, store } = await session();
    await store.captureAsync("one");
    edit("agent.ts", "by the agent\n");
    edit("both.ts", "by the agent\n");
    edit("new.ts", "by the agent\n");
    await store.stageRevertAsync();
    write("both.ts", "by me\n");
    write("mine.ts", "by me\n");
    write("mine-new.ts", "by me\n");
    expect(await store.redoAsync()).toMatchObject({
      restored: ["agent.ts", "new.ts"],
      deleted: [],
      kept: ["both.ts"],
      leftOut: [],
    });
    expect(["agent.ts", "new.ts"].map(read)).toEqual(["by the agent\n", "by the agent\n"]);
    expect(["both.ts", "mine.ts", "mine-new.ts"].map(read)).toEqual(["by me\n", "by me\n", "by me\n"]);
    await store.dispose();
  }, 60_000);

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "does not bring back what the undo could not write",
    async () => {
      const { at, read, edit, store } = await session();
      edit("held/a.ts", "first\n");
      await store.captureAsync("one");
      edit("held/a.ts", "by the agent\n");
      edit("agent.ts", "by the agent\n");
      chmodSync(at("held"), 0o555);
      expect(await store.stageRevertAsync()).toMatchObject({ restored: ["agent.ts"], failed: ["held/a.ts"] });
      chmodSync(at("held"), 0o755);
      expect(await store.stageRevertAsync("snap-1")).toMatchObject({ restored: ["held/a.ts"], failed: [] });
      expect(await store.redoAsync()).toMatchObject({ restored: ["held/a.ts"] });
      expect(await store.redoAsync()).toMatchObject({ restored: ["agent.ts"] });
      expect([read("held/a.ts"), read("agent.ts")]).toEqual(["by the agent\n", "by the agent\n"]);
      await store.dispose();
    },
    60_000,
  );
});
