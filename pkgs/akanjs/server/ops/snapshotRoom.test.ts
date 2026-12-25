import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, readdirSync, truncateSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BackupScene } from "./backupScene.fixture";
import { OpsCommand } from "./opsCommand";
import { SnapshotRoom } from "./snapshotRoom";
import { SqliteSnapshot } from "./sqliteSnapshot";

let scene: BackupScene;
const vacuumInto = SqliteSnapshot.vacuumInto;
beforeEach(() => {
  scene = new BackupScene();
});
afterEach(() => {
  SqliteSnapshot.vacuumInto = vacuumInto;
  scene.close();
});

test("a snapshot on a full disk keeps nothing of itself and says how much room it takes, and where", async () => {
  const out = path.join(scene.root, "usb");
  mkdirSync(out);
  SqliteSnapshot.vacuumInto = (_source, target) => {
    writeFileSync(target, "half a copy");
    throw Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" });
  };
  const said: string[] = [];
  const stderr = spyOn(process.stderr, "write").mockImplementation((text) => said.push(String(text)) > 0);
  try {
    expect(await OpsCommand.run(["snapshot", "--id", "s1", "--db", scene.main, "--out", out])).toBe(1);
  } finally {
    stderr.mockRestore();
  }
  expect(said.join("")).toContain(
    `ops snapshot: there is no room for it, and nothing of it was kept. Copying the database takes up to 0.0 MB in ${out}, where `,
  );
  expect(readdirSync(out)).toEqual([]);
});

test("the room of a copy counts the log beside the database, and the queue's own database when it goes along", async () => {
  const solid = path.join(scene.root, "solid.db");
  for (const [file, bytes] of [
    [scene.main, 8_000_000],
    [`${scene.main}-wal`, 2_000_000],
    [solid, 1_000_000],
  ] as const) {
    writeFileSync(file, "");
    truncateSync(file, bytes);
  }
  expect(await SnapshotRoom.takes({ main: scene.main, solid: null })).toBe(15_000_000);
  expect(await SnapshotRoom.takes({ main: scene.main, solid })).toBe(16_500_000);
});
