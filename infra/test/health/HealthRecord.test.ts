import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { HealthRecord } from "./HealthRecord";
import type { HealthKind, HealthPlace } from "./HealthScan";

const cwd = await mkdtemp(path.join(os.tmpdir(), "akan-health-record-"));
afterAll(async () => await rm(cwd, { recursive: true, force: true }));

const placesOf = (counts: Record<string, number>, kind: HealthKind = "casts"): HealthPlace[] =>
  Object.entries(counts).flatMap(([file, count]) =>
    Array.from({ length: count }, (_, line) => ({ kind, file, line: line + 1, what: "as any" })),
  );
const recordOf = (counts: Record<string, number>) => new HealthRecord().rewritten(placesOf(counts), { why: "adopted" });
const filesOf = (files: { file: string }[]) => files.map(({ file }) => file);

const merged = async (base: HealthRecord, ours: HealthRecord, theirs: HealthRecord) => {
  const files = [ours, base, theirs].map((record, index) => ({ record, file: path.join(cwd, `${index}.txt`) }));
  for (const { record, file } of files) await Bun.write(file, record.toString());
  const proc = Bun.spawnSync(["git", "merge-file", "-p", ...files.map(({ file }) => file)]);
  expect(proc.exitCode).toBe(0);
  return HealthRecord.parse(proc.stdout.toString());
};

const before = { "pkgs/one/a.ts": 3, "pkgs/one/b.ts": 1, "pkgs/one/c.ts": 2, "pkgs/@x/two/a.ts": 1 };

describe("HealthRecord", () => {
  test("reads back what it writes, reasons included", () => {
    const text = recordOf(before).toString();
    expect(text).toContain("pkgs/one/a.ts\n  casts 3 -- adopted\npkgs/one/b.ts\n  casts 1 -- adopted\n");
    expect(HealthRecord.parse(text).toString()).toBe(text);
  });

  test("fails a package that holds more than its files are recorded for, naming the files that grew", () => {
    const places = placesOf({ ...before, "pkgs/one/a.ts": 2, "pkgs/one/b.ts": 3 });
    expect(filesOf(recordOf(before).risen(places))).toEqual(["pkgs/one/b.ts"]);
    expect(filesOf(recordOf(before).risen(placesOf({ ...before, "pkgs/@x/two/new.ts": 1 })))).toEqual([
      "pkgs/@x/two/new.ts",
    ]);
  });

  test("holds each number by itself: one that falls makes no room for another kind or package", () => {
    const places = [...placesOf({ ...before, "pkgs/one/a.ts": 0 }), ...placesOf({ "pkgs/one/a.ts": 1 }, "skips")];
    expect(recordOf(before).risen(places)).toMatchObject([{ file: "pkgs/one/a.ts", kind: "skips", recorded: 0 }]);
  });

  test("follows a count that falls or moves, and raises one only with a reason", () => {
    const moved = placesOf({ ...before, "pkgs/one/a.ts": 1, "pkgs/one/new.ts": 1 });
    expect(recordOf(before).risen(moved)).toEqual([]);
    expect(filesOf(recordOf(before).behind(moved))).toEqual(["pkgs/one/a.ts", "pkgs/one/new.ts"]);
    expect(recordOf(before).rewritten(moved).behind(moved)).toEqual([]);

    const grown = placesOf({ ...before, "pkgs/one/a.ts": 4 });
    expect(recordOf(before).rewritten(grown).toString()).toBe(recordOf(before).toString());
    expect(recordOf(before).rewritten(grown, { why: "the vendor's types lag" }).toString()).toContain(
      "pkgs/one/a.ts\n  casts 4 -- the vendor's types lag\npkgs/one/b.ts\n  casts 1 -- adopted\n",
    );
  });

  test("keeps the path of a file that holds nothing any more, until it is tidied", () => {
    const places = placesOf({ ...before, "pkgs/one/b.ts": 0 });
    expect(recordOf(before).rewritten(places).toString()).toContain("pkgs/one/b.ts\npkgs/one/c.ts\n");
    expect(recordOf(before).rewritten(places, { tidy: true }).toString()).not.toContain("pkgs/one/b.ts");
  });

  test("two branches that change neighbours merge without a conflict, and the merged record fits the merged source", async () => {
    const base = recordOf(before);
    const change = (counts: Record<string, number>) => base.rewritten(placesOf({ ...before, ...counts }));
    for (const [ours, theirs] of [
      [{ "pkgs/one/a.ts": 2 }, { "pkgs/one/b.ts": 0 }],
      [{ "pkgs/one/a.ts": 0 }, { "pkgs/one/b.ts": 0 }],
      [{ "pkgs/one/a.ts": 0, "pkgs/one/c.ts": 1 }, { "pkgs/one/b.ts": 0 }],
    ] as Record<string, number>[][]) {
      const both = placesOf({ ...before, ...ours, ...theirs });
      const record = await merged(base, change(ours), change(theirs));
      expect([...record.risen(both), ...record.behind(both)]).toEqual([]);
    }
  });

  test("says what to do with a conflict it cannot read", () => {
    expect(() => HealthRecord.parse("pkgs/one/a.ts\n<<<<<<< HEAD\n  casts 2\n")).toThrow("keep the higher count");
  });
});
