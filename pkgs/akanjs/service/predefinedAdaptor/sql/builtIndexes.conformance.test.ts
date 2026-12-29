import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { BuiltIndexes } from "./BuiltIndexes";
import { queryPlanOf } from "./sentStatements.fixture";
import { LookedStore } from "./valueLook.fixture";

const q = createDocumentQueryHelper();
const rowCount = 6000;
const waiting = { phase: "open" } as DocumentQuery;

describe("a page held to a declared index by its name (sqlite)", () => {
  let looked: LookedStore;
  afterEach(async () => await looked.close());

  /** One row in 100 waits, or as many as `share` says, and all of those are the oldest. */
  const open = async (schema: DocumentSchema, options: { memory?: boolean; share?: number } = {}) => {
    const { share = 0.01, ...started } = options;
    looked = await LookedStore.open(
      schema,
      Array.from({ length: rowCount }, (_, idx) => ({
        id: idx.toString(16).padStart(24, "0"),
        createdAt: idx,
        doc: { room: `r${idx % 7}`, phase: idx < rowCount * share ? "open" : "done", score: idx % 97, tags: [] },
      })),
      started,
    );
    return looked;
  };
  const byPhase = () => new DocumentSchema().index({ removedAt: 1, createdAt: -1 }).index({ removedAt: 1, phase: 1 });
  const read = async (query: DocumentQuery = waiting) => {
    const { answer, sent } = await looked.watch(() => looked.store.findIds(query, { limit: 5 }));
    const names = sent.map(({ sql }) => / INDEXED BY "(\w+)"/.exec(sql)?.[1] ?? null);
    return { answer, names, last: sent[sent.length - 1] };
  };
  const oldest = (count: number) =>
    Array.from({ length: 5 }, (_, idx) => (count - 1 - idx).toString(16).padStart(24, "0"));

  test("reads a value that few rows have by its index", async () => {
    await open(byPhase());
    const { answer, names, last } = await read();
    expect(answer).toEqual(oldest(rowCount / 100));
    expect(new Set(names)).toEqual(new Set(["lookRow_removedAt_phase"]));
    expect(await queryPlanOf(looked.driver, last)).toContain("INDEX lookRow_removedAt_phase ");
  });

  describe("whose condition alone narrows the filter", () => {
    const some = () =>
      new DocumentSchema()
        .index({ removedAt: 1, createdAt: -1 })
        .index({ removedAt: 1, score: 1 }, { name: "some", where: waiting });

    test("reads it where it holds few rows", async () => {
      await open(some());
      const { answer, last } = await read();
      expect(answer).toEqual(oldest(rowCount / 100));
      expect(last.sql).toContain('INDEXED BY "some"');
    });

    test("asks it once where it holds more, and leaves the choice to SQLite", async () => {
      await open(some(), { share: 0.2 });
      const { answer, names } = await read();
      expect(answer).toEqual(oldest(rowCount / 5));
      expect(names).toEqual(["some", null]);
    });
  });

  test("names none in a database of memory alone, and reads the same", async () => {
    await open(byPhase(), { memory: true });
    const { answer, names } = await read();
    expect(answer).toEqual(oldest(rowCount / 100));
    expect(new Set(names)).toEqual(new Set([null]));
  });

  test("names none that another process dropped, before the schema tells of it and after", async () => {
    await open(byPhase());
    await read();
    const connection = looked.driver.database.getConnection();
    await connection.execute(`DROP INDEX "lookRow_removedAt_phase"`);
    const { answer, names } = await read();
    expect(answer).toEqual(oldest(rowCount / 100));
    expect(names).not.toContain("lookRow_removedAt_phase");
    await connection.execute(`CREATE INDEX "lookRow_removedAt_phase" ON "lookRow" ("removedAt", "createdAt")`);
    expect((await read()).names).not.toContain("lookRow_removedAt_phase");
  });

  test("goes on without a name that SQLite refuses, and does not ask for it again", async () => {
    //? SQLite leaves out a condition that every row meets, and then finds none in the statement that allows the index.
    //? That of macOS 15 does not, and takes the name.
    const every = { createdAt: q.ne(null) } as DocumentQuery;
    await open(byPhase().index({ score: 1 }, { name: "every", where: every }));
    const query = q.all(every, { score: 5 } as DocumentQuery);
    const named = `SELECT 1 FROM "lookRow" INDEXED BY "every" WHERE "createdAt" IS NOT NULL LIMIT 1`;
    const connection = looked.driver.database.getConnection();
    const isTaken = await (async () => await connection.prepare(named).get())().then(
      () => true,
      () => false,
    );
    const refused = spyOn(BuiltIndexes.prototype, "refuse");
    const answers = [(await read(query)).answer, (await read(query)).answer];
    const names = refused.mock.calls.map(([given]) => given);
    refused.mockRestore();
    expect(answers[0]).toHaveLength(5);
    expect(answers[1]).toEqual(answers[0]);
    expect(names).toEqual(isTaken ? [] : [["every"]]);
  });
});
