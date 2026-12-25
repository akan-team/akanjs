import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readdirSync, renameSync, rmSync, utimesSync } from "node:fs";
import { large, snapshotSession } from "./codeSnapshotSession.fixture";

describe("what the person wrote after the prompt", () => {
  test("is back in its place after a command moved, rewrote, replaced or removed it", async () => {
    const { at, write, read, edit, command, store } = await snapshotSession();
    await store.captureAsync("one");
    for (const file of [
      "mine.ts",
      "moved.ts",
      "rewritten.ts",
      "copied.ts",
      "gone.ts",
      "both.ts",
      "dir/a.ts",
      "dir/b.ts",
    ])
      write(file, `my ${file}\n`);
    await command(() => {
      mkdirSync(at("lib"));
      renameSync(at("mine.ts"), at("lib/mine.ts"));
      renameSync(at("moved.ts"), at("lib/moved.ts"));
      renameSync(at("rewritten.ts"), at("lib/rewritten.ts"));
      write("lib/rewritten.ts", "my rewritten.ts, formatted\n");
      copyFileSync(at("copied.ts"), at("lib/copied.ts"));
      copyFileSync(at("agent.ts"), at("both.ts"));
      rmSync(at("gone.ts"));
      renameSync(at("dir"), at("lib/dir"));
    });
    expect(await store.stageRevertAsync()).toMatchObject({ failed: [], leftOut: [] });
    for (const file of [
      "mine.ts",
      "moved.ts",
      "rewritten.ts",
      "copied.ts",
      "gone.ts",
      "both.ts",
      "dir/a.ts",
      "dir/b.ts",
    ])
      expect([file, read(file)]).toEqual([file, `my ${file}\n`]);
    expect(["mine.ts", "moved.ts", "copied.ts", "dir/a.ts"].map((file) => read(`lib/${file}`))).toEqual(
      Array.from({ length: 4 }, () => undefined),
    );
    edit("agent.ts", "by the agent\n");
    await store.dispose();
  }, 60_000);

  test("is named, and `all` takes it as well", async () => {
    const { at, write, read, command, store } = await snapshotSession();
    await store.captureAsync("one");
    write("mine.ts", "by me\n");
    write("new.ts", "by me\n");
    await command(() => {
      renameSync(at("new.ts"), at("moved.ts"));
      write("mine.ts", "by the agent\n");
      write("agent.ts", "by the agent\n");
    });
    expect(await store.stageRevertAsync()).toEqual({
      checkpointId: "snap-1",
      restored: ["agent.ts"],
      deleted: ["moved.ts"],
      putBack: ["mine.ts", "new.ts"],
      leftOut: [],
      failed: [],
      kept: [],
    });
    expect(await store.stageRevertAsync(undefined, { all: true })).toMatchObject({
      checkpointId: "snap-1",
      restored: ["mine.ts"],
      deleted: ["new.ts"],
    });
    expect([read("mine.ts"), read("new.ts"), read("moved.ts")]).toEqual(["first\n", undefined, undefined]);
    await store.dispose();
  }, 60_000);

  test("is back after a tool wrote over it, and no copy is made of a file git ignores", async () => {
    const { write, read, edit, git, store, stores } = await snapshotSession();
    await store.captureAsync("one");
    for (const file of ["mine.ts", "new.ts", ".env"]) {
      write(file, `my ${file}\n`);
      edit(file, "by the agent\n");
    }
    const [copied, ignored] = ["mine.ts", ".env"].map((file) => {
      write("local/text", `my ${file}\n`);
      return git("hash-object", "local/text").trim();
    });
    expect(await store.stageRevertAsync()).toMatchObject({ putBack: ["mine.ts", "new.ts"], leftOut: [".env"] });
    expect(["mine.ts", "new.ts", ".env"].map(read)).toEqual(["my mine.ts\n", "my new.ts\n", "by the agent\n"]);
    const objects = readdirSync(stores, { recursive: true, encoding: "utf8" }).map((name) =>
      name.split(/[\\/]/).slice(-2).join(""),
    );
    expect([copied, ignored].map((text) => objects.includes(text ?? ""))).toEqual([true, false]);
    await store.dispose();
  }, 60_000);

  test("stays where the session put it when its own place is taken, or the person gave that up", async () => {
    const { at, write, read, command, store } = await snapshotSession();
    write("early.ts", "my early.ts\n");
    await store.captureAsync("one");
    write("mine.ts", "my first\n");
    write("folder.ts", "my folder.ts\n");
    write("dropped.ts", "my dropped.ts\n");
    await command(() => {
      renameSync(at("mine.ts"), at("moved.ts"));
      renameSync(at("folder.ts"), at("folder-moved.ts"));
      renameSync(at("early.ts"), at("early-moved.ts"));
      renameSync(at("agent.ts"), at("agent-moved.ts"));
      copyFileSync(at("dropped.ts"), at("copy.ts"));
    });
    write("mine.ts", "my second\n");
    write("folder.ts/inside.ts", "my inside.ts\n");
    write("early.ts", "my late.ts\n");
    rmSync(at("dropped.ts"));
    const undone = await store.stageRevertAsync();
    expect([read("moved.ts"), read("mine.ts")]).toEqual(["my first\n", "my second\n"]);
    expect([read("folder-moved.ts"), read("folder.ts/inside.ts")]).toEqual(["my folder.ts\n", "my inside.ts\n"]);
    expect([read("early-moved.ts"), read("early.ts")]).toEqual(["my early.ts\n", "my late.ts\n"]);
    expect([read("agent-moved.ts"), read("agent.ts")]).toEqual([undefined, "first\n"]);
    expect([read("copy.ts"), read("dropped.ts")]).toEqual(["my dropped.ts\n", undefined]);
    expect(undone?.kept).toEqual(expect.arrayContaining(["copy.ts", "early-moved.ts", "folder-moved.ts", "moved.ts"]));
    await store.dispose();
  }, 60_000);

  test("stays where a command moved and changed it at once, once its own place is taken", async () => {
    const { at, write, read, edit, command, store } = await snapshotSession();
    await store.captureAsync("one");
    const lines = "my first\n".repeat(20);
    write("mine.ts", lines);
    await command(() => {
      rmSync(at("mine.ts"));
      write("lib/mine.ts", `${lines}formatted\n`);
    });
    await store.captureAsync("two");
    edit("lib/mine.ts", `${lines}formatted, by a tool\n`);
    await command(() => {
      renameSync(at("lib/mine.ts"), at("last.ts"));
      write("last.ts", `${lines}formatted twice\n`);
    });
    write("mine.ts", "my second\n");
    expect(await store.stageRevertAsync()).toMatchObject({ deleted: ["last.ts"], restored: ["lib/mine.ts"] });
    await store.redoAsync();
    expect(await store.stageRevertAsync("snap-1")).toMatchObject({ deleted: [], kept: ["last.ts", "mine.ts"] });
    expect([read("mine.ts"), read("last.ts")]).toEqual(["my second\n", `${lines}formatted twice\n`]);
    await store.dispose();
  }, 60_000);

  test("stays where a command moved it after a tool had changed it, once its own place is taken", async () => {
    const { at, write, read, edit, command, store } = await snapshotSession();
    await store.captureAsync("one");
    write("mine.ts", "my first\n");
    edit("mine.ts", "my first\nand the agent's\n");
    await command(() => renameSync(at("mine.ts"), at("moved.ts")));
    write("mine.ts", "my second\n");
    expect(await store.stageRevertAsync()).toMatchObject({ deleted: [], kept: ["mine.ts", "moved.ts"] });
    expect([read("mine.ts"), read("moved.ts")]).toEqual(["my second\n", "my first\nand the agent's\n"]);
    await store.dispose();
  }, 60_000);

  test("comes back where a command had moved it, when the agent wrote over it there", async () => {
    const { at, write, read, edit, command, store } = await snapshotSession();
    await store.captureAsync("one");
    write("mine.ts", "my first\n");
    await command(() => renameSync(at("mine.ts"), at("moved.ts")));
    edit("moved.ts", "by the agent\n");
    write("mine.ts", "my second\n");
    expect(await store.stageRevertAsync()).toMatchObject({ putBack: ["moved.ts"], kept: ["mine.ts"] });
    expect([read("mine.ts"), read("moved.ts")]).toEqual(["my second\n", "my first\n"]);
    await store.dispose();
  }, 60_000);

  test("is not lost with the agent's work of an earlier prompt, once the place of that is taken", async () => {
    const { at, write, read, edit, command, store } = await snapshotSession();
    await store.captureAsync("one");
    edit("made.ts", "by the agent\n");
    edit("changed.ts", "by the agent, for long\n".repeat(20));
    await store.captureAsync("two");
    await command(() => {
      renameSync(at("made.ts"), at("made-moved.ts"));
      renameSync(at("changed.ts"), at("changed-moved.ts"));
    });
    edit("changed-moved.ts", `${read("changed-moved.ts")}once more\n`);
    write("made.ts", "by me\n");
    write("changed.ts", "by me too\n");
    const kept = ["changed-moved.ts", "changed.ts", "made-moved.ts", "made.ts"];
    expect(await store.stageRevertAsync()).toMatchObject({ deleted: [], kept });
    expect(await store.stageRevertAsync()).toMatchObject({ deleted: ["changed-moved.ts", "made-moved.ts"] });
    expect([read("made.ts"), read("changed.ts")]).toEqual(["by me\n", "by me too\n"]);
    await store.dispose();
  }, 60_000);

  test("is left alone after commands stashed it and brought it back", async () => {
    const { write, read, edit, command, git, store } = await snapshotSession();
    await store.captureAsync("one");
    write("mine.ts", "by me\n");
    write("new.ts", "by me\n");
    edit("agent.ts", "by the agent\n");
    await command(() => git("stash", "-u"));
    expect([read("mine.ts"), read("new.ts")]).toEqual(["first\n", undefined]);
    await command(() => git("stash", "pop"));
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: ["agent.ts"],
      deleted: [],
      putBack: [],
      kept: ["mine.ts", "new.ts"],
    });
    expect([read("mine.ts"), read("new.ts")]).toEqual(["by me\n", "by me\n"]);
    await store.dispose();
  }, 60_000);

  test("is left alone when a command of an earlier prompt had taken it", async () => {
    const { at, write, read, edit, command, git, store } = await snapshotSession();
    write("early.ts", "by me, before the first prompt\n");
    await store.captureAsync("one");
    write("mine.ts", "by me, a change\n");
    write("new.ts", "by me, a new file\n");
    write("formatted.ts", "by me, for long\n".repeat(20));
    edit("agent.ts", "by the agent\n");
    await command(() => git("stash", "-u"));
    await store.captureAsync("two");
    await command(() => git("stash", "pop"));
    await command(() => {
      renameSync(at("formatted.ts"), at("moved.ts"));
      write("moved.ts", `${read("moved.ts")}formatted\n`);
    });
    const kept = ["early.ts", "mine.ts", "moved.ts", "new.ts"];
    expect(await store.stageRevertAsync()).toMatchObject({ restored: ["agent.ts"], deleted: [], kept });
    expect(["early.ts", "mine.ts", "new.ts"].map(read)).toEqual([
      "by me, before the first prompt\n",
      "by me, a change\n",
      "by me, a new file\n",
    ]);
    await store.dispose();
  }, 60_000);

  test("does not hold up the undo of an agent that took its own change back", async () => {
    const { write, read, edit, store } = await snapshotSession();
    write("mine.ts", "by me\n");
    await store.captureAsync("one");
    edit("mine.ts", "by the agent\n");
    await store.captureAsync("two");
    edit("mine.ts", "by me\n");
    expect(await store.stageRevertAsync()).toMatchObject({ restored: ["mine.ts"], kept: [] });
    expect(read("mine.ts")).toBe("by the agent\n");
    await store.dispose();
  }, 60_000);

  test("stays along a chain of moves, when the first place of it is taken", async () => {
    const { at, write, read, command, store } = await snapshotSession();
    await store.captureAsync("one");
    write("a.ts", "my a\n");
    write("b.ts", "my b\n");
    await command(() => {
      renameSync(at("b.ts"), at("c.ts"));
      renameSync(at("a.ts"), at("b.ts"));
    });
    write("a.ts", "my second a\n");
    expect(await store.stageRevertAsync()).toMatchObject({ deleted: [], kept: ["a.ts", "b.ts", "c.ts"] });
    expect(["a.ts", "b.ts", "c.ts"].map(read)).toEqual(["my second a\n", "my a\n", "my b\n"]);
    await store.dispose();
  }, 60_000);

  test("is back in its place after a command let two files of one size and second change places", async () => {
    const { at, write, read, command, store } = await snapshotSession();
    write("mine.ts", "my first\n");
    write("both.ts", "my other\n");
    const second = Math.floor(Date.now() / 1000);
    for (const file of ["mine.ts", "both.ts"]) utimesSync(at(file), second, second);
    //? As old as a file is in the second it was written, git reads it anyway.
    await Bun.sleep(1_100);
    await store.captureAsync("one");
    await command(() => {
      renameSync(at("mine.ts"), at("held.ts"));
      renameSync(at("both.ts"), at("mine.ts"));
      renameSync(at("held.ts"), at("both.ts"));
    });
    expect(await store.stageRevertAsync()).toMatchObject({ restored: ["both.ts", "mine.ts"], kept: [] });
    expect([read("mine.ts"), read("both.ts")]).toEqual(["my first\n", "my other\n"]);
    await store.dispose();
  }, 60_000);

  test("holds back no file that a command only changed, nor any once the person replaced it", async () => {
    const { at, write, command, store } = await snapshotSession();
    await store.captureAsync("one");
    write("new.ts", "by me\n");
    write("other.ts", "by me, another\n");
    await command(() => {
      rmSync(at("new.ts"));
      write("agent.ts", "by the agent\n");
    });
    await command(() => {
      rmSync(at("other.ts"));
      write("made.ts", "by the agent\n");
    });
    await command(() => write("other.ts", "by me, another\n"));
    write("new.ts", "by me again\n");
    write("other.ts", "by me again, another\n");
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: ["agent.ts"],
      deleted: ["made.ts"],
      kept: ["new.ts", "other.ts"],
    });
    await store.dispose();
  }, 60_000);

  test("stays the person's once it was put back, also when the agent had written the same before", async () => {
    const { write, read, edit, store } = await snapshotSession();
    await store.captureAsync("one");
    edit("both.ts", "second\n");
    edit("both.ts", "third\n");
    await store.captureAsync("two");
    write("both.ts", "second\n");
    edit("both.ts", "fourth\n");
    expect(await store.stageRevertAsync()).toMatchObject({ putBack: ["both.ts"] });
    expect(await store.stageRevertAsync()).toMatchObject({ checkpointId: "snap-1", restored: [], kept: ["both.ts"] });
    expect(read("both.ts")).toBe("second\n");
    await store.dispose();
  }, 60_000);

  test("does not hold back the agent's own files, and a version git had is not missed", async () => {
    const { write, read, edit, command, git, store } = await snapshotSession();
    await store.captureAsync("one");
    write("new.ts", "by me\n");
    edit("agent.ts", "by the agent\n");
    await command(() => git("stash", "-u"));
    await command(() => git("stash", "pop"));
    write("new.ts", "by me again\n");
    expect(await store.stageRevertAsync()).toMatchObject({ restored: ["agent.ts"], kept: ["new.ts"] });
    await store.redoAsync();
    await store.captureAsync("two");
    await command(() => git("checkout", "agent.ts"));
    expect(read("agent.ts")).toBe("first\n");
    expect(await store.stageRevertAsync()).toMatchObject({ restored: ["agent.ts"], kept: [] });
    expect(read("agent.ts")).toBe("by the agent\n");
    await store.dispose();
  }, 60_000);

  test("is not lost to a `/redo` whose place for it was taken since the undo", async () => {
    const { at, write, read, edit, command, store } = await snapshotSession();
    await store.captureAsync("one");
    await command(() => renameSync(at("mine.ts"), at("moved.ts")));
    write("mine.ts", "by me\n");
    await store.stageRevertAsync(undefined, { all: true });
    expect([read("mine.ts"), read("moved.ts")]).toEqual(["first\n", undefined]);
    for (const file of ["agent.ts", "both.ts", "old.ts"]) write(file, `${file}\n`);
    edit("moved.ts", "by the agent\n");
    expect(await store.redoAsync()).toMatchObject({ restored: [], kept: ["mine.ts", "moved.ts"] });
    expect([read("mine.ts"), read("moved.ts")]).toEqual(["first\n", "by the agent\n"]);
    await store.dispose();
  }, 60_000);

  test("while the check after a turn ran is left alone, and what the check fixed is not", async () => {
    const { at, write, read, edit, check, store } = await snapshotSession();
    await store.captureAsync("one");
    edit("agent.ts", "by the agent\n");
    edit("deleted.ts", "by the agent\n");
    await check(() => {
      write("agent.ts", "by the agent, formatted\n");
      write("libs/a/index.ts", "generated\n");
      write("libs/a/akan.baseline.json", "{}\n");
      write("mine.ts", "by me\n");
      write("new.ts", "by me\n");
      rmSync(at("deleted.ts"));
    });
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: ["agent.ts"],
      deleted: ["libs/a/akan.baseline.json", "libs/a/index.ts"],
      kept: ["mine.ts", "new.ts"],
    });
    expect([read("mine.ts"), read("new.ts")]).toEqual(["by me\n", "by me\n"]);
    await store.dispose();
  }, 60_000);

  test("is not deleted where a command moved it from a place no copy is made of", async () => {
    const { at, write, read, edit, command, store } = await snapshotSession();
    await store.captureAsync("one");
    write(".env", "KEY=1\n");
    write("local/plan.md", "the only copy of a plan\n");
    write("local/notes.md", "the only notes\n");
    write("deploy/.env", "KEY=of the server\n");
    write("big.bin", large);
    await Bun.sleep(200);
    await command(() => {
      renameSync(at(".env"), at("settings.txt"));
      renameSync(at("local/plan.md"), at("plan.md"));
      copyFileSync(at("deploy/.env"), at("deploy/settings.txt"));
      rmSync(at("deploy/.env"));
      copyFileSync(at("big.bin"), at("copied.bin"));
      write("agent.ts", "by the agent\n");
    });
    edit("plan.md", "by the agent\n");
    await command(() => rmSync(at("plan.md")));
    const undone = await store.stageRevertAsync();
    expect(undone).toMatchObject({
      restored: ["agent.ts"],
      deleted: [],
      putBack: ["plan.md"],
      kept: ["deploy/settings.txt", "settings.txt"],
    });
    expect(["settings.txt", "deploy/settings.txt", "plan.md"].map(read)).toEqual([
      "KEY=1\n",
      "KEY=of the server\n",
      "the only copy of a plan\n",
    ]);
    await store.dispose();
  }, 60_000);

  test("stays the person's through `/undo all`, `/redo` and `/undo`", async () => {
    const { write, read, edit, command, store } = await snapshotSession();
    await store.captureAsync("one");
    write("mine.ts", "by me\n");
    write("new.ts", "by me\n");
    edit("agent.ts", "by the agent\n");
    write("both.ts", "by me\n");
    await command(() => write("both.ts", "by me, then the agent\n"));
    for (const _ of [1, 2]) {
      expect(await store.stageRevertAsync(undefined, { all: true })).toMatchObject({
        checkpointId: "snap-1",
        kept: [],
      });
      expect(["mine.ts", "new.ts", "agent.ts", "both.ts"].map(read)).toEqual([
        "first\n",
        undefined,
        "first\n",
        "first\n",
      ]);
      await store.redoAsync();
      expect(["mine.ts", "new.ts", "agent.ts", "both.ts"].map(read)).toEqual([
        "by me\n",
        "by me\n",
        "by the agent\n",
        "by me, then the agent\n",
      ]);
    }
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: ["agent.ts"],
      putBack: ["both.ts"],
      kept: ["mine.ts", "new.ts"],
    });
    expect(["mine.ts", "new.ts", "agent.ts", "both.ts"].map(read)).toEqual([
      "by me\n",
      "by me\n",
      "first\n",
      "by me\n",
    ]);
    expect(await store.redoAsync()).toMatchObject({ restored: ["agent.ts", "both.ts"] });
    expect(read("both.ts")).toBe("by me, then the agent\n");
    await store.dispose();
  }, 60_000);

  test("is not brought back by an earlier undo, once `all` took it", async () => {
    const { write, read, edit, store } = await snapshotSession();
    await store.captureAsync("one");
    edit("both.ts", "by the agent\n");
    await store.captureAsync("two");
    write("both.ts", "by me\n");
    edit("both.ts", "by me, then the agent\n");
    await store.stageRevertAsync(undefined, { all: true });
    expect(read("both.ts")).toBe("by the agent\n");
    expect(await store.stageRevertAsync()).toMatchObject({ checkpointId: "snap-1", restored: ["both.ts"], kept: [] });
    expect(read("both.ts")).toBe("first\n");
    await store.dispose();
  }, 60_000);
});

test("an undo after a new prompt does not go back into what an earlier one took back", async () => {
  const { read, edit, store } = await snapshotSession();
  for (const text of ["1\n", "2\n", "3\n"]) {
    await store.captureAsync(text);
    edit("agent.ts", text);
  }
  await store.stageRevertAsync();
  await store.stageRevertAsync();
  expect(read("agent.ts")).toBe("1\n");
  await store.commitRevert();
  await store.captureAsync("4\n");
  edit("agent.ts", "4\n");
  const gone: (string | undefined)[] = [];
  for (let undo = await store.stageRevertAsync(); undo; undo = await store.stageRevertAsync())
    gone.push(read("agent.ts"));
  expect(gone).toEqual(["1\n", "first\n"]);
  await store.dispose();
}, 60_000);
