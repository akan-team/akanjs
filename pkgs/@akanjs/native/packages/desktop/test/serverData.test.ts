import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, linkSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DesktopServer } from "../src/server.ts";
import { createServerStatus } from "../src/server.ts";
import { takeBackDatabase } from "../src/serverData.ts";

let dataDir = "";
let database = "";
let copy = "";
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "akan-native-server-data-"));
  database = join(dataDir, "app.db");
  copy = `${database}.pre-migration`;
  fill(copy, "older");
  fill(database, "newer");
  writeFileSync(join(dataDir, "migration.json"), JSON.stringify({ session: "s1", database, copy }));
});
afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

const fill = (file: string, row: string) => {
  const db = new Database(file);
  db.run("PRAGMA journal_mode = WAL");
  db.run("CREATE TABLE note (text TEXT)");
  db.run("INSERT INTO note VALUES (?)", [row]);
  db.close();
};
const rowsOf = (file: string) => {
  const db = new Database(file);
  try {
    return db
      .query<{ text: string }, []>("SELECT text FROM note")
      .all()
      .map(({ text }) => text);
  } finally {
    db.close();
  }
};
const files = () =>
  [database, copy, `${database}.pre-rollback`, join(dataDir, "migration.json")].map((file) => existsSync(file));

test("only the run that migrated the database is taken back, and the newer rows stay beside it", async () => {
  expect(await takeBackDatabase(dataDir, "s2")).toBe(false);
  expect(await takeBackDatabase(dataDir, undefined)).toBe(false);
  expect(rowsOf(database)).toEqual(["newer"]);
  expect(await takeBackDatabase(dataDir, "s1")).toBe(true);
  expect(rowsOf(database)).toEqual(["older"]);
  expect(rowsOf(`${database}.pre-rollback`)).toEqual(["newer"]);
  expect(files()).toEqual([true, false, true, false]);
  expect(await takeBackDatabase(dataDir, "s1")).toBe(false);
});

test("a call cut short between any two of its steps is finished by the next one", async () => {
  linkSync(database, `${database}.pre-rollback`);
  expect(await takeBackDatabase(dataDir, "s1")).toBe(true);
  expect(rowsOf(database)).toEqual(["older"]);
  expect(rowsOf(`${database}.pre-rollback`)).toEqual(["newer"]);

  fill(copy, "older still");
  writeFileSync(join(dataDir, "migration.json"), JSON.stringify({ session: "s1", database, copy }));
  renameSync(copy, database);
  expect(await takeBackDatabase(dataDir, "s1")).toBe(true);
  expect(rowsOf(database)).toEqual(["older still"]);
  expect(existsSync(join(dataDir, "migration.json"))).toBe(false);
});

test("rows still in the log of a server that was killed are kept with the newer database", async () => {
  const killed = Bun.spawnSync([
    process.execPath,
    "-e",
    `const { Database } = require("bun:sqlite");
const db = new Database(${JSON.stringify(database)});
db.run("INSERT INTO note VALUES ('unsaved')");
process.kill(process.pid, "SIGKILL");`,
  ]);
  expect(killed.exitCode).not.toBe(0);
  expect(existsSync(`${database}-wal`)).toBe(true);
  expect(await takeBackDatabase(dataDir, "s1")).toBe(true);
  expect(existsSync(`${database}-wal`)).toBe(false);
  expect(rowsOf(database)).toEqual(["older"]);
  expect(rowsOf(`${database}.pre-rollback`)).toEqual(["newer", "unsaved"]);
});

test("a database another process still has open is waited for, then left as it is", async () => {
  const holder = new Database(database);
  holder.query("SELECT text FROM note").all();
  await expect(takeBackDatabase(dataDir, "s1", 200)).rejects.toThrow("still open in another process");
  expect(files()).toEqual([true, true, false, true]);
  expect(rowsOf(database)).toEqual(["newer"]);
  const taken = takeBackDatabase(dataDir, "s1");
  holder.close();
  expect(await taken).toBe(true);
  expect(rowsOf(database)).toEqual(["older"]);
});

test("a database too damaged to open is put aside as it is", async () => {
  writeFileSync(database, "not a database");
  expect(await takeBackDatabase(dataDir, "s1")).toBe(true);
  expect(rowsOf(database)).toEqual(["older"]);
  expect(readFileSync(`${database}.pre-rollback`, "utf8")).toBe("not a database");
});

test("the server ends before its database is taken back, and only an app whose server migrates has any", async () => {
  const steps: string[] = [];
  const stopping = {
    ready: Promise.resolve(true),
    stop: async () => void steps.push(`stopped over ${rowsOf(database)}`),
  } as unknown as DesktopServer;
  const plain = createServerStatus();
  plain.follow(stopping);
  expect(await plain.status.takeBack("s1")).toBe(false);
  expect(steps).toEqual([]);
  const migrating = createServerStatus({ migrates: dataDir });
  migrating.follow(stopping);
  expect(await migrating.status.takeBack("s1")).toBe(true);
  expect(steps).toEqual(["stopped over newer"]);
  expect(rowsOf(database)).toEqual(["older"]);
  expect(plain.status.session).not.toBe("s1");
  expect(migrating.status.session).toBe("s1");
});
