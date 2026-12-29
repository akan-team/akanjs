import { afterEach, describe, expect, test } from "bun:test";
import { createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { queryPlanOf } from "./sentStatements.fixture";
import { LookedStore } from "./valueLook.fixture";

const q = createDocumentQueryHelper();
const rowCount = 6_000;
const phases = ["open", "it's ?", "gone"];
const phaseOf = (idx: number) => (idx % 1000 ? "done" : phases[(idx / 1000) % 3]);
const scoreOf = (idx: number) => (idx % 1000 ? 0 : 1 + ((idx / 1000) % 3));
const rowsOf = () =>
  Array.from({ length: rowCount }, (_, idx) => ({
    id: idx.toString(16).padStart(24, "0"),
    createdAt: rowCount - idx,
    doc: { room: `r${idx % 7}`, phase: phaseOf(idx), score: scoreOf(idx), tags: [] },
  }));

/** Filters that say the same, which each find an index whose condition is any one of them. */
const alike: Record<string, DocumentQuery[]> = {
  "one text": [{ phase: "open" }, { phase: q.oneOf(["open"]) }],
  "two texts": [{ phase: q.oneOf(["open", "it's ?"]) }, { phase: q.oneOf(["it's ?", "open", "open"]) }],
  "all but one text": [{ phase: q.ne("done") }, { phase: q.notOneOf(["done"]) }],
  "all but two texts": [{ phase: q.notOneOf(["done", "gone"]) }, { phase: q.notOneOf(["gone", "done"]) }],
  "one number": [{ score: 2 }, { score: q.oneOf([2]) }],
  "two numbers": [{ score: q.oneOf([1, 2]) }, { score: { oneOf: [2, 1] } }],
  "all but one number": [{ score: q.ne(0) }, { score: q.notOneOf([0]) }],
};
const others: Record<string, DocumentQuery> = {
  "a list with one value more": { phase: q.oneOf(["open", "it's ?", "done"]) },
  "a list without one of its values": { phase: q.notOneOf(["gone"]) },
  "the same words of another field": { room: q.oneOf(["open", "it's ?"]) },
  "a number as a text": { phase: q.oneOf(["1", "2"]) },
};

describe("a filter that says what the condition of an index says (sqlite)", () => {
  const stores: LookedStore[] = [];
  const storeWith = async (where?: DocumentQuery) => {
    const schema = new DocumentSchema().index({ removedAt: 1, createdAt: -1 });
    if (where) schema.index({ removedAt: 1, createdAt: -1, id: -1 }, { name: "lookRow_some", where });
    const looked = await LookedStore.start(schema);
    stores.push(looked);
    await looked.insert(rowsOf());
    await looked.sqlite.analyze();
    return looked;
  };
  const readsOf = ({ store }: LookedStore, query: DocumentQuery): Record<string, () => Promise<unknown>> => ({
    page: () => store.findIds(query, { limit: 3, sort: { createdAt: -1 } }),
    "by another field": () => store.findIds(query, { limit: 3, sort: { score: -1 } }),
    all: () => store.findIds(query, { limit: null }),
    count: () => store.count(query),
    exists: () => store.exists(query),
    "beside another condition": () => store.count(q.all(query, { room: q.ne("r1") })),
  });
  const plansOf = async (looked: LookedStore, read: () => Promise<unknown>) => {
    const { sent, answer } = await looked.watch(read);
    const plans: string[] = [];
    for (const one of sent) plans.push(await queryPlanOf(looked.driver, one));
    return { result: answer, isIndexed: plans.length > 0 && plans.every((plan) => /INDEX lookRow_some\b/.test(plan)) };
  };
  afterEach(async () => {
    for (const looked of stores.splice(0)) await looked.close();
  });

  for (const [name, filters] of Object.entries(alike))
    test(`${name}: each finds the index of each, and the rows it holds are the ones asked for`, async () => {
      const plain = await storeWith();
      for (const where of filters) {
        const looked = await storeWith(where);
        for (const [idx, query] of filters.entries()) {
          const expected = readsOf(plain, query);
          for (const [kind, read] of Object.entries(readsOf(looked, query))) {
            const { result, isIndexed } = await plansOf(looked, read);
            expect([JSON.stringify(where), idx, kind, isIndexed]).toEqual([JSON.stringify(where), idx, kind, true]);
            expect(result).toEqual(await expected[kind]());
          }
        }
      }
    });

  test("one that says anything else is read as before", async () => {
    const plain = await storeWith();
    const looked = await storeWith({ phase: q.oneOf(["open", "it's ?"]) });
    for (const [name, query] of Object.entries(others)) {
      const expected = readsOf(plain, query);
      for (const [kind, read] of Object.entries(readsOf(looked, query))) {
        const { result, isIndexed } = await plansOf(looked, read);
        expect([name, kind, isIndexed]).toEqual([name, kind, false]);
        expect(result).toEqual(await expected[kind]());
      }
    }
  });

  test("an index of two conditions is found by a filter that says both", async () => {
    const looked = await storeWith(q.all(q.empty("removedAt"), { phase: q.oneOf(["open", "gone"]) }));
    const { result, isIndexed } = await plansOf(looked, readsOf(looked, { phase: q.oneOf(["gone", "open"]) }).page);
    expect(isIndexed).toBe(true);
    expect(result).toHaveLength(3);
  });

  for (const [name, [first, second]] of Object.entries({
    "a value and a list of it": [{ phase: q.ne("done") }, { phase: q.notOneOf(["done"]) }],
    "two lists in another order": [{ phase: q.oneOf(["open", "gone"]) }, { phase: q.oneOf(["gone", "open"]) }],
  } satisfies Record<string, [DocumentQuery, DocumentQuery]>))
    test(`of two indexes that name ${name}, each is found by either filter`, async () => {
      for (const wheres of [
        [first, second],
        [second, first],
      ]) {
        const schema = new DocumentSchema()
          .index({ removedAt: 1, createdAt: -1 })
          .index({ removedAt: 1, createdAt: -1, id: -1 }, { name: "lookRow_some", where: wheres[0] })
          .index({ removedAt: 1, score: 1, id: 1 }, { name: "lookRow_other", where: wheres[1] });
        const looked = await LookedStore.start(schema);
        stores.push(looked);
        await looked.insert(rowsOf());
        await looked.sqlite.analyze();
        for (const query of wheres) {
          const { store } = looked;
          const byTime = await looked.watch(() => store.findIds(query, { limit: 3, sort: { createdAt: -1 } }));
          const byScore = await looked.watch(() => store.findIds(query, { limit: 3, sort: { score: 1 } }));
          expect(await queryPlanOf(looked.driver, byTime.sent[0])).toContain("INDEX lookRow_some");
          expect(await queryPlanOf(looked.driver, byScore.sent[0])).toContain("INDEX lookRow_other");
        }
      }
    });

  test("an index led by a field that most rows leave empty is not read for the empty ones", async () => {
    const where = { phase: q.oneOf(["open", "gone"]) };
    const looked = await LookedStore.start(
      new DocumentSchema().index({ removedAt: 1, createdAt: -1 }).index({ parent: 1 }, { name: "lookRow_some", where }),
    );
    stores.push(looked);
    await looked.insert(
      rowsOf().map((row, idx) => ({
        ...row,
        doc: {
          ...row.doc,
          phase: ["open", "gone", "done", "done", "done", "done"][idx % 6],
          ...(idx % 10 === 0 && { parent: `p${idx % 300}` }),
        },
      })),
    );
    await looked.sqlite.analyze();
    const planOf = async (parent: string | null) => {
      const { sent } = await looked.watch(() => looked.store.findIds(q.all(where, { parent }), { limit: 20 }));
      return await queryPlanOf(looked.driver, sent[sent.length - 1]);
    };
    expect(await planOf(null)).toContain("lookRow_removedAt_createdAt");
    expect(await planOf("p10")).toContain("INDEX lookRow_some");
  });

  for (const [name, [where, query, other]] of Object.entries({
    "two values": [{ phase: q.oneOf(["done", "gone"]) }, { phase: q.oneOf(["gone", "done"]) }, "left"],
    "a list of one value": [{ phase: "done" }, { phase: q.oneOf(["done"]) }, "left"],
    "a list of all but one": [{ phase: q.ne("gone") }, { phase: q.notOneOf(["gone"]) }, "gone"],
  } satisfies Record<string, [DocumentQuery, DocumentQuery, string]>))
    test(`an index with most rows in it is not sorted for a page of ${name}, and one with few is read`, async () => {
      const planOfPage = async (rows: ReturnType<typeof rowsOf>) => {
        const looked = await LookedStore.open(
          new DocumentSchema()
            .index({ createdAt: -1 })
            .index({ removedAt: 1, room: 1, createdAt: -1 }, { name: "lookRow_some", where }),
          rows,
        );
        stores.push(looked);
        const { sent } = await looked.watch(() => looked.store.findIds(query, { limit: 20, sort: { createdAt: -1 } }));
        return await queryPlanOf(looked.driver, sent[sent.length - 1]);
      };
      const rows = rowsOf();
      expect(await planOfPage(rows)).toContain("INDEX lookRow_createdAt");
      const mostlyGone = rows.map((row, idx) => (idx % 10 ? { ...row, doc: { ...row.doc, phase: other } } : row));
      expect(await planOfPage(mostlyGone)).toContain("INDEX lookRow_some");
    });

  test("a page of values in another order than an index with most rows in it has them walks the sort's own index", async () => {
    const looked = await LookedStore.open(
      new DocumentSchema()
        .index({ createdAt: -1 })
        .index({ phase: 1, createdAt: -1 })
        .index({ removedAt: 1, createdAt: -1, id: -1 }, { where: { phase: q.oneOf(["done", "gone"]) } }),
      rowsOf(),
    );
    stores.push(looked);
    const page = () => looked.store.findIds({ phase: q.oneOf(["gone", "done"]) }, { sort: { createdAt: -1 } });
    const { sent } = await looked.watch(page);
    expect(await queryPlanOf(looked.driver, sent[sent.length - 1])).toContain("INDEX lookRow_createdAt");
  });

  test("a list of one value is sent as a list where its index is led by a field the filter asks to be empty", async () => {
    const where = { phase: q.notOneOf(["done"]) };
    const looked = await LookedStore.open(
      new DocumentSchema().index({ room: 1, createdAt: -1 }).index({ parent: 1 }, { name: "lookRow_some", where }),
      rowsOf(),
    );
    stores.push(looked);
    const { sent } = await looked.watch(() => looked.store.findIds({ ...where, parent: null }, { limit: 20 }));
    expect(await queryPlanOf(looked.driver, sent[sent.length - 1])).toContain("INDEX lookRow_some");
  });

  test("a list of one value that no index names is sent as a list", async () => {
    const looked = await storeWith({ phase: q.oneOf(["open", "gone"]) });
    const { sent } = await looked.watch(() => looked.store.count({ phase: q.oneOf(["it's ?"]) }));
    expect(sent.map(({ sql }) => sql).join()).toContain("IN (?)");
  });

  test("a count of all but one value reads the index of a list of it, beside one of the field itself", async () => {
    const looked = await LookedStore.open(
      new DocumentSchema()
        .index({ removedAt: 1, createdAt: -1 })
        .index({ removedAt: 1, phase: 1 })
        .index({ score: 1 }, { name: "lookRow_some", where: { phase: q.notOneOf(["done"]) } }),
      rowsOf(),
    );
    stores.push(looked);
    for (const query of [{ phase: q.ne("done") }, { phase: q.notOneOf(["done"]) }]) {
      const { sent, answer } = await looked.watch(() => looked.store.count(query));
      expect(answer).toBe(6);
      expect(await queryPlanOf(looked.driver, sent[sent.length - 1])).toContain("INDEX lookRow_some");
    }
  });

  test("an index of texts, which is never built, stops no read by a condition it could not hold", async () => {
    const looked = await storeWith();
    looked.store.schema.index({ phase: "text" }, { where: { nowhere: q.oneOf(["open", "gone"]) } });
    expect(await looked.store.count({ phase: q.oneOf(["open", "gone"]) })).toBe(4);
  });

  test("a bigint is no value that an index names, and stops no read", async () => {
    const looked = await storeWith({ score: q.oneOf([1, 2]) });
    const read = async (score: unknown) => await looked.store.count({ score } as DocumentQuery);
    expect(await Promise.all([read(q.oneOf([2n])), read(q.oneOf([1n, 2n])), read(2n)])).toEqual([2, 4, 2]);
  });
});
