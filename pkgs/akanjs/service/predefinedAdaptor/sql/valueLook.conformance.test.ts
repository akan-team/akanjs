import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { queryPlanOf, type SentQuery } from "./sentStatements.fixture";
import { SqliteSteps } from "./sqliteSteps.fixture";
import type { SortOption } from "./types";
import { LookedStore, type StoredLook } from "./valueLook.fixture";

const q = createDocumentQueryHelper();
const at = { createdAt: 1, id: 1 } as const;
const schemaOf = () =>
  new DocumentSchema()
    .index({ removedAt: 1, room: 1, ...at }, { name: "by_room" })
    .index({ removedAt: 1, parent: 1, ...at }, { name: "by_parent" })
    .index({ removedAt: 1, ...at }, { name: "by_time" });

const rowCount = 6000;
/** A quarter of all rows is in one room, 45 are in each other one, and a parent is missing from nine of ten. */
const rowOf = (idx: number): StoredLook => ({
  id: ((idx * 7919) % 1_000_003).toString(16).padStart(24, "0"),
  createdAt: idx,
  removedAt: idx % 40 === 39 ? idx : null,
  doc: {
    room: idx % 4 ? `r${idx % 100}` : "big",
    phase: idx % 5 < 3 ? "open" : "done",
    score: (idx * 7919) % 1009,
    tags: [`t${idx % 7}`, `t${idx % 11}`],
    ...((idx * 13) % 100 < 10 && { parent: `p${idx % 900}` }),
    ...(idx % 1000 === 0 && { gone: "g" }),
  },
});
const rows = Array.from({ length: rowCount }, (_, idx) => rowOf(idx));
const inRoom = (room: string): DocumentQuery => q.all({ room }, q.empty("parent"));
const { isLook, isHeld } = LookedStore;

type ReadName =
  | "a page"
  | "a page from the oldest"
  | "a further page"
  | "a page in another order"
  | "every match"
  | "a count"
  | "a sum"
  | "an insight"
  | "a group"
  | "the latest of each";

describe("a filter with an empty field beside a value (sqlite)", () => {
  let looked: LookedStore | undefined;
  const open = async (...args: Partial<Parameters<typeof LookedStore.open>>) => {
    const [schema = schemaOf(), stored = rows, options] = args;
    looked = await LookedStore.open(schema, stored, options);
    return looked;
  };
  afterEach(async () => {
    await looked?.close();
    looked = undefined;
  });
  const readsOf = ({ store }: LookedStore, query: DocumentQuery): Record<ReadName, () => Promise<unknown>> => ({
    "a page": () => store.findIds(query, { limit: 20 }),
    "a page from the oldest": () => store.findIds(query, { limit: 20, sort: { createdAt: 1 } }),
    "a further page": () => store.find(query, { limit: 20, skip: 10 }),
    "a page in another order": () => store.findIds(query, { limit: 20, sort: { score: -1 } }),
    "every match": () => store.findIds(query),
    "a count": () => store.count(query),
    "a sum": () => store.sum("score", query),
    "an insight": () => store.insight(query),
    "a group": () => store.group(query, { by: ["phase"] }),
    "the latest of each": () => store.latestPer(query, { by: "phase" }),
  });

  test("is read by the index of a value that few rows have", async () => {
    const looked = await open();
    for (const [name, read] of Object.entries(readsOf(looked, inRoom("r7")))) {
      const { answer, sent } = await looked.watch(read);
      expect([name, sent.map(isHeld).lastIndexOf(true)]).toEqual([name, sent.length - 1]);
      expect(await queryPlanOf(looked.driver, sent.at(-1) as SentQuery)).toContain("INDEX by_room (removedAt=?");
      expect(answer).toEqual((await looked.plainly(read)).answer);
    }
  });

  test("changes the rows of such a value by its index", async () => {
    const looked = await open();
    const { sent } = await looked.watch(() => looked.store.updateManyByQuery(inRoom("r7"), { note: "seen" }));
    expect(sent.filter(isHeld).map(({ sql }) => sql.slice(0, 6))).toEqual(["UPDATE"]);
    const seen = rows.filter(({ removedAt, doc }) => removedAt === null && doc.room === "r7" && !doc.parent);
    expect(await looked.store.count({ note: "seen" })).toBe(seen.length);
  });

  test("reads a page of a larger value no further than to its row number 201", async () => {
    const looked = await open();
    const reads = readsOf(looked, inRoom("big"));
    const times = rows.flatMap(({ createdAt, removedAt, doc }) =>
      removedAt === null && doc.room === "big" ? [createdAt] : [],
    );
    for (const [name, side, edge] of [
      ["a page", ">", times.at(-201)],
      ["a page from the oldest", "<", times[200]],
    ] as const) {
      const { answer, sent } = await looked.watch(reads[name]);
      expect(sent.at(-1)).toMatchObject({
        sql: expect.stringContaining(`AND "createdAt" ${side} ? ORDER BY`),
        params: ["big", edge, 0],
      });
      expect(answer).toEqual((await looked.plainly(reads[name])).answer);
    }
  });

  test("goes out as it is where that page is not full, and without a look the next time", async () => {
    const looked = await open(
      undefined,
      rows.map((row, idx) => (idx < 3000 ? row : { ...row, doc: { ...row.doc, parent: "p" } })),
    );
    const read = readsOf(looked, inRoom("big"))["a page"];
    const plain = await looked.plainly(read);
    const { answer, sent } = await looked.watch(read);
    expect(sent.filter((one) => !isLook(one)).map(isHeld)).toEqual([true, false]);
    expect(sent.at(-1)).toEqual(plain.sent[0] as SentQuery);
    expect(answer).toEqual(plain.answer);
    expect((await looked.watch(read)).sent).toEqual(plain.sent);
  });

  //? The bound says where the page ends only where nothing else is asked of that column.
  const text = String(rows[60]?.createdAt);
  test.each<[name: string, asked: DocumentQuery, sort: SortOption]>([
    ["at the top", { createdAt: q.gte(10) }, undefined],
    ["as text in one of two conditions", q.any({ createdAt: q.lt(text) }, { score: 5 }), { createdAt: 1 }],
    ["as text in one of two conditions, newest first", q.any({ createdAt: q.gt("5900") }, { score: 5 }), undefined],
    ["as text in what is left out", q.not({ createdAt: q.gt(text) }), { createdAt: 1 }],
    ["as text in what is left out, newest first", q.not({ createdAt: q.lt("5900") }), undefined],
  ])("a page goes out as it is where its filter names the time %s", async (_, asked, sort) => {
    const looked = await open();
    const read = () => looked.store.findIds(q.all(inRoom("big"), asked), { limit: 20, sort });
    const plain = await looked.plainly(read);
    const { answer, sent } = await looked.watch(read);
    expect([sent.some(isLook), sent.at(-1)]).toEqual([true, plain.sent[0]]);
    expect(answer).toEqual(plain.answer);
  });

  test.each([
    ["beside the rest", q.raw(`json_extract(_doc, '$.room') IN ('r7', 'big')`)],
    ["at a depth", q.any({ score: 5 }, q.not(q.raw(`json_extract(_doc, '$.room') = 'big'`)))],
  ])("goes out as it is where a part of the filter is SQL %s", async (_, part) => {
    const looked = await open();
    const reads = {
      ...readsOf(looked, q.all(inRoom("r7"), part)),
      "an update": () => looked.store.updateManyByQuery(q.all(inRoom("r7"), part), { note: "seen" }),
    };
    for (const [name, read] of Object.entries(reads)) {
      const plain = await looked.plainly(read);
      const { answer, sent } = await looked.watch(read);
      expect([name, sent.map(({ sql }) => sql)]).toEqual([name, plain.sent.map(({ sql }) => sql)]);
      expect(answer).toEqual(plain.answer);
    }
  });

  test("counts the empty rows of a time the filter asks for alone", async () => {
    const looked = await open(
      new DocumentSchema()
        .index({ removedAt: 1, room: 1 }, { name: "by_room" })
        .index({ removedAt: 1, parent: 1, createdAt: 1 }, { name: "by_parent" }),
    );
    const since = async (createdAt: DocumentQuery) => {
      const read = () => looked.store.count(q.all(inRoom("r7"), { createdAt }));
      const { answer, sent } = await looked.watch(read);
      expect(answer).toEqual((await looked.plainly(read)).answer);
      return sent.some(isHeld);
    };
    expect(await since(q.gt(rowCount - 300))).toBe(false);
    expect(await since(q.between(2000, 2300))).toBe(false);
    expect(await since({ gte: 2000, lt: 2300 })).toBe(false);
    expect(await since(q.gt(rowCount - 3000))).toBe(true);
  });

  test("takes a value of up to 500 rows where all is read, and leaves a list in the order of an index to a race", async () => {
    const sized = (room: string, count: number) =>
      Array.from({ length: count }, (_, idx) => ({
        ...rowOf(rowCount + idx * 4),
        id: `${room}${String(idx).padStart(20, "0")}`,
        doc: { room, phase: "x", score: idx, tags: [] },
      }));
    const looked = await open(
      new DocumentSchema()
        .index({ removedAt: 1, room: 1 }, { name: "by_room" })
        .index({ removedAt: 1, parent: 1, ...at }, { name: "by_parent" }),
      [...rows, ...sized("a190", 190), ...sized("b480", 480), ...sized("c520", 520)],
    );
    const raced: ReadName[] = ["a page", "a page from the oldest", "a further page", "every match"];
    for (const [room, held] of [
      ["a190", (name) => !raced.includes(name)],
      ["b480", (name) => !raced.includes(name)],
      ["c520", () => false],
    ] as [string, (name: ReadName) => boolean][])
      for (const [name, read] of Object.entries(readsOf(looked, inRoom(room)))) {
        const { answer, sent } = await looked.watch(read);
        expect([room, name, sent.some(isHeld)]).toEqual([room, name, held(name as ReadName)]);
        expect(answer).toEqual((await looked.plainly(read)).answer);
      }
  });

  test("goes out as it is where nothing proves another way shorter", async () => {
    const looked = await open(
      schemaOf()
        .index({ removedAt: 1, tags: 1 }, { name: "by_tags" })
        .index({ removedAt: 1, gone: 1, ...at }, { name: "by_gone", where: { gone: null } } as never)
        .index({ removedAt: 1, phase: 1 }, { name: "by_phase", where: { phase: "open" } } as never),
    );
    const { store } = looked;
    const none = q.empty("parent");
    const page = { limit: 20 };
    const reads: Record<string, () => Promise<unknown>> = {
      "either of two values": () => store.count(q.all(q.any({ room: "r7" }, { score: 3 }), none)),
      "a value under several indexes": () => store.count(q.all(q.any({ room: "r7" }, { createdAt: q.lt(9) }), none)),
      "a value of a list": () => store.findIds(q.all({ tags: "t3" }, none), { limit: 20, sort: { score: 1 } }),
      "every value of a list": () => store.count(q.all({ tags: q.has("t3") }, none)),
      "a value of an index of some rows": () => store.count(q.all({ phase: "open" }, none)),
      "either of two values, in no order of an index": () =>
        store.findIds(q.all(q.any({ room: "r7" }, { score: 3 }), none), { limit: 20, sort: { score: 1 } }),
      "a bound the index of the field gives too": () =>
        store.findIds(q.all({ createdAt: q.gte(10) }, none), { limit: 20, sort: { createdAt: 1 } }),
      "nothing beside it": () => store.findIds(none, page),
      "a large page": () => store.findIds(inRoom("big"), { limit: 300 }),
      "a page far behind": () => store.findIds(inRoom("big"), { limit: 20, skip: 500 }),
      "a page in no order of an index": () => store.findIds(inRoom("big"), { limit: 20, sort: { score: 1 } }),
      "a large value": () => store.count(inRoom("big")),
      "every match of a large value": () => store.findIds(inRoom("big")),
      "a value asked for twice": () => store.count(q.all(inRoom("r7"), q.any({ room: "r7" }, { room: "big" }))),
      "another field as the only other one": () => store.count(q.all({ score: 3 }, none)),
    };
    for (const [name, read] of Object.entries(reads)) {
      const plain = await looked.plainly(read);
      const { answer, sent } = await looked.watch(read);
      expect([name, sent.some(isHeld), sent.at(-1)]).toEqual([name, false, plain.sent.at(-1)]);
      expect(answer).toEqual(plain.answer);
    }
  });

  test("goes out as it is where the field is empty in few rows, or the database is in memory", async () => {
    const filled = rows.map((row, idx) => (idx % 40 ? { ...row, doc: { ...row.doc, parent: `p${idx}` } } : row));
    const few = await open(undefined, filled);
    expect((await few.watch(() => few.store.count(inRoom("r7")))).sent.some(isHeld)).toBe(false);
    await few.close();
    const inMemory = await open(undefined, rows, { memory: true });
    for (const read of Object.values(readsOf(inMemory, inRoom("r7"))))
      expect((await inMemory.watch(read)).sent).toEqual((await inMemory.plainly(read)).sent);
  });

  const late = (first: number, room = "big") =>
    Array.from({ length: 300 }, (_, idx) => ({
      id: `f${(first + idx).toString(16).padStart(23, "0")}`,
      createdAt: first + idx,
      doc: { room, phase: "open", score: 1, tags: [] },
    }));
  const writes: Record<string, (turn: number) => SentQuery> = {
    "rows before all others": (turn) => LookedStore.insertOf(late(rowCount + turn * 1000)),
    "rows behind all others": (turn) => LookedStore.insertOf(late(-1000 - turn * 1000)),
    "more rows of a small value": (turn) => LookedStore.insertOf(late(rowCount + turn * 1000, "r7")),
    "the first rows gone": () => ({ sql: `DELETE FROM "lookRow" WHERE "createdAt" > 4000`, params: [] }),
    "the first rows taken out": () => ({
      sql: `UPDATE "lookRow" SET "removedAt" = 1 WHERE "createdAt" > 4000 OR "createdAt" < 2000`,
      params: [],
    }),
    "the field filled": () => ({
      sql: `UPDATE "lookRow" SET "_doc" = json_set("_doc", '$.parent', 'p') WHERE "createdAt" > 4000`,
      params: [],
    }),
    "all of them in another room": () => ({
      sql: `UPDATE "lookRow" SET "_doc" = json_set("_doc", '$.room', 'r8') WHERE "createdAt" % 2 = 0`,
      params: [],
    }),
  };
  /** After each look `write` runs; what is read then is what a store that never looks reads of the same rows. */
  const compare = async (looked: LookedStore, name: string, write: (turn: number) => Promise<unknown>) => {
    const outcome: string[] = [];
    let turn = 0;
    for (const room of ["big", "r7"])
      for (const [read, run] of Object.entries(readsOf(looked, inRoom(room)))) {
        const { answer, sent } = await looked.watch(run, async (one) => {
          if (isLook(one)) await write(turn++);
        });
        if (!Bun.deepEquals(answer, (await looked.plainly(run)).answer)) outcome.push(`${name}, ${room}: ${read}`);
        if (sent.some(isHeld)) outcome.push("held");
      }
    return outcome;
  };
  const isRight = (outcome: string[]) => {
    expect(outcome.filter((one) => one !== "held")).toEqual([]);
    expect(outcome.length).toBeGreaterThan(0);
  };

  test.each(Object.entries(writes))("a write between the look and the read: %s", async (name, write) => {
    const looked = await open();
    const run = async (turn: number) => {
      const { sql, params } = write(turn);
      await looked.sqlite
        .getConnection()
        .prepare(sql)
        .run(...params);
    };
    isRight(await compare(looked, name, run));
  });

  test.each(Object.entries(writes))("the same in a transaction: %s", async (name, write) => {
    const looked = await open();
    await looked.sqlite.transaction(async () => {
      const run = async (turn: number) => {
        const { sql, params } = write(turn);
        await looked.sqlite
          .getConnection()
          .prepare(sql)
          .run(...params);
      };
      isRight(await compare(looked, name, run));
    });
  });

  test.each(Object.entries(writes))("the same by another process: %s", async (name, write) => {
    const looked = await open();
    const other = new Database(looked.file);
    try {
      const run = async (turn: number) => {
        const { sql, params } = write(turn);
        other.query(sql).run(...(params as string[]));
      };
      isRight(await compare(looked, name, run));
    } finally {
      other.close();
    }
  });

  test.each([
    ["dropped", `DROP INDEX "by_room"`],
    ["made anew of another field", `DROP INDEX "by_room"; CREATE INDEX "by_room" ON "lookRow" ("updatedAt")`],
    ["made anew of some rows", `DROP INDEX "by_room"; CREATE INDEX "by_room" ON "lookRow" ("id") WHERE "id" > 'f'`],
  ])("the index %s by another process between the look and the read", async (_, change) => {
    for (const name of ["a page", "a further page", "every match", "a count", "a group"] as const) {
      const looked = await open();
      const read = readsOf(looked, inRoom("r7"))[name];
      const other = new Database(looked.file);
      let isChanged = false;
      const { answer } = await looked.watch(read, async ({ sql }) => {
        if (isChanged || !sql.includes("by_room")) return;
        isChanged = true;
        for (const each of change.split("; ")) other.run(each);
      });
      other.close();
      const again = await looked.watch(read);
      expect([name, isChanged, answer]).toEqual([name, true, (await looked.plainly(read)).answer]);
      expect([name, again.answer]).toEqual([name, answer]);
      expect(again.sent.some(({ sql }) => sql.includes("by_room"))).toBe(false);
      await looked.close();
    }
  });

  const queued = Array.from({ length: 24_000 }, (_, idx) => ({
    ...rowOf(idx),
    removedAt: null,
    doc: { room: `k${idx % 8}`, phase: "open", score: idx, tags: [], ...(idx % 100 === 7 && { parent: `p${idx}` }) },
  }));
  const fill = (from: number) => `UPDATE "lookRow" SET "_doc" = json_set("_doc", '$.parent', 'p' || "createdAt")
    WHERE "createdAt" >= ${from} AND json_extract("_doc", '$.parent') IS NULL`;

  test("a queue worked off since the last look is read by its few rows at once", async () => {
    const looked = await open(
      undefined,
      queued.map((row, idx) => (idx % 150 ? row : { ...row, doc: { ...row.doc, room: "rare" } })),
    );
    const count = async (room: string) => await looked.watch(() => looked.store.count(inRoom(room)));
    expect((await count("rare")).sent.some(isHeld)).toBe(true);
    await looked.sqlite.getConnection().execute(fill(120));
    for (const room of ["rare", "k3"]) {
      const { answer, sent } = await count(room);
      const plain = await looked.plainly(() => looked.store.count(inRoom(room)));
      expect([room, sent.some(isHeld), answer]).toEqual([room, false, plain.answer]);
      if (!SqliteSteps.isAvailable) continue;
      const steps = await looked.steps();
      expect(steps.of(sent) - steps.of(plain.sent)).toBeLessThan(8000);
      steps.close();
    }
  });

  test("what an import adds is in the next answer, though the last look lost or found few rows", async () => {
    const looked = await open(undefined, queued);
    const reads = readsOf(looked, inRoom("k3"));
    const few = readsOf(looked, inRoom("new"));
    for (const read of [...Object.values(reads), ...Object.values(few)]) await looked.watch(read);
    const added = Array.from({ length: 24_000 }, (_, idx) => {
      const row = queued[idx] as StoredLook;
      return {
        ...row,
        id: `f${row.id.slice(1)}`,
        createdAt: 30_000 + idx,
        doc: { ...row.doc, room: idx % 2 ? "new" : "k3" },
      };
    });
    await looked.insert(added);
    for (const [name, read] of [...Object.entries(reads), ...Object.entries(few)])
      expect([name, (await looked.watch(read)).answer]).toEqual([name, (await looked.plainly(read)).answer]);
  });

  test("a value JSON cannot write asks as it did", async () => {
    const looked = await open();
    const read = () => looked.store.count(q.all({ room: "r7", score: q.lt(500n) }, q.empty("parent")));
    expect((await looked.watch(read)).answer).toBe((await looked.plainly(read)).answer);
  });

  test("goes out as it is in a transaction that changed the schema", async () => {
    const looked = await open();
    const read = () => looked.store.findIds(inRoom("r7"), { limit: 20 });
    expect((await looked.watch(read)).sent.some(isHeld)).toBe(true);
    await looked.sqlite.transaction(async () => {
      await looked.sqlite.getConnection().execute(`DROP INDEX "by_room"`);
      const { answer, sent } = await looked.watch(read);
      expect(sent.some(isHeld)).toBe(false);
      expect(answer).toEqual((await looked.plainly(read)).answer);
    });
  });

  test("takes an index another process adds while it runs", async () => {
    const looked = await open();
    const read = () => looked.store.findIds(inRoom("r7"), { limit: 20 });
    expect((await looked.watch(read)).sent.at(-1)?.sql).toContain(`INDEXED BY "by_room"`);
    const other = new Database(looked.file);
    other.run(`CREATE INDEX "by_both" ON "lookRow"
      ("removedAt", json_extract("_doc", '$.room'), json_extract("_doc", '$.parent'), "createdAt", "id")`);
    other.close();
    await looked.sqlite.analyze();
    const { answer, sent } = await looked.watch(read);
    expect(sent.some(isHeld)).toBe(false);
    expect(await queryPlanOf(looked.driver, sent.at(-1) as SentQuery)).toContain("by_both");
    expect(answer).toEqual((await looked.plainly(read)).answer);
  });
});
