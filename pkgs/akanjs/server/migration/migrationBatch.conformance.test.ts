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
    const statementsOf = async <T>(run: () => Promise<T>) => {
      const call = StatementProbe.call("", "");
      const value = await StatementProbe.within(call, run);
      return { value, sent: call.sent };
    };

    test.skipIf(kind === "sqlite")(
      "a batch of rows, its lines of the log and a page of a rollback take a few statements each",
      async () => {
        const docs = Array.from({ length: 1_200 }, (_, idx) => ({ rank: idx }));
        for (const transaction of [true, false]) {
          const { table, runnerOf } = await open(docs);
          const runner = runnerOf(
            migration("Give each a tier")
              .config({ transaction })
              .apply(async ({ table }) => {
                await table(tableName).rewrite(({ _doc }) => ({ tier: Number(_doc.rank) % 3 }));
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

    test("rows of some megabytes are sent a few at a time", async () => {
      const { driver, table, connection } = await open(Array.from({ length: 5 }, (_, idx) => ({ rank: idx })));
      const text = "x".repeat(RawRowWrites.maxChars / 2 - 100);
      const writes = Array.from({ length: 5 }, (_, idx) => ({ id: idOf(idx), _doc: { idx, text }, removedAt: idx }));
      const { sent } = await statementsOf(
        async () => await new RawRowWrites(table, connection, driver.dialect).write(writes, new Set(["idx", "text"])),
      );

      if (kind === "postgres") expect(sent).toBe(4);
      const stored = await table.find();
      expect(stored.map(({ removedAt, _doc }) => [removedAt, _doc.idx, String(_doc.text).length])).toEqual(
        writes.map(({ removedAt }) => [removedAt, removedAt, text.length]),
      );
    }, 60_000);
  });
};

for (const kind of ConformanceEnv.sqlDrivers("migration batches")) describeDriver(kind);
