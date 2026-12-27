import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { closeSync, openSync, readSync, statSync } from "node:fs";
import path from "node:path";
import { Logger } from "akanjs/common";
import { ConformanceEnv } from "../../../test/conformance";
import type { SqliteDatabase } from "../database.adaptor";
import { SolidDatabase } from "../solidDatabase";
import { getSolidConfig } from "../solidSqlite";

interface OpenFile {
  filePath: string;
  add: (title: string) => Promise<unknown>;
  /** From how many pages on a commit copies the log itself: SQLite's own 1,000 until a thread does so. */
  ownLimit: () => Promise<number>;
  close: () => Promise<void>;
}

const table = `CREATE TABLE "probe" ("n" INTEGER PRIMARY KEY, "title" TEXT NOT NULL)`;
const insert = `INSERT INTO "probe" ("title") VALUES (?)`;
const limit = "PRAGMA wal_autocheckpoint";
const page = 4096;
/** Two pages of the log and more. */
const wide = "x".repeat(6000);

const opening: { [name: string]: (dir: string) => Promise<OpenFile> } = {
  database: async (dir) => {
    const filePath = path.join(dir, "app.db");
    const { database, close } = await ConformanceEnv.openSqlDriver("sqlite", { sqlite: { filePath } });
    const connection = (database as SqliteDatabase).getConnection();
    await connection.execute(table);
    return {
      filePath,
      add: async (title) => await connection.prepare(insert).run(title),
      ownLimit: async () => Object.values((await connection.prepare(limit).get<Record<string, number>>()) ?? {})[0],
      close,
    };
  },
  "cache and queue file": async (dir) => {
    const filePath = path.join(dir, "solid.db");
    const file = await SolidDatabase.open(getSolidConfig({ solid: { filePath } }), [table]);
    return {
      filePath,
      add: async (title) => await file.write((db) => db.query(insert).run(title)),
      ownLimit: async () => await file.read((db) => Number(db.query(limit).values()[0]?.[0])),
      close: async () => await file.close(),
    };
  },
};

/** SQLite draws new salts for a log each time it starts over. */
const saltsOf = (filePath: string) => {
  const log = openSync(`${filePath}-wal`, "r");
  const head = Buffer.alloc(32);
  readSync(log, head, 0, 32, 0);
  closeSync(log);
  return head.toString("hex", 16, 24);
};
const rowsOf = (filePath: string) => {
  const db = new Database(filePath, { readonly: true });
  const rows = db.query(`SELECT "n" FROM "probe" ORDER BY "n"`).values().flat();
  const sound = db.query("PRAGMA integrity_check").values().flat();
  db.close();
  return { rows, sound };
};

describe("SqliteCheckpoints", () => {
  let folder: { dir: string; remove: () => Promise<void> };
  let file: OpenFile | null;
  let warned: string[];
  let spies: { mockRestore: () => void }[];

  beforeEach(async () => {
    folder = await ConformanceEnv.tempDir("akan-log-");
    file = null;
    warned = [];
    spies = [spyOn(Logger.prototype, "warn").mockImplementation((text: string) => void warned.push(text))];
  });
  afterEach(async () => {
    await file?.close();
    for (const spy of spies) spy.mockRestore();
    await folder.remove();
  });

  const add = async (count: number, isOver: () => Promise<boolean> | boolean = () => false) => {
    for (let n = 1; n <= count; n++) {
      await file?.add(wide);
      if (n % 25) continue;
      await Bun.sleep(1);
      if (await isOver()) return n;
    }
    return count;
  };

  describe.each(Object.entries(opening))("the log of a %s", (_, open) => {
    test("is left to the commits where it never fills", async () => {
      const opened = (file = await open(folder.dir));
      for (let n = 0; n < 200; n++) await opened.add("small");
      expect(await opened.ownLimit()).toBe(1000);
    });

    test("is copied by a thread once it filled, and starts over beneath writes that do not pause", async () => {
      const opened = (file = await open(folder.dir));
      const first = await add(4000, async () => (await opened.ownLimit()) > 1000);
      expect(await opened.ownLimit()).toBe(32_000);

      const [size, salts] = [statSync(opened.filePath).size, saltsOf(opened.filePath)];
      const isCopied = () => statSync(opened.filePath).size > size + 1000 * page && saltsOf(opened.filePath) !== salts;
      const second = await add(10_000, isCopied);
      expect(isCopied()).toBe(true);
      //? So no commit copied any of it: these are fewer pages than its own limit.
      expect(second * 3).toBeLessThan(32_000);

      await opened.close();
      file = null;
      expect(statSync(`${opened.filePath}-wal`, { throwIfNoEntry: false })?.size ?? 0).toBe(0);
      const { rows, sound } = rowsOf(opened.filePath);
      expect([rows.length, sound]).toEqual([first + second, ["ok"]]);
    }, 30_000);
  });

  const RealWorker = globalThis.Worker;
  test.each([
    [
      "cannot be started",
      () => {
        throw new Error("no thread to be had");
      },
    ],
    ["ends", () => new RealWorker(URL.createObjectURL(new Blob([`onmessage = () => { throw new Error("gone"); }`])))],
  ])(
    "copies with the commits as ever where the thread %s, and says so once",
    async (_, start) => {
      const starting = spyOn(globalThis, "Worker").mockImplementation(start as never);
      spies.push(starting);
      const opened = (file = await opening.database(folder.dir));
      const isToldOf = () => warned.some((text) => text.includes("app.db copy it themselves"));
      const count = await add(4000, isToldOf);
      expect(isToldOf()).toBe(true);
      const size = statSync(opened.filePath).size;
      await add(1500);
      expect(statSync(opened.filePath).size).toBeGreaterThan(size + 1000 * page);
      expect([await opened.ownLimit(), starting.mock.calls.length, warned.length]).toEqual([1000, 1, 1]);
      await opened.close();
      file = null;
      expect(rowsOf(opened.filePath).rows.length).toBe(count + 1500);
    },
    30_000,
  );

  test("loses no answered write to a kill while the thread copies", async () => {
    const filePath = path.join(folder.dir, "killed.db");
    let stored = 0;
    for (const more of [2500, 3100, 3700]) {
      const child = Bun.spawn(
        [process.execPath, path.join(import.meta.dir, "checkpointKill.fixture.ts"), filePath, `${stored + 1}`],
        { stdout: "pipe", stderr: "inherit" },
      );
      let answered = 0;
      let said = "";
      for await (const text of child.stdout.pipeThrough(new TextDecoderStream())) {
        const lines = `${said}${text}`.split("\n");
        said = lines.pop() ?? "";
        answered = Number(lines.at(-1) ?? answered);
        if (answered >= stored + more) child.kill("SIGKILL");
      }
      await child.exited;
      expect(answered).toBeGreaterThanOrEqual(stored + more);
      const { rows, sound } = rowsOf(filePath);
      expect(sound).toEqual(["ok"]);
      expect(rows.length).toBeGreaterThanOrEqual(answered);
      expect(rows.every((n, idx) => n === idx + 1)).toBe(true);
      stored = rows.length;
    }
  }, 60_000);
});
