import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { sqliteSince } from "../../../test/sqliteSince";
import { Scheduler } from "../schedule.adaptor";
import { LargeValues } from "./LargeValues";
import { queryPlanOf, type SentQuery } from "./sentStatements.fixture";
import { SqliteStatistics } from "./SqliteStatistics";
import { LookedStore, type StoredLook } from "./valueLook.fixture";

const q = createDocumentQueryHelper();
const rowCount = 30_000;
/** Each of nine rooms has less than an eighth of the table, and more rows than a page of it is told to cost. */
const rowsOf = ({ rooms = 9, isLive = (idx: number) => idx % 20 < 10, count = rowCount } = {}): StoredLook[] =>
  Array.from({ length: count }, (_, idx) => ({
    id: ((idx * 7919) % 1_000_003).toString(16).padStart(24, "0"),
    createdAt: idx,
    removedAt: isLive(idx) ? null : idx,
    doc: {
      room: idx % 1500 === 7 && rooms > 1 ? "small" : `r${(idx * 7) % rooms}`,
      phase: idx % 5 < 3 ? "open" : "done",
      score: (idx * 7919) % 1009,
      tags: [],
    },
  }));
const rows = rowsOf();
const schemaOf = () =>
  new DocumentSchema().index({ removedAt: 1, createdAt: -1 }, { name: "by_time" }).index(
    { room: 1, score: 1, id: 1 },
    {
      name: "by_room",
    },
  );
const live = (room: string, stored = rows) =>
  stored.filter(({ removedAt, doc }) => removedAt === null && doc.room === room);

describe("an index that does not lead with removedAt (sqlite)", () => {
  let looked: LookedStore | undefined;
  const open = async (schema: DocumentSchema, stored = rows) => {
    looked = await LookedStore.open(schema, stored);
    return looked;
  };
  afterEach(async () => {
    await looked?.close();
    looked = undefined;
  });
  const plansOf = async ({ driver }: LookedStore, sent: SentQuery[]) =>
    await Promise.all(sent.map(async (each) => await queryPlanOf(driver, each)));
  const wholeReadsOf = ({ store }: LookedStore, query: DocumentQuery): Record<string, () => Promise<unknown>> => ({
    "a count": () => store.count(query),
    "a sum": () => store.sum("score", query),
    "an insight": () => store.insight(query),
    "a group": () => store.group(query, { by: ["phase"] }),
    "the latest of each": () => store.latestPer(query, { by: "phase" }),
  });
  const readsOf = (looked: LookedStore, query: DocumentQuery): Record<string, () => Promise<unknown>> => ({
    ...wholeReadsOf(looked, query),
    "the first in its order": () => looked.store.findIds(query, { limit: 1, sort: { score: 1, id: 1 } }),
    "every match in its order": () => looked.store.findIds(query, { sort: { score: 1, id: 1 } }),
    "a page in its order": () => looked.store.findIds(query, { limit: 20, sort: { score: 1, id: 1 } }),
  });

  test("is read for a value it narrows a filter to, and not every live row", async () => {
    const looked = await open(schemaOf());
    for (const room of ["r1", "small"]) {
      for (const [name, read] of Object.entries(readsOf(looked, { room }))) {
        const { sent } = await looked.watch(read);
        expect([room, name, await plansOf(looked, sent)]).toEqual([
          room,
          name,
          sent.map(() => expect.stringMatching(/INDEX by_room \(<expr>=\?(?![\s\S]*by_time)/)),
        ]);
      }
      const ordered = live(room).sort((a, b) => Number(a.doc.score) - Number(b.doc.score) || (a.id < b.id ? -1 : 1));
      expect(await looked.store.count({ room })).toBe(ordered.length);
      expect(await looked.store.findIds({ room }, { limit: 20, sort: { score: 1, id: 1 } })).toEqual(
        ordered.slice(0, 20).map(({ id }) => id),
      );
    }
  });

  test("is the way of a write by query, too", async () => {
    const looked = await open(schemaOf());
    const { sent } = await looked.watch(() => looked.store.updateManyByQuery({ room: "small" }, { note: "seen" }));
    const [plan] = await plansOf(looked, sent);
    expect(plan).toContain("INDEX by_room (<expr>=?");
    expect(await looked.store.count({ note: "seen" })).toBe(live("small").length);
  });

  const others: [string, DocumentSchema, DocumentQuery][] = [
    ["live", schemaOf().index({ removedAt: 1, room: 1 }, { name: "other" }), { room: "r1" }],
    ["live by another", schemaOf().index({ removedAt: 1, phase: 1 }, { name: "other" }), { room: "r1", phase: "open" }],
    [
      "further",
      schemaOf().index({ room: 1, phase: 1 }, { name: "other", where: { removedAt: null } }),
      { room: "r1", phase: "open" },
    ],
    [
      "by its condition",
      schemaOf().index({ createdAt: 1 }, { name: "other", where: { phase: "done", removedAt: null } }),
      { room: "r1", phase: "done" },
    ],
    ["a time", schemaOf(), { room: "r1", createdAt: q.gte(new Date(11_000)) }],
    ["several of its values", schemaOf(), { room: q.oneOf(["r1", "r2"]) }],
    ["empty", schemaOf().index({ gone: 1, id: 1 }, { name: "other" }), { gone: null }],
  ];
  test.each(others)(
    "leaves a filter to SQLite that another index narrows further, or leads to the live rows of (%s)",
    async (_name, schema, query) => {
      const looked = await open(schema);
      const { answer, sent } = await looked.watch(() => looked.store.count(query));
      expect(sent.filter(({ sql }) => sql.includes(`+"removedAt"`))).toEqual([]);
      expect(answer).toBe((await looked.plainly(() => looked.store.count(query))).answer);
    },
  );

  test("leaves the filter to SQLite beside an index whose condition leaves removed rows out", async () => {
    const closed = (idx: number) => idx % 100 < 20;
    const stored = rowsOf({ rooms: 300, isLive: (idx) => !closed(idx) || idx % 4000 === 0 }).map((row, idx) =>
      closed(idx) ? { ...row, doc: { ...row.doc, room: "closed" } } : row,
    );
    const looked = await open(
      schemaOf().index({ room: 1, createdAt: 1 }, { name: "by_live", where: { removedAt: null } }),
      stored,
    );
    const { answer, sent } = await looked.watch(() => looked.store.count({ room: "closed" }));
    expect(answer).toBe(live("closed", stored).length);
    expect((await plansOf(looked, sent)).join()).toContain("INDEX by_live (<expr>=?");
  });

  test("is read beside such an index where SQLite takes neither", async () => {
    const stored = rowsOf({ isLive: () => true, count: 80_000 });
    const looked = await open(
      schemaOf().index({ room: 1, createdAt: 1 }, { name: "by_live", where: { removedAt: null } }),
      stored,
    );
    for (const [name, read] of Object.entries(wholeReadsOf(looked, { room: "small" }))) {
      const { sent } = await looked.watch(read);
      expect([name, (await plansOf(looked, sent)).join()]).toEqual([name, expect.stringContaining("INDEX by_room (")]);
    }
    expect(await looked.store.count({ room: "small" })).toBe(live("small", stored).length);
  });

  const isBig = (idx: number) => idx % 5 < 4;
  /** A room of four fifths of the rows beside `others`. */
  const unevenOf = (others: number) =>
    rowsOf({ rooms: others }).map((row, idx) => (isBig(idx) ? { ...row, doc: { ...row.doc, room: "big" } } : row));

  //? By the live rows, a count of it reads every document, and took up to ten times as long as by the index it has.
  test("is left to SQLite for a value that most rows have, and read for the others", async () => {
    for (const [others, big] of [
      [2, "by_time (removedAt=?"],
      [300, "by_room (<expr>=?"],
    ] as const) {
      const stored = unevenOf(others);
      const looked = await open(schemaOf(), stored);
      for (const [room, index] of [
        ["big", big],
        ["r1", "by_room (<expr>=?"],
      ]) {
        const whole = {
          ...wholeReadsOf(looked, { room }),
          "a write": () => looked.store.updateManyByQuery({ room }, { note: room }),
        };
        for (const [name, read] of Object.entries(whole)) {
          const { sent } = await looked.watch(read);
          const plans = (await plansOf(looked, sent)).join();
          expect([others, room, name, plans]).toEqual([others, room, name, expect.stringContaining(`INDEX ${index}`)]);
        }
        expect(await looked.store.count({ note: room })).toBe(live(room, stored).length);
      }
      await looked.close();
    }
  });

  test("is read for a page of such a value in its order, where each of its rows is one of the page", async () => {
    const looked = await open(schemaOf(), unevenOf(2));
    for (const [query, isRead] of [
      [{ room: "big" }, true],
      [{ room: "big", note: "none" }, false],
      [{ room: "small", note: "none" }, true],
    ] as const) {
      const page = () => looked.store.findIds(query, { limit: 20, sort: { score: 1, id: 1 } });
      const { sent } = await looked.watch(page);
      expect([query, sent.map(({ sql }) => sql.includes(`+"removedAt"`))]).toEqual([query, [isRead]]);
      if (isRead) expect((await plansOf(looked, sent)).join()).toContain("INDEX by_room (<expr>=?");
    }
  });

  test("is left to SQLite for a value that most rows have beside another condition", async () => {
    const looked = await open(schemaOf().index({ phase: 1 }, { name: "by_phase" }), unevenOf(300));
    for (const query of [
      { room: "big", score: 7 },
      { room: "big", phase: "rare" },
      { room: q.oneOf(["big", "r1"]), score: 7 },
    ]) {
      const { answer, sent } = await looked.watch(() => looked.store.count(query));
      expect([query, sent.filter(({ sql }) => sql.includes("+json") || sql.includes('+"rem'))]).toEqual([query, []]);
      expect(answer).toBe((await looked.plainly(() => looked.store.count(query))).answer);
    }
  });

  test("has each value of a list looked up once, however many indexes lead with its field", async () => {
    const schema = ["phase", "parent", "gone", "note", "createdAt"].reduce(
      (each, second) => each.index({ room: 1, [second]: 1 }),
      schemaOf(),
    );
    const looked = await open(schema);
    const asked = spyOn(LargeValues.prototype, "shareOf");
    try {
      await looked.store.count({ room: q.oneOf(Array.from({ length: 500 }, (_, idx) => `r${idx}`)) });
      expect(asked).toHaveBeenCalledTimes(500);
    } finally {
      asked.mockRestore();
    }
  });

  const start = async (file?: string) => {
    const registered = spyOn(Scheduler.prototype, "registerInterval");
    const looked = await LookedStore.start(schemaOf(), { file });
    const look = registered.mock.calls.find(([key]) => key === SqliteStatistics.intervalKey)?.[2];
    registered.mockRestore();
    if (!look) throw new Error("no look is registered");
    return { looked, look };
  };
  const recordOf = async ({ sqlite }: LookedStore) => {
    const stats = sqlite.getConnection().prepare(`SELECT "stat" FROM "sqlite_stat1" WHERE "idx" LIKE '%by_room'`);
    return (await stats.all<{ stat: string }>()).map(({ stat }) => / large=\S+/.test(stat));
  };
  /** As a server of an earlier release counts it, which writes no more than the numbers. */
  const countAsBefore = async (looked: LookedStore) => {
    const { sqlite } = looked;
    await sqlite.analyze();
    const connection = sqlite.getConnection();
    await connection.execute(
      `UPDATE "sqlite_stat1" SET "stat" = substr("stat", 1, instr("stat", ' large=') - 1) WHERE "stat" LIKE '% large=%'`,
    );
    await connection.execute(`CREATE TABLE "counted" ("x")`);
    await connection.execute(`DROP TABLE "counted"`);
    expect(await recordOf(looked)).toEqual([false]);
  };

  test("is left to SQLite until a table an earlier release counted is counted again, which one minute does once", async () => {
    const before = await start();
    await before.looked.insert(rows);
    await countAsBefore(before.looked);
    const { looked: beside, look } = await start(before.looked.file);
    try {
      const seen = async () => {
        const { sent } = await beside.watch(() => beside.store.count({ room: "small" }));
        return [await recordOf(beside), (await plansOf(beside, sent)).join()];
      };
      const recorded = [[true], expect.stringContaining("INDEX by_room (")];
      const unrecorded = [[false], expect.stringContaining("INDEX by_time (")];
      //? Before 3.46 every start counts every table (`SqliteStatistics`).
      expect(await seen()).toEqual(sqliteSince("3.46.0") ? unrecorded : recorded);
      for (const expected of [recorded, unrecorded]) {
        await countAsBefore(before.looked);
        await look();
        expect(await seen()).toEqual(expected);
      }
    } finally {
      await beside.close();
      await before.looked.close();
    }
  });

  test("is read over a range only for a page that every row of the range fills", async () => {
    const looked = await open(schemaOf().index({ score: 1, id: 1 }, { name: "by_score" }));
    const query = { score: q.gte(0) };
    const options = { limit: 20, sort: { score: 1, id: 1 } } as const;
    const { sent: paged } = await looked.watch(() => looked.store.findIds(query, options));
    expect((await plansOf(looked, paged)).join()).toContain("INDEX by_score (<expr>>?");
    const others: Record<string, () => Promise<unknown>> = {
      "a count": () => looked.store.count(query),
      "a sum": () => looked.store.sum("score", query),
      "a write": () => looked.store.updateManyByQuery(query, { note: "seen" }),
      "every match": () => looked.store.findIds(query, { sort: options.sort }),
      "a page few rows are for": () => looked.store.findIds({ ...query, note: "none" }, options),
    };
    for (const [name, read] of Object.entries(others)) {
      const { sent } = await looked.watch(read);
      expect([name, sent.filter(({ sql }) => sql.includes(`+"removedAt"`))]).toEqual([name, []]);
    }
  });

  test("gives way to the live rows where few are", async () => {
    const stored = rowsOf({ isLive: (idx) => idx % 40 === 39 });
    const looked = await open(schemaOf(), stored);
    const { answer, sent } = await looked.watch(() => looked.store.count({ room: "r1" }));
    expect(answer).toBe(live("r1", stored).length);
    expect((await plansOf(looked, sent)).join()).toContain("INDEX by_time (removedAt=?");
  });
});
