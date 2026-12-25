import { afterEach, describe, expect, test } from "bun:test";
import { MigrationTables, RawDocumentTable, StatementProbe } from "akanjs/service";
import { RawRowWrites } from "../../service/predefinedAdaptor/sql/RawRowWrites";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import { migration } from "./migrationDefinition";
import { type MigrationEntry, MigrationRunner } from "./migrationRunner";

const tableName = "cardConf";
const T0 = 1_600_000_000_000;
const oddTexts = [`"quoted", {braced}`, "back\\slash \\u0041", "NULL", "", "줄\n바꿈 'one'", "?::jsonb $1"];

type Doc = Record<string, unknown>;

const idOf = (num: number) => `r${String(num).padStart(5, "0")}`;

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a migration's batches (${kind})`, () => {
    const opened: SqlDriver[] = [];
    afterEach(async () => {
      for (const driver of opened.splice(0)) await driver.close();
    });
    const open = async (docs: Doc[], { uniqueRank = false }: { uniqueRank?: boolean } = {}) => {
      const driver = await ConformanceEnv.openSqlDriver(kind);
      opened.push(driver);
      const { dialect } = driver;
      const connection = () => driver.database.getConnection();
      const ts = dialect.timestampType();
      await connection().execute(
        `CREATE TABLE "${tableName}" ("id" TEXT PRIMARY KEY NOT NULL, "createdAt" ${ts} NOT NULL, "updatedAt" ${ts} NOT NULL, "removedAt" ${ts}, "_doc" ${dialect.docColumnType()} NOT NULL)`,
      );
      const rank = { expr: dialect.extract("rank"), path: "rank", isArray: false };
      if (uniqueRank)
        await connection().execute(
          dialect.createIndex({ name: "cardConf_rank_unique", table: tableName, unique: true, columns: [rank] }),
        );
      const table = new RawDocumentTable(tableName, connection, dialect);
      await driver.database.transaction(async () => {
        for (const [idx, _doc] of docs.entries())
          await table.insert({ id: idOf(idx), createdAt: T0, updatedAt: T0 + idx, removedAt: null, _doc });
      });
      const runnerOf = (definition: unknown) => {
        const entry: MigrationEntry = { id: "m1", checksum: "c1", load: async () => ({ default: definition }) };
        return new MigrationRunner([entry], { database: driver.database });
      };
      return { driver, connection, table, runnerOf };
    };
    const sentBy = async (run: () => Promise<unknown>) => {
      const sent: { sql: string; rows: number }[] = [];
      StatementProbe.install({
        sent: ({ sql }, _site, _params, _durationMs, _waitMs, rows) => void sent.push({ sql, rows }),
      });
      try {
        await run();
      } finally {
        StatementProbe.install(null);
      }
      return sent;
    };
    const statementsOf = async <T>(run: () => Promise<T>) => {
      const call = StatementProbe.call("", "");
      const value = await StatementProbe.within(call, run);
      return { value, sent: call.sent };
    };

    test.skipIf(kind === "sqlite")(
      "a batch of rows, its lines of the log and a page of a rollback take a few statements each",
      async () => {
        const docs = Array.from({ length: 1_200 }, (_, idx) => ({ rank: idx }));
        for (const [transaction, isAsync] of [
          [true, false],
          [false, false],
          [true, true],
        ]) {
          const { table, runnerOf } = await open(docs);
          const tierOf = ({ _doc }: { _doc: Doc }) => ({ tier: Number(_doc.rank) % 3 });
          const runner = runnerOf(
            migration("Give each a tier")
              .config({ transaction })
              .apply(async ({ table }) => {
                await table(tableName).rewrite(isAsync ? async (row) => tierOf(row) : tierOf);
              }),
          );

          const applied = await statementsOf(async () => await runner.apply("m1"));
          expect(applied.value.changes).toBe(docs.length);
          expect(applied.sent).toBeLessThan(60);
          const rolledBack = await statementsOf(async () => await runner.rollback("m1"));
          expect(rolledBack.value.runs[0]).toMatchObject({ reverted: docs.length, skipped: [] });
          expect(rolledBack.sent).toBeLessThan(60);
          expect((await table.find()).map(({ _doc }) => _doc)).toEqual(docs);
        }
      },
      60_000,
    );

    test("rows that hand a unique value on to the next one are written one by one, in the order they were read", async () => {
      const docs = Array.from({ length: 300 }, (_, idx) => ({ rank: idx + 1 }));
      for (const transaction of [true, false]) {
        const { table, runnerOf } = await open(docs, { uniqueRank: true });
        const runner = runnerOf(
          migration("Count from zero")
            .config({ transaction })
            .apply(async ({ table }) => {
              await table(tableName).rewrite(({ _doc }) => ({ rank: Number(_doc.rank) - 1 }));
            }),
        );

        const applied = await statementsOf(async () => await runner.apply("m1"));
        expect(applied.value.changes).toBe(docs.length);
        expect(applied.sent).toBeGreaterThan(docs.length);
        expect((await table.find()).map(({ _doc }) => _doc.rank)).toEqual(docs.map((_, idx) => idx));
        const rolledBack = await statementsOf(async () => await runner.rollback("m1"));
        expect(rolledBack.value.runs[0]).toMatchObject({ reverted: docs.length, skipped: [] });
        expect(rolledBack.sent).toBeGreaterThan(docs.length);
        expect((await table.find()).map(({ _doc }) => _doc)).toEqual(docs);
      }
    }, 60_000);

    test("a function that asks the database finds the rows before its own already written", async () => {
      const { table, runnerOf } = await open(Array.from({ length: 12 }, (_, idx) => ({ name: `n${idx % 3}` })));
      const runner = runnerOf(
        migration("Give each a slug of its own").apply(async ({ table, sql }) => {
          await table(tableName).rewrite(async ({ _doc }) => {
            const taken = await table(tableName).count({ base: _doc.name });
            const { count } = (await sql
              .prepare(`SELECT COUNT(*) AS "count" FROM "${tableName}" WHERE CAST("_doc" AS TEXT) LIKE '%slug%'`)
              .get<{ count: number | string }>()) ?? { count: -1 };
            return { base: _doc.name, slug: `${_doc.name}-${taken}`, nth: Number(count) };
          });
        }),
      );

      await runner.apply("m1");
      const docs = (await table.find()).map(({ _doc }) => _doc);
      expect(new Set(docs.map(({ slug }) => slug)).size).toBe(12);
      expect(docs.map(({ nth }) => nth)).toEqual(docs.map((_, idx) => idx));
      expect((await runner.rollback("m1")).runs[0]).toMatchObject({ reverted: 12, skipped: [] });
    });

    test("a page undone at once skips the edited rows alone, and follows a row through all its changes", async () => {
      const docs = Array.from({ length: 700 }, (_, idx) => ({ rank: idx, text: oddTexts[idx % oddTexts.length] }));
      for (const transaction of [true, false]) {
        const { table, runnerOf } = await open(docs);
        const before = await table.find();
        const runner = runnerOf(
          migration("Three steps, copies and a removal")
            .config({ transaction })
            .apply(async ({ table }) => {
              const cards = table(tableName);
              await cards.rewrite(({ _doc }) => ({ "place.city": _doc.text }));
              await cards.rewrite(({ _doc }) => ({ text: undefined, words: [_doc.text] }));
              const copied = await cards.copy(idOf(7), { copied: true });
              await cards.set(copied, { copied: "twice" });
              await cards.remove(idOf(8));
              await cards.rewrite(({ _doc }) => (Number(_doc.rank) % 2 ? { "place.city": "odd" } : null));
            }),
        );
        await runner.apply("m1");
        const edited = await table.get(idOf(11));
        await table.write(idOf(11), { _doc: { ...edited?._doc, words: ["edited since"] }, removedAt: null });
        await table.delete(idOf(12));

        const { reverted, skipped } = (await runner.rollback("m1")).runs[0] ?? { reverted: 0, skipped: [] };
        expect(skipped.map(({ id, reason }) => [id, reason]).sort()).toEqual([
          [idOf(11), "row changed since the migration"],
          [idOf(12), "row no longer exists"],
          [idOf(12), "row no longer exists"],
        ]);
        //* Of the edited row, the two changes to its city are undone, as nobody touched that. The copy is odd as well.
        expect(reverted).toBe(700 * 2 + 351 + 3 - 3);
        const kept = (rows: typeof before) => rows.filter(({ id }) => id !== idOf(11) && id !== idOf(12));
        expect(kept(await table.find())).toEqual(kept(before));
        expect((await table.get(idOf(11)))?._doc).toEqual({ rank: 11, words: ["edited since"] });
      }
    }, 60_000);

    test("a script that catches what its own function threw keeps the rows before it, and their undo", async () => {
      const { table, connection, runnerOf } = await open(Array.from({ length: 10 }, (_, idx) => ({ rank: idx })));
      const runner = runnerOf(
        migration("Goes on after a bad row").apply(async ({ table }) => {
          const refused = await table(tableName)
            .rewrite(({ _doc }) => {
              if (_doc.rank === 6) throw new Error("a bad row");
              return { tier: 1 };
            })
            .catch((error: Error) => error.message);
          await table(tableName).set(idOf(9), { refused });
        }),
      );

      expect((await runner.apply("m1")).changes).toBe(7);
      expect(await table.count({ tier: 1 })).toBe(6);
      const { seqs } = (await connection()
        .prepare(`SELECT COUNT(DISTINCT "seq") AS "seqs" FROM "${MigrationTables.change}"`)
        .get<{ seqs: number | string }>()) ?? { seqs: 0 };
      expect(Number(seqs)).toBe(7);
      expect((await runner.rollback("m1")).runs[0]).toMatchObject({ reverted: 7, skipped: [] });
      expect(await table.count({ tier: { $exists: false } })).toBe(10);
    });

    test("large rows are sent, and read again to be undone, a few at a time", async () => {
      const text = "x".repeat(RawRowWrites.maxChars / 4);
      const docs = Array.from({ length: 10 }, (_, idx) => ({ rank: idx, text }));
      for (const transaction of [true, false]) {
        const { table, runnerOf } = await open(docs);
        const runner = runnerOf(
          migration("A small field on large rows")
            .config({ transaction, batchSize: 5 })
            .apply(async ({ table }) => {
              await table(tableName).rewrite(({ _doc }) => ({ rank: undefined, "place.nth": _doc.rank }));
              await table(tableName).rewrite(({ _doc }) => (_doc.text ? { read: true } : null));
            }),
        );
        const applied = await sentBy(async () => await runner.apply("m1"));
        if (kind === "postgres")
          expect(applied.filter(({ sql }) => sql.startsWith(`UPDATE "${tableName}"`)).map(({ rows }) => rows)).toEqual([
            4, 1, 4, 1, 4, 1, 4, 1,
          ]);
        const undone = await sentBy(async () => {
          expect((await runner.rollback("m1")).runs[0]).toMatchObject({ reverted: 20, skipped: [] });
        });
        const read = undone.filter(({ sql }) => sql.includes(`"_doc" FROM "${tableName}"`)).map(({ rows }) => rows);
        expect(Math.max(...read)).toBeLessThanOrEqual(4);
        expect(read.reduce((sum, rows) => sum + rows, 0)).toBeGreaterThanOrEqual(20);
        expect((await table.find()).map(({ _doc }) => _doc)).toEqual(docs);
      }
    }, 60_000);

    test("a function that takes its time does not leave the transaction quiet for a whole batch", async () => {
      const { table, runnerOf } = await open(Array.from({ length: 6 }, (_, idx) => ({ rank: idx })));
      const runner = runnerOf(
        migration("Asks somebody else about each").apply(async ({ table }) => {
          await table(tableName).rewrite(async ({ _doc }) => {
            if (_doc.rank === 2) await Bun.sleep(600);
            return { tier: 1 };
          });
        }),
      );
      const sent = await sentBy(async () => await runner.apply("m1"));
      expect(sent.find(({ sql }) => sql.startsWith(`UPDATE "${tableName}"`))?.rows).toBeLessThanOrEqual(3);
      expect(await table.count({ tier: 1 })).toBe(6);
    });

    test("a script that goes on after a refused value has a line for every row it changed", async () => {
      const large = "x".repeat(RawRowWrites.maxChars / 3);
      for (const { uniqueRank = false, text = "" } of [{}, { uniqueRank: true }, { text: large }]) {
        const docs = Array.from({ length: 8 }, (_, idx) => ({ rank: idx, count: idx === 5 ? 0 : 2, text }));
        const { table, runnerOf } = await open(docs, { uniqueRank });
        let refused = "";
        const runner = runnerOf(
          migration("A price for each").apply(async ({ table }) => {
            await table(tableName)
              .rewrite(({ _doc }) => ({ rank: Number(_doc.count) ? 100 + Number(_doc.rank) : 0 / 0, unit: 1 }))
              .catch((error: Error) => {
                refused = error.message;
              });
            await table(tableName).set(idOf(7), { note: "goes on" });
          }),
        );

        expect((await runner.apply("m1")).changes).toBe(6);
        expect(refused).toBe("base.error.invalidField");
        expect((await table.find({ unit: 1 })).map(({ id }) => id)).toEqual([0, 1, 2, 3, 4].map(idOf));
        expect((await runner.rollback("m1")).runs[0]).toMatchObject({ reverted: 6, skipped: [] });
        expect((await table.find()).map(({ _doc }) => _doc)).toEqual(docs);
      }
    }, 60_000);

    test.skipIf(kind === "postgres")("so has one that goes on after a value another row holds", async () => {
      const docs = Array.from({ length: 6 }, (_, idx) => ({ rank: idx }));
      const { table, runnerOf } = await open(docs, { uniqueRank: true });
      const runner = runnerOf(
        migration("Ranks from a hundred").apply(async ({ table }) => {
          await table(tableName)
            .rewrite(({ _doc }) => ({ rank: Number(_doc.rank) === 4 ? 101 : 100 + Number(_doc.rank) }))
            .catch(() => undefined);
        }),
      );

      expect((await runner.apply("m1")).changes).toBe(4);
      expect((await runner.rollback("m1")).runs[0]).toMatchObject({ reverted: 4, skipped: [] });
      expect((await table.find()).map(({ _doc }) => _doc)).toEqual(docs);
    });

    test("a function that asks the database for some rows alone meets the rows before as they are to be", async () => {
      const docs = Array.from({ length: 6 }, (_, idx) => ({ rank: idx, text: "as before" }));
      const { driver, table, runnerOf } = await open(docs);
      const seen: unknown[] = [];
      const runner = runnerOf(
        migration("Folds three of them into others").apply(async ({ table, sql }) => {
          const cards = table(tableName);
          const byTable = async () => {
            await Promise.all([cards.set(idOf(0), { merged: "by table" }), cards.set(idOf(1), { merged: "by table" })]);
            return { state: "folded" };
          };
          const bySql = async () => {
            seen.push(
              await sql.prepare(`SELECT "id" FROM "${tableName}" WHERE CAST("_doc" AS TEXT) LIKE '%kept%'`).all(),
            );
            return { state: "folded" };
          };
          // As a service writes: through the adaptor, with nothing of the migration in between.
          const byService = async () => {
            const stored = new RawDocumentTable(tableName, () => driver.database.getConnection(), driver.dialect);
            const row = await stored.get(idOf(3));
            await stored.write(idOf(3), { _doc: { ...row?._doc, merged: "by service" }, removedAt: null });
            return { state: "folded" };
          };
          const own = new Map([
            [idOf(2), byTable],
            [idOf(4), bySql],
            [idOf(5), byService],
          ]);
          await cards.rewrite(({ id }) => own.get(id)?.() ?? { state: "kept" });
        }),
      );

      expect((await runner.apply("m1")).changes).toBe(8);
      expect(seen).toEqual([[{ id: idOf(0) }, { id: idOf(1) }, { id: idOf(3) }]]);
      expect((await table.find()).map(({ _doc }) => [_doc.state, _doc.merged])).toEqual([
        ["kept", "by table"],
        ["kept", "by table"],
        ["folded", undefined],
        ["kept", "by service"],
        ["folded", undefined],
        ["folded", undefined],
      ]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("migration batches")) describeDriver(kind);
