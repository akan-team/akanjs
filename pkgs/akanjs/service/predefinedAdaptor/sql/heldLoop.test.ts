import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { LoopClock } from "../../loopTurn.fixture";
import { heldConstant, heldDatabase, heldSchema } from "./members/memberModel.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import { StatementProbe } from "./statementProbe";

const idOf = (idx: number) => idx.toString(16).padStart(24, "0");
const held = (idx: number) => ({
  org: idOf(1),
  owner: idOf(2),
  members: [idOf(3)],
  tags: ["one"],
  nums: [1],
  parts: Array.from({ length: 60 }, (_, part) => ({ file: `part ${part}` })),
  status: "open",
  title: `row ${idx}`,
  rank: 0,
});

interface HeldDocument {
  id: string;
  rank: number;
  set: (patch: { rank: number }) => { save: () => Promise<unknown> };
}

describe.each([{ memory: false }, { memory: true }])(
  "a caller that only SQLite answers (in memory: $memory)",
  (options) => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const rows = 150;

    beforeEach(async () => {
      driver = await ConformanceEnv.openSqlDriver("sqlite", options);
      store = new SqlDocumentStore(driver.database, heldConstant, heldDatabase, heldSchema(), driver.dialect);
      await store.ensure();
      await store.importRows(
        Array.from({ length: rows }, (_, idx) => ({
          id: idOf(idx),
          createdAt: idx,
          updatedAt: idx,
          removedAt: null,
          _doc: held(idx),
        })),
      );
    });
    afterEach(async () => {
      LoopClock.stop();
      StatementProbe.install(null);
      await driver.close();
    });

    test("lets the loop go round during many reads in a row, and during as many at once", async () => {
      await LoopClock.start({ step: 0.4 });
      const read = async (_: unknown, idx: number) => await store.pickById(idOf(idx));
      const inARow = async () => {
        for (let idx = 0; idx < rows; idx++) await read(null, idx);
      };
      expect(await LoopClock.roundsDuring(inARow)).toBeGreaterThan(4);
      const together = async () => await Promise.all(Array.from({ length: rows }, read));
      expect(await LoopClock.roundsDuring(together)).toBeGreaterThan(4);
    });

    test("lets the loop go round during many writes in a row, and inside one transaction that long", async () => {
      await LoopClock.start({ step: 0.4 });
      const saves = async () => {
        for (let idx = 0; idx < rows; idx++) await store.update(idOf(idx), { rank: idx });
      };
      expect(await LoopClock.roundsDuring(saves)).toBeGreaterThan(4);
      const inOne = async () => await driver.database.transaction(saves);
      expect(await LoopClock.roundsDuring(inOne)).toBeGreaterThan(2);
    });

    test("lets the loop go round while the rows of long lists become documents", async () => {
      await LoopClock.start({ step: 4 });
      let found: { title: string }[][] = [];
      const list = async () => (await store.find({}, { sort: { id: 1 } })) as { title: string }[];
      const lists = async () => {
        found = await Promise.all(Array.from({ length: 12 }, list));
      };
      expect(await LoopClock.roundsDuring(lists)).toBeGreaterThan(2);
      for (const rowsFound of found) {
        expect(rowsFound).toHaveLength(rows);
        expect(rowsFound.at(-1)?.title).toBe(`row ${rows - 1}`);
      }
    });

    test("shows others only what was committed while a long transaction lets them in", async () => {
      await LoopClock.start({ step: 0.4 });
      const seen: unknown[] = [];
      let isWritten = false;
      let isDone = false;
      const watching = (async () => {
        for (; !isDone; await LoopClock.goRound()) {
          const { rank } = await store.pickById(idOf(0));
          if (isWritten && !isDone) seen.push(rank);
        }
      })();
      await driver.database.transaction(async () => {
        await store.update(idOf(0), { rank: 7 });
        isWritten = true;
        for (let idx = 1; idx < rows; idx++) await store.update(idOf(idx), { rank: 7 });
        isDone = true;
      });
      await watching;
      expect(seen.length).toBeGreaterThan(0);
      expect(new Set(seen)).toEqual(new Set([0]));
      expect((await store.pickById(idOf(0))).rank).toBe(7);
    });

    test("lets no one who came after a read go before the write that follows it", async () => {
      await driver.database.getConnection().execute(`CREATE TABLE "job" ("takenBy" TEXT)`);
      await driver.database.getConnection().execute(`INSERT INTO "job" VALUES (NULL)`);
      await LoopClock.start();
      const taken: string[] = [];
      const take = async (name: string, meanwhile?: () => void) => {
        const connection = driver.database.getConnection();
        const job = await connection.prepare(`SELECT "takenBy" FROM "job"`).get<{ takenBy: string | null }>();
        meanwhile?.();
        if (job?.takenBy) return;
        await connection.prepare(`UPDATE "job" SET "takenBy" = ?`).run(name);
        taken.push(name);
      };
      let second: Promise<void> | undefined;
      await take("first", () => {
        LoopClock.hold(25);
        second = take("second");
      });
      await second;
      expect(taken).toEqual(["first"]);
    });

    test.each([
      ["save()", async (doc: HeldDocument) => await doc.set({ rank: 1 }).save()],
      ["update(id)", async (doc: HeldDocument) => await store.update(doc.id, { rank: 1 })],
      [
        "an update by query that looks for its shortest way first",
        async (doc: HeldDocument) =>
          await store.updateOneByQuery({ org: idOf(1), members: idOf(3), title: "row 1" }, { rank: 1 }),
      ],
      [
        "an update of many",
        async (doc: HeldDocument) =>
          await store.updateManyByQuery({ org: idOf(1), members: idOf(3), title: "row 1" }, { rank: 1 }),
      ],
    ] as const)("keeps %s with the read a caller went by", async (_name, write) => {
      await LoopClock.start();
      const taken: string[] = [];
      const take = async (name: string, meanwhile?: () => Promise<void>) => {
        const doc = (await store.pickById(idOf(1))) as HeldDocument;
        await meanwhile?.();
        if (doc.rank) return;
        await write(doc);
        taken.push(name);
      };
      let second: Promise<void> | undefined;
      await take("first", async () => {
        LoopClock.hold(25);
        second = take("second");
        for (let step = 0; step < 100; step++) await null;
      });
      await second;
      expect(taken).toEqual(["first"]);
    });

    test("does not tell a read's wait for the loop as time the statement took or waited", async () => {
      const waits: number[] = [];
      StatementProbe.install({ sent: (_statement, _site, _params, _ms, waitMs) => void waits.push(waitMs) });
      await LoopClock.start();
      for (let idx = 0; idx < 20; idx++) {
        LoopClock.hold(25);
        await store.pickById(idOf(idx));
      }
      expect(waits).toEqual(Array.from({ length: 20 }, () => 0));
    });

    test("answers what waits for its turn as the database closes, and what that caller asks next", async () => {
      await LoopClock.start();
      await store.pickById(idOf(0));
      LoopClock.hold(60);
      const chain = (async () => {
        const doc = (await store.pickById(idOf(1))) as HeldDocument;
        await store.update(doc.id, { rank: 5 });
        return ((await store.pickById(doc.id)) as HeldDocument).rank;
      })();
      await driver.close();
      expect(await chain).toBe(5);
    });

    test("closes the database once the open transaction is done, though that waits for something else", async () => {
      const begun = Promise.withResolvers<void>();
      const saved = driver.database.transaction(async () => {
        await store.update(idOf(0), { rank: 1 });
        begun.resolve();
        await Bun.sleep(30);
        await store.update(idOf(1), { rank: 2 });
        return ((await store.pickById(idOf(1))) as HeldDocument).rank;
      });
      await begun.promise;
      await driver.close();
      expect(await saved).toBe(2);
    });
  },
);
