import { describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  utimesSync,
} from "node:fs";
import path from "node:path";
import { tempDirs, writeText } from "@akanjs/devkit/test/testHelpers";
import { CodeSnapshotStore } from "./CodeSnapshotStore";

const makeTempRoot = tempDirs("akan-code-snapshots-");
const day = 24 * 60 * 60_000;

const setup = async () => {
  const home = await makeTempRoot();
  const work = path.join(home, "work");
  await writeText(path.join(work, "a.ts"), "export const a = 1;\n");
  return { home, work, stores: path.join(home, "snapshots"), file: path.join(work, "a.ts") };
};

const unusedFor = (dir: string, ms: number) => {
  const at = new Date(Date.now() - ms);
  for (const file of [path.join(dir, "shadow-index"), dir]) if (existsSync(file)) utimesSync(file, at, at);
};

/** A store as a session of process `pid` leaves it, `ms` after its last checkpoint. */
const leftStore = async (work: string, stores: string, pid: number, ms: number, host?: string) => {
  const before = new Set(existsSync(stores) ? readdirSync(stores) : []);
  await new CodeSnapshotStore(work, stores).captureAsync("a prompt");
  const made = readdirSync(stores).find((name) => !before.has(name)) ?? "";
  const [hash, ownHost, , random] = made.split("-");
  const name = [hash, host ?? ownHost, pid, random].join("-");
  renameSync(path.join(stores, made), path.join(stores, name));
  unusedFor(path.join(stores, name), ms);
  return name;
};

const deadPid = async () => {
  const proc = Bun.spawn([process.execPath, "-e", ""]);
  await proc.exited;
  return proc.pid;
};

describe("a checkpoint store", () => {
  test("goes with its session, and leaves the one of another session in the same workspace working", async () => {
    const { work, stores, file } = await setup();
    const [first, second] = [new CodeSnapshotStore(work, stores), new CodeSnapshotStore(work, stores)];
    await Promise.all([first.captureAsync("one"), second.captureAsync("two")]);
    expect(readdirSync(stores)).toHaveLength(2);
    await first.dispose();
    expect(readdirSync(stores)).toHaveLength(1);
    await writeText(file, "export const a = 2;\n");
    expect((await second.stageRevertAsync(undefined, { all: true }))?.restored).toEqual(["a.ts"]);
    expect(readFileSync(file, "utf8")).toBe("export const a = 1;\n");
    expect(await first.captureAsync("late")).toBeUndefined();
    await second.dispose();
    expect(readdirSync(stores)).toEqual([]);
    expect(readdirSync(work)).toEqual(["a.ts"]);
  }, 60_000);

  test("is not waited for when the session ends in the middle of a checkpoint", async () => {
    const { work, stores } = await setup();
    const store = new CodeSnapshotStore(work, stores);
    const capturing = store.captureAsync("one");
    await store.dispose();
    await capturing;
    expect(existsSync(stores) ? readdirSync(stores) : []).toEqual([]);
  }, 60_000);

  test("is kept until an undo in progress has put every file back", async () => {
    const { work, stores } = await setup();
    const files = Array.from({ length: 1_500 }, (_, at) => path.join(work, `f${at}.ts`));
    await Promise.all(files.map((file) => writeText(file, "before\n")));
    const store = new CodeSnapshotStore(work, stores);
    await store.captureAsync("one");
    await Promise.all(files.map((file) => writeText(file, "after\n")));
    const undone = store.stageRevertAsync(undefined, { all: true });
    //? A file that is being replaced cannot be opened on Windows for a moment.
    const isBack = async (file: string) =>
      (await Bun.file(file)
        .text()
        .catch(() => "")) === "before\n";
    while (!(await Promise.all(files.map(isBack))).includes(true)) await Bun.sleep(1);
    await store.dispose();
    expect((await undone)?.restored).toHaveLength(files.length);
    expect(files.filter((file) => readFileSync(file, "utf8") !== "before\n")).toEqual([]);
    expect(readdirSync(stores)).toEqual([]);
  }, 60_000);

  test("holding a link to another folder leaves that folder alone", async () => {
    const { home, work, stores } = await setup();
    const precious = path.join(home, "precious");
    await writeText(path.join(precious, "keep.txt"), "keep");
    const store = new CodeSnapshotStore(work, stores);
    await store.captureAsync("one");
    symlinkSync(precious, path.join(stores, readdirSync(stores)[0] ?? "", "out"), "dir");
    await store.dispose();
    expect(readdirSync(stores)).toEqual([]);
    expect(readFileSync(path.join(precious, "keep.txt"), "utf8")).toBe("keep");
  }, 60_000);
});

describe("the stores earlier sessions left", () => {
  test("go once their process is gone, and never while it runs", async () => {
    const { work, stores } = await setup();
    const running = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"]);
    try {
      const kept = [
        await leftStore(work, stores, running.pid, 30 * day),
        await leftStore(work, stores, await deadPid(), 60_000),
        await leftStore(work, stores, running.pid, 2 * day, "0123abcd"),
      ];
      await leftStore(work, stores, await deadPid(), 2 * day);
      await leftStore(work, stores, await deadPid(), 15 * day, "0123abcd");
      const mine = new CodeSnapshotStore(work, stores);
      await mine.captureAsync("now");
      const own = readdirSync(stores).filter((name) => name.includes(`-${process.pid}-`));
      expect(own).toHaveLength(1);
      unusedFor(path.join(stores, own[0] ?? ""), 30 * day);
      await CodeSnapshotStore.sweep(stores);
      expect(readdirSync(stores).toSorted()).toEqual([...kept, ...own].toSorted());
      await mine.dispose();
    } finally {
      running.kill();
      await running.exited;
    }
  }, 60_000);

  test("of versions that shared one per workspace go after 14 days without use", async () => {
    const { work, stores } = await setup();
    for (const [name, ms] of [
      ["0123456789abcdef", 15 * day],
      ["fedcba9876543210", 13 * day],
    ] as const) {
      const made = await leftStore(work, stores, 1, 0);
      renameSync(path.join(stores, made), path.join(stores, name));
      unusedFor(path.join(stores, name), ms);
    }
    await CodeSnapshotStore.sweep(stores);
    expect(readdirSync(stores)).toEqual(["fedcba9876543210"]);
  }, 60_000);

  test("are told from everything else in the folder, which stays", async () => {
    const { home, stores } = await setup();
    const outside = path.join(home, "outside");
    await writeText(path.join(outside, "objects", "keep.txt"), "keep");
    await writeText(path.join(outside, "HEAD"), "keep");
    await writeText(path.join(stores, "notes", "HEAD"), "mine");
    await writeText(path.join(stores, "0123456789abcdef", "photo.png"), "not a store");
    await writeText(path.join(stores, "1111111111111111"), "a file");
    symlinkSync(outside, path.join(stores, "2222222222222222"), "dir");
    symlinkSync(outside, path.join(stores, `2222222222222222-01234567-${await deadPid()}-01234567`), "dir");
    unusedFor(outside, 30 * day);
    const before = readdirSync(stores).toSorted();
    for (const name of before)
      if (!lstatSync(path.join(stores, name)).isSymbolicLink()) unusedFor(path.join(stores, name), 30 * day);
    await CodeSnapshotStore.sweep(stores);
    expect(readdirSync(stores).toSorted()).toEqual(before);
    expect(readFileSync(path.join(outside, "objects", "keep.txt"), "utf8")).toBe("keep");
  }, 60_000);

  test("are not looked for through a folder that is itself a link", async () => {
    const { home, work } = await setup();
    const elsewhere = path.join(home, "elsewhere");
    mkdirSync(elsewhere);
    const left = await leftStore(work, elsewhere, await deadPid(), 30 * day);
    symlinkSync(elsewhere, path.join(home, "linked"), "dir");
    await CodeSnapshotStore.sweep(path.join(home, "linked"));
    expect(readdirSync(elsewhere)).toEqual([left]);
    await CodeSnapshotStore.sweep(elsewhere);
    expect(readdirSync(elsewhere)).toEqual([]);
  }, 60_000);
});
