import { afterEach, describe, expect, test } from "bun:test";
import { createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { queryPlanOf, type SentQuery } from "./sentStatements.fixture";
import { LookedStore, type StoredLook } from "./valueLook.fixture";

const q = createDocumentQueryHelper();
const rowCount = 12_000;
/** Two rooms hold nearly all rows between them, so the mean room is larger than what SQLite is told of the live rows. */
const rowsOf = (isRemoved: (idx: number) => boolean): StoredLook[] =>
  Array.from({ length: rowCount }, (_, idx) => ({
    id: ((idx * 7919) % 1_000_003).toString(16).padStart(24, "0"),
    createdAt: idx,
    removedAt: isRemoved(idx) ? idx : null,
    doc: {
      room: idx % 1500 === 7 ? "small" : `r${idx % 2}`,
      phase: idx % 5 < 3 ? "open" : "done",
      score: (idx * 7919) % 1009,
      tags: [],
    },
  }));
const rows = rowsOf((idx) => idx % 40 === 39);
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
  const readsOf = ({ store }: LookedStore, query: DocumentQuery): Record<string, () => Promise<unknown>> => ({
    "a count": () => store.count(query),
    "a sum": () => store.sum("score", query),
    "an insight": () => store.insight(query),
    "a group": () => store.group(query, { by: ["phase"] }),
    "the latest of each": () => store.latestPer(query, { by: "phase" }),
    "the first in its order": () => store.findIds(query, { limit: 1, sort: { score: 1, id: 1 } }),
    "every match in its order": () => store.findIds(query, { sort: { score: 1, id: 1 } }),
    "a page in its order": () => store.findIds(query, { limit: 20, sort: { score: 1, id: 1 } }),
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

  test("leaves a filter to SQLite that another index narrows further, or leads to the live rows of", async () => {
    const others: [string, DocumentSchema, DocumentQuery][] = [
      ["live", schemaOf().index({ removedAt: 1, room: 1 }, { name: "other" }), { room: "r1" }],
      [
        "live by another",
        schemaOf().index({ removedAt: 1, phase: 1 }, { name: "other" }),
        { room: "r1", phase: "open" },
      ],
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
    ];
    for (const [name, schema, query] of others) {
      const looked = await open(schema);
      const { answer, sent } = await looked.watch(() => looked.store.count(query));
      expect([name, sent.filter(({ sql }) => sql.includes(`+"removedAt"`))]).toEqual([name, []]);
      expect(answer).toBe((await looked.plainly(() => looked.store.count(query))).answer);
      await looked.close();
    }
  });

  test("leaves the filter to SQLite beside an index whose condition leaves removed rows out", async () => {
    const closed = (idx: number) => idx % 100 < 20;
    const stored = rowsOf((idx) => closed(idx) && idx % 4000 !== 0).map((row, idx) => ({
      ...row,
      doc: { ...row.doc, room: closed(idx) ? "closed" : `r${idx % 300}` },
    }));
    const looked = await open(
      schemaOf().index({ room: 1, createdAt: 1 }, { name: "by_live", where: { removedAt: null } }),
      stored,
    );
    const { answer, sent } = await looked.watch(() => looked.store.count({ room: "closed" }));
    expect(answer).toBe(3);
    expect((await plansOf(looked, sent)).join()).toContain("INDEX by_live (<expr>=?");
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
    const stored = rowsOf((idx) => idx % 40 !== 39);
    const looked = await open(schemaOf(), stored);
    const { answer, sent } = await looked.watch(() => looked.store.count({ room: "r1" }));
    expect(answer).toBe(live("r1", stored).length);
    expect((await plansOf(looked, sent)).join()).toContain("INDEX by_time (removedAt=?");
  });
});
