import { Database } from "bun:sqlite";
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
  const read = async (query: DocumentQuery = waiting, limit: number | null = 5) => {
    const { answer, sent } = await looked.watch(() => looked.store.findIds(query, { limit }));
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

    test("reads a whole list by it too", async () => {
      const inOrder = { name: "some", where: waiting };
      await open(new DocumentSchema().index({ removedAt: 1, room: 1 }).index({ createdAt: -1 }, inOrder));
      const { answer, last } = await read(q.all(waiting, { room: "r3" } as DocumentQuery), null);
      expect(answer).toHaveLength(9);
      expect(last.sql).toContain('INDEXED BY "some"');
    });
  });

  describe("beside a way that is no declared index of one field", () => {
    const either = q.any({ room: "none" } as DocumentQuery, { score: -7 } as DocumentQuery);

    test("leaves an OR to SQLite, which may read an index for each of its parts", async () => {
      await open(byPhase().index({ removedAt: 1, room: 1 }).index({ removedAt: 1, score: 1 }));
      expect((await read(q.all({ phase: "done" } as DocumentQuery, either))).names).toEqual([null]);
    });

    const byHand = [
      `CREATE INDEX "by_hand" ON "lookRow" ("removedAt", json_extract("_doc", '$.room'))`,
      `create index by_hand on lookRow(json_extract(_doc, '$.room'))`,
      `CREATE INDEX "by_hand" ON "lookRow" ("removedAt", json_extract("_doc", '$.room') DESC, "createdAt")`,
    ];
    test.each(byHand)("leaves the choice to SQLite beside one the schema does not name: %s", async (sql) => {
      await open(byPhase());
      const connection = looked.driver.database.getConnection();
      await connection.execute(sql);
      expect((await read({ phase: "done", room: "none" } as DocumentQuery)).names).toEqual([null]);
      await connection.execute(`DROP INDEX "by_hand"`);
      expect((await read()).names).toContain("lookRow_removedAt_phase");
    });

    test("does not take an index that ends before its list for one that nobody declared", async () => {
      await open(byPhase().index({ room: 1, tags: 1 }).index({ removedAt: 1, score: 1, tags: 1, createdAt: -1 }));
      expect((await read()).names).toContain("lookRow_removedAt_phase");
    });
  });

  test("names none in a database of memory alone, and reads the same", async () => {
    await open(byPhase(), { memory: true });
    const { answer, names } = await read();
    expect(answer).toEqual(oldest(rowCount / 100));
    expect(new Set(names)).toEqual(new Set([null]));
  });

  test("leaves the choice to SQLite where an adaptor's plans do not tell how the indexes are written", async () => {
    await open(byPhase());
    const plans = looked.sqlite.readPlans();
    if (!plans) throw new Error("a file has plans");
    const told = spyOn(looked.sqlite, "readPlans").mockImplementation(() => ({
      schemaVersion: () => plans.schemaVersion(),
      plannedVersion: () => plans.plannedVersion(),
      explain: async (sql) => await plans.explain(sql),
      indexesOf: (table) => plans.indexesOf(table),
    }));
    const { answer, names } = await read();
    told.mockRestore();
    expect(answer).toEqual(oldest(rowCount / 100));
    expect(names).toEqual([null]);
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

  const asks: [name: string, ask: () => Promise<unknown>, answer: unknown][] = [
    ["a page", async () => (await looked.store.findIds(waiting, { limit: 5 })).length, 5],
    ["a whole list", async () => (await looked.store.findIds(waiting, { limit: null })).length, 60],
    ["an update", async () => (await looked.store.updateOneByQuery(waiting, { gone: "g" })).matchedCount, 1],
    [
      "an upsert",
      async () => (await looked.store.updateOneByQuery(waiting, { gone: "g" }, { upsert: true })).matchedCount,
      1,
    ],
    ["a removal", async () => (await looked.store.removeOneByQuery(waiting)).matchedCount, 1],
  ];
  test.each(asks)("goes on where another process drops the index after a look: %s", async (_name, ask, answer) => {
    await open(byPhase());
    const other = new Database(looked.file);
    const drop = () => other.run(`DROP INDEX IF EXISTS "lookRow_removedAt_phase"`);
    const watched = await looked.watch(ask, async (sent) => void (LookedStore.isHeld(sent) && drop()));
    other.close();
    expect(watched.answer).toEqual(answer);
  });

  test("waits where another process holds the file of a rollback journal", async () => {
    looked = await LookedStore.start(byPhase(), { journalMode: "DELETE" });
    await looked.insert([{ id: "a".repeat(24), createdAt: 1, doc: { room: "r", phase: "open", score: 1, tags: [] } }]);
    expect((await read()).answer).toEqual(["a".repeat(24)]);
    const other = new Database(looked.file);
    other.run("BEGIN EXCLUSIVE");
    const reading = looked.store.findIds(waiting, { limit: 5 });
    await Bun.sleep(20);
    other.run("COMMIT");
    other.close();
    expect(await reading).toEqual(["a".repeat(24)]);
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
