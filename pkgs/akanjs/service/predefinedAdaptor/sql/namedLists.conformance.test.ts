import { afterEach, describe, expect, test } from "bun:test";
import { createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { queryPlanOf } from "./sentStatements.fixture";
import { LookedStore } from "./valueLook.fixture";

const q = createDocumentQueryHelper();
const rowCount = 6_000;
const phases = ["open", "it's ?", "gone"];
const phaseOf = (idx: number) => (idx % 1000 ? "done" : phases[(idx / 1000) % 3]);
const scoreOf = (idx: number) => (idx % 1000 ? 0 : 1 + ((idx / 1000) % 3));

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
    await looked.insert(
      Array.from({ length: rowCount }, (_, idx) => ({
        id: idx.toString(16).padStart(24, "0"),
        createdAt: rowCount - idx,
        doc: { room: `r${idx % 7}`, phase: phaseOf(idx), score: scoreOf(idx), tags: [] },
      })),
    );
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
});
