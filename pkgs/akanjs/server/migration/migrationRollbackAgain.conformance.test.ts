import { afterEach, describe, expect, test } from "bun:test";
import { type DatabaseAdaptor, MigrationTables, RawDocumentTable } from "akanjs/service";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import { MigrationChanges } from "./migrationChanges";
import { migration } from "./migrationDefinition";
import { MigrationLedger } from "./migrationLedger";
import { MigrationLock } from "./migrationLock";
import { type MigrationEntry, type MigrationRollbackRun, MigrationRunner } from "./migrationRunner";

const tableName = "cardConf";
const T0 = 1_600_000_000_000;
const rowNum = 300;
const changeNum = rowNum * 2;
// The first page undoes the second write of every row and the first write of the rows from this one on.
const firstDone = changeNum - MigrationChanges.pageSize;

type Doc = Record<string, unknown>;

const idOf = (num: number) => `r${String(num).padStart(4, "0")}`;

/** `database` as a process has it that is killed after `commits` transactions: nothing it asks for later is done. */
const killedAfter = (database: DatabaseAdaptor, commits: number): DatabaseAdaptor => {
  let left = commits;
  let isDead = false;
  return new Proxy(database, {
    get: (target, key) => {
      if (isDead) throw new Error("killed");
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      if (key !== "transaction") return value.bind(target);
      return async (fn: () => Promise<unknown>) => {
        if (left-- > 0) return await target.transaction(fn);
        isDead = true;
        throw new Error("killed");
      };
    },
  });
};

const twice = migration("Two writes of each row")
  .config({ transaction: false })
  .apply(async ({ table }) => {
    await table(tableName).rewrite(() => ({ step: 1, note: "first" }));
    await table(tableName).rewrite(() => ({ step: 2 }));
  });

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a rollback run again (${kind})`, () => {
    const opened: SqlDriver[] = [];
    afterEach(async () => {
      for (const driver of opened.splice(0)) await driver.close();
    });
    const open = async (definition: unknown, rows = rowNum) => {
      const driver = await ConformanceEnv.openSqlDriver(kind);
      opened.push(driver);
      const connection = () => driver.database.getConnection();
      const ts = driver.dialect.timestampType();
      await connection().execute(
        `CREATE TABLE "${tableName}" ("id" TEXT PRIMARY KEY NOT NULL, "createdAt" ${ts} NOT NULL, "updatedAt" ${ts} NOT NULL, "removedAt" ${ts}, "_doc" ${driver.dialect.docColumnType()} NOT NULL)`,
      );
      const table = new RawDocumentTable(tableName, connection, driver.dialect);
      await driver.database.transaction(async () => {
        for (let num = 0; num < rows; num++)
          await table.insert({ id: idOf(num), createdAt: T0, updatedAt: T0, removedAt: null, _doc: { step: 0 } });
      });
      const entry: MigrationEntry = { id: "m1", checksum: "c1", load: async () => ({ default: definition }) };
      const runnerOf = (database: DatabaseAdaptor) => new MigrationRunner([entry], { database });
      const runner = runnerOf(driver.database);
      await runner.apply("m1");
      const rollbackKilledAfter = async (commits: number) => {
        const isKilled = await runnerOf(killedAfter(driver.database, commits))
          .rollback("m1")
          .then(
            () => false,
            () => true,
          );
        expect(isKilled).toBe(true);
        await connection().execute(`DELETE FROM "_akan_meta" WHERE "key" = '${MigrationLock.key}'`);
      };
      const rollback = async () => (await runner.rollback("m1")).runs[0];
      const write = async (num: number, _doc: Doc) => await table.write(idOf(num), { _doc, removedAt: null });
      const docOf = async (num: number) => (await table.get(idOf(num)))?._doc;
      const ledger = new MigrationLedger(connection);
      return { connection, table, ledger, runner, rollbackKilledAfter, rollback, write, docOf };
    };
    const namesOf = (run: MigrationRollbackRun | undefined) => run?.skipped.map(({ id, reason }) => [id, reason]);
    const changed = (num: number) => [idOf(num), "row changed since the migration"];

    test("after a kill, rows written twice and put back by the killed run are no rows an app changed", async () => {
      const { table, rollbackKilledAfter, rollback } = await open(twice);
      await rollbackKilledAfter(1);
      expect(await table.count({ step: 0 })).toBe(rowNum - firstDone);
      expect(await table.count({ step: 1 })).toBe(firstDone);

      expect(await rollback()).toMatchObject({ reverted: changeNum, skipped: [] });
      expect((await table.find()).every(({ _doc }) => Bun.deepEquals(_doc, { step: 0 }))).toBe(true);
    });

    test("the run after a kill names each row an app changed, whenever it did and whatever it wrote", async () => {
      const { rollbackKilledAfter, rollback, write, docOf } = await open(twice);
      const [edited, halfway] = [firstDone + 1, firstDone + 2];
      const [pending, oneField, asBefore, half] = [1, 2, 3, 4];
      await write(edited, { step: 7, note: "first" });
      await write(halfway, { step: 1, note: "by a person" });
      await rollbackKilledAfter(1);
      const putBack = firstDone + 3;
      expect(await docOf(putBack)).toEqual({ step: 0 });
      expect(await docOf(half)).toEqual({ step: 1, note: "first" });
      await write(putBack, { step: 5 });
      await write(pending, { step: 9, note: "first" });
      await write(oneField, { step: 0, note: "first" });
      await write(asBefore, { step: 0 });

      const run = await rollback();
      expect(namesOf(run)).toEqual([
        changed(halfway),
        changed(edited),
        changed(halfway),
        changed(edited),
        changed(asBefore),
        changed(oneField),
        changed(pending),
      ]);
      expect(run?.reverted).toBe(changeNum - 7);
      expect(await Promise.all([edited, halfway, putBack, pending, oneField, asBefore, half].map(docOf))).toEqual([
        { step: 7, note: "first" },
        { step: 1, note: "by a person" },
        { step: 5 },
        { step: 9, note: "first" },
        { step: 0, note: "first" },
        { step: 0 },
        { step: 0 },
      ]);
    });

    test("a rollback nobody cut names a row the app gave the value from between the two writes", async () => {
      const { rollback, write } = await open(twice, 3);
      await write(1, { step: 1, note: "by a person" });
      expect(await rollback()).toMatchObject({ reverted: 4, skipped: [{ id: idOf(1) }, { id: idOf(1) }] });
    });

    test("a row the killed run left is left again, also when the app has given it the migrated value since", async () => {
      const { rollbackKilledAfter, rollback, write, docOf } = await open(twice);
      const num = firstDone + 1;
      await write(num, { step: 1, note: "first" });
      await rollbackKilledAfter(1);
      expect(await docOf(num)).toEqual({ step: 0 });
      await write(num, { step: 2 });

      expect(namesOf(await rollback())).toEqual([changed(num)]);
      expect(await docOf(num)).toEqual({ step: 2 });
    });

    test("killed twice, and failed once, the last run still tells what all of them did", async () => {
      const { connection, ledger, runner, rollbackKilledAfter, rollback, write } = await open(twice);
      await write(firstDone + 1, { step: 7 });
      await rollbackKilledAfter(1);
      await rollbackKilledAfter(1);
      const [applied] = await ledger.runsOf("m1");
      const mark = async (op: string) =>
        await connection()
          .prepare(`UPDATE "${MigrationTables.change}" SET "op" = ? WHERE "runId" = ? AND "seq" = 50`)
          .run(op, applied?.id);
      await mark("delete");
      expect(await runner.rollback("m1").catch((error: Error) => error.message)).toContain("deletes are final");
      await mark("update");
      await rollbackKilledAfter(0);

      const run = await rollback();
      expect(namesOf(run)).toEqual([changed(firstDone + 1), changed(firstDone + 1)]);
      expect(run?.reverted).toBe(changeNum - 2);
    });

    test("a rollback of the script's own, killed between two changes of a row, knows what it reverted", async () => {
      const own = migration("Two writes, undone by the script")
        .config({ transaction: false })
        .apply(async ({ table }) => {
          await table(tableName).rewrite(() => ({ step: 1 }));
          await table(tableName).rewrite(() => ({ step: 2 }));
        })
        .rollback(async (_, changes) => {
          for await (const change of changes) await changes.revert(change);
        });
      const { rollbackKilledAfter, rollback, write, docOf } = await open(own, 3);
      await write(0, { step: 7 });
      await rollbackKilledAfter(5);
      expect(await docOf(2)).toEqual({ step: 0 });

      const run = await rollback();
      expect(namesOf(run)).toEqual([changed(0), changed(0)]);
      expect(run?.reverted).toBe(4);
      expect(await docOf(1)).toEqual({ step: 0 });
    });

    test("a script that reverts a change twice, having written the row in between, may do so", async () => {
      const again = migration("Undone twice")
        .apply(async ({ table }) => {
          await table(tableName).rewrite(() => ({ step: 1 }));
        })
        .rollback(async ({ table }, changes) => {
          for await (const change of changes) {
            await changes.revert(change);
            await table(tableName).set(change.id, { step: 1 });
            await changes.revert(change);
          }
        });
      const { rollback, docOf } = await open(again, 2);
      expect(await rollback()).toMatchObject({ reverted: 4, skipped: [] });
      expect(await docOf(0)).toEqual({ step: 0 });
    });

    test("a script that writes a row before it reverts it gets it put back by the second run as by the first", async () => {
      const once = () =>
        migration("Undoes what an app edited as well")
          .config({ transaction: false })
          .apply(async ({ table }) => {
            await table(tableName).rewrite(() => ({ step: 1 }));
          });
      const forced = once().rollback(async ({ table }, changes) => {
        for await (const change of changes) {
          await table(tableName).set(change.id, { step: 1 });
          await changes.revert(change);
        }
      });
      const twice = once().rollback(async ({ table }, changes) => {
        for await (const change of changes) {
          await changes.revert(change);
          await table(tableName).set(change.id, { step: 1 });
          await changes.revert(change);
        }
      });
      for (const [own, commits, reverted] of [
        [forced, 5, 4],
        [twice, 8, 8],
      ] as const) {
        const { table, rollbackKilledAfter, rollback, write } = await open(own, 4);
        await write(3, { step: 9 });
        await rollbackKilledAfter(commits);
        expect(await rollback()).toMatchObject({ reverted, skipped: [] });
        expect((await table.find()).map(({ _doc }) => _doc.step)).toEqual([0, 0, 0, 0]);
      }
    });

    test("what an earlier release put back and did not name is judged by its value, as that release did", async () => {
      const once = migration("One write of each row")
        .config({ transaction: false })
        .apply(async ({ table }) => {
          await table(tableName).rewrite(() => ({ step: 1 }));
        });
      const { connection, table, ledger, rollbackKilledAfter, rollback } = await open(once, changeNum);
      await rollbackKilledAfter(1);
      const cut = (await ledger.runsOf("m1")).at(-1);
      await connection().prepare(`UPDATE "${MigrationTables.run}" SET "checkpoint" = NULL WHERE "id" = ?`).run(cut?.id);
      await connection()
        .prepare(`UPDATE "${MigrationTables.change}" SET "seq" = ABS("seq") WHERE "runId" = ?`)
        .run(cut?.id);

      expect(await rollback()).toMatchObject({ reverted: changeNum, skipped: [] });
      expect(await table.count({ step: 0 })).toBe(changeNum);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("migration rollbacks run again")) describeDriver(kind);
