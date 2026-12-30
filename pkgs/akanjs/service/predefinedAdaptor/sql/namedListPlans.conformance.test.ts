import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { Scheduler } from "../schedule.adaptor";
import { queryPlanOf } from "./sentStatements.fixture";
import { SqliteStatistics } from "./SqliteStatistics";
import { LookedStore } from "./valueLook.fixture";

interface Case {
  schema: () => DocumentSchema;
  doc: (idx: number) => Record<string, unknown>;
  query: DocumentQuery;
  read?: "page" | "count" | "by score" | "by score with removed";
  /** What 4.0.5 reads, which is told of no list. */
  index: string;
}

const q = createDocumentQueryHelper();
const rowCount = 24_000;
const byTime = () => new DocumentSchema().index({ removedAt: 1, createdAt: -1 });
const rare = { phase: q.oneOf(["open", "held"]) };
const rarely = (idx: number) => (idx % 1000 === 7 ? "open" : "done");
const roomOf = (idx: number) => `r${(idx * 7919) % 101}`;

const inRoom = { ...rare, room: "r5", score: q.gte(1) };
const besideTwo = () => byTime().index({ removedAt: 1, room: 1 }).index({ removedAt: 1, score: 1 });

const cases: Record<string, Case> = {
  "the order of the score, beside an index of the list by the time that a third of the rows are in": {
    schema: () => new DocumentSchema().index({ score: 1 }).index({ createdAt: -1 }, { name: "part", where: rare }),
    doc: (idx) => ({ phase: idx % 3 ? "done" : "open" }),
    query: rare,
    read: "by score",
    index: "lookRow_score",
  },
  "the better of two indexes for a count, beside one of the list in the order of the time": {
    schema: () => besideTwo().index({ removedAt: 1, createdAt: -1, id: -1 }, { name: "part", where: rare }),
    doc: (idx) => ({ phase: rarely(idx), room: roomOf(idx) }),
    query: inRoom,
    read: "count",
    index: "lookRow_removedAt_room",
  },
  "the better of two indexes for a page, beside one of the list in the order of the time": {
    schema: () => besideTwo().index({ removedAt: 1, createdAt: -1, id: -1 }, { name: "part", where: rare }),
    doc: (idx) => ({ phase: rarely(idx), room: roomOf(idx) }),
    query: inRoom,
    read: "by score",
    index: "lookRow_removedAt_room",
  },
  "the better of two indexes that lead to removed rows too, beside one of the list": {
    schema: () =>
      new DocumentSchema()
        .index({ room: 1 })
        .index({ score: 1 })
        .index({ createdAt: -1 }, { name: "part", where: rare }),
    doc: (idx) => ({ phase: rarely(idx), room: roomOf(idx) }),
    query: inRoom,
    read: "by score with removed",
    index: "lookRow_room",
  },
  "the time behind `removedAt` for the newest few with removed rows, beside one of the list": {
    schema: () => byTime().index({ removedAt: 1, note: 1 }, { name: "part", where: rare }),
    doc: (idx) => ({ phase: idx % 10 < 2 ? "open" : "done" }),
    query: { ...rare, createdAt: q.gte(rowCount - 200) },
    read: "by score with removed",
    index: "lookRow_removedAt_createdAt",
  },
  "an index of the parent beside a range that all rows are in, and one of the list": {
    schema: () =>
      byTime()
        .index({ parent: 1 })
        .index({ removedAt: 1, gone: 1 }, { name: "part", where: { phase: q.notOneOf(["done", "late"]) } }),
    doc: (idx) => ({ phase: idx % 1200 === 7 ? "open" : idx % 3 ? "done" : "late", parent: `p${idx % 300}` }),
    query: { phase: q.notOneOf(["late", "done"]), parent: "p31", createdAt: q.gte(10) },
    index: "lookRow_parent",
  },
  "an index of the room beside a value that most rows have, and one of the list": {
    schema: () =>
      byTime()
        .index({ room: 1 })
        .index({ removedAt: 1, gone: 1 })
        .index({ removedAt: 1, updatedAt: -1 }, { name: "part", where: rare }),
    doc: (idx) => ({ phase: rarely(idx), room: roomOf(idx), gone: idx % 9 ? "mid" : "late" }),
    query: { ...rare, room: "r5", gone: "mid" },
    read: "by score",
    index: "lookRow_room",
  },
  "an index of the room, beside one of the list that is led by the time": {
    schema: () => byTime().index({ removedAt: 1, room: 1 }).index({ createdAt: -1 }, { name: "part", where: rare }),
    doc: (idx) => ({ phase: rarely(idx), room: roomOf(idx) }),
    query: { ...rare, room: "r5" },
    read: "count",
    index: "lookRow_removedAt_room",
  },
  "an index of the field, beside one of its one value that is led by another": {
    schema: () =>
      new DocumentSchema()
        .index({ score: 1 })
        .index({ removedAt: 1, createdAt: -1 })
        .index({ room: 1 }, { name: "part", where: { score: 7 } }),
    doc: () => ({ phase: "open" }),
    query: { score: q.oneOf([7]) },
    read: "count",
    index: "lookRow_score",
  },
  "the order of the time, for one value and a range most rows are in": {
    schema: () => byTime().index({ removedAt: 1, score: 1 }, { name: "part", where: { phase: "open" } }),
    doc: (idx) => ({ phase: idx % 20 < 7 ? "open" : "done" }),
    query: { phase: q.oneOf(["open"]), score: q.gte(1) },
    index: "lookRow_removedAt_createdAt",
  },
  "an index with most rows in it, where one with few says the same in other words": {
    schema: () =>
      new DocumentSchema()
        .index({ removedAt: 1, createdAt: -1 }, { name: "times", where: { phase: q.ne("done") } })
        .index({ removedAt: 1, score: 1 }, { name: "part", where: { phase: q.notOneOf(["done"]), room: "rare" } }),
    doc: (idx) => ({ phase: idx % 10 ? "open" : "done", room: idx % 6000 === 7 ? "rare" : "chat" }),
    query: { phase: q.ne("done") },
    index: "times",
  },
};

describe("a filter that says what an index of no use to it says (sqlite)", () => {
  const stores: LookedStore[] = [];
  const start = async (schema: DocumentSchema, doc: Case["doc"]) => {
    const registered = spyOn(Scheduler.prototype, "registerInterval");
    const looked = await LookedStore.start(schema);
    const look = registered.mock.calls.find(([key]) => key === SqliteStatistics.intervalKey)?.[2];
    registered.mockRestore();
    stores.push(looked);
    if (!look) throw new Error("no look is registered");
    await looked.insert(
      Array.from({ length: rowCount }, (_, idx) => ({
        id: idx.toString(16).padStart(24, "0"),
        createdAt: idx,
        removedAt: idx % 40 === 9 ? idx : null,
        doc: { room: "r", score: idx % 997, tags: [], ...doc(idx) },
      })),
    );
    await looked.sqlite.analyze();
    return { looked, look };
  };
  const planOf = async (looked: LookedStore, { query, read }: Pick<Case, "query" | "read">) => {
    const { store, driver } = looked;
    const sort: Record<string, 1 | -1> | undefined = read?.startsWith("by score") ? { score: 1 } : undefined;
    const options = { limit: 20, sort, withRemoved: read === "by score with removed" || undefined };
    const { sent } = await looked.watch<unknown>(() =>
      read === "count" ? store.count(query) : store.findIds(query, options),
    );
    return await queryPlanOf(driver, sent[sent.length - 1]);
  };
  afterEach(async () => {
    for (const looked of stores.splice(0)) await looked.close();
  });

  for (const [name, { schema, doc, index, ...asked }] of Object.entries(cases))
    test(`is read by ${name}`, async () => {
      const { looked } = await start(schema(), doc);
      expect((await planOf(looked, asked)).split(/\s/)).toContain(index);
    });

  test("goes back to the order of the time once most rows have come to be in the index, within a minute", async () => {
    const schema = byTime().index({ removedAt: 1, score: 1 }, { name: "part", where: rare });
    const { looked, look } = await start(schema, (idx) => ({ phase: rarely(idx) }));
    const query = { phase: q.oneOf(["held", "open"]) };
    await look();
    expect(await planOf(looked, { query })).toContain("INDEX part ");
    await looked.store.updateManyByQuery({ score: q.gte(50) }, { phase: "held" });
    await look();
    expect(await planOf(looked, { query })).toContain("INDEX lookRow_removedAt_createdAt ");
  });
});
