import { afterEach, describe, expect, test } from "bun:test";
import { createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { queryPlanOf } from "./sentStatements.fixture";
import { LookedStore } from "./valueLook.fixture";

const q = createDocumentQueryHelper();
const rowCount = 6_000;
const live = { phase: q.notOneOf(["done", "gone"]) };

interface Filled {
  share: number;
  removed?: number;
}

describe("a filter that says the condition of an index which `removedAt` does not lead (sqlite)", () => {
  const stores: LookedStore[] = [];
  const schemaOf = (declare: (schema: DocumentSchema) => DocumentSchema) =>
    declare(new DocumentSchema().index({ removedAt: 1, createdAt: -1 }));
  /** The oldest `share` of the rows meets the filter, so a walk along every row comes to them last. */
  const storeWith = async (schema: DocumentSchema, { share, removed = 0.02 }: Filled) => {
    const looked = await LookedStore.start(schema);
    stores.push(looked);
    await looked.insert(
      Array.from({ length: rowCount }, (_, idx) => ({
        id: ((idx * 7919) % rowCount).toString(16).padStart(24, "0"),
        createdAt: 1 + idx,
        removedAt: (idx * 0.7548776662466927) % 1 < removed ? 1 + idx : null,
        doc: {
          room: `r${idx % 700}`,
          phase: idx < rowCount * share ? ["open", "ringing"][idx % 2] : ["done", "gone"][idx % 2],
          score: (idx * 31) % 997,
          tags: [],
        },
      })),
    );
    await looked.sqlite.analyze();
    return looked;
  };
  const readOf = async (looked: LookedStore, read: () => Promise<unknown>) => {
    const { sent, answer } = await looked.watch(read);
    return { answer, plan: await queryPlanOf(looked.driver, sent[sent.length - 1]) };
  };
  const byTime = (schema: DocumentSchema) => schema.index({ createdAt: -1 }, { name: "some", where: live });
  const byScore = (schema: DocumentSchema) => schema.index({ score: 1 }, { name: "some", where: live });
  afterEach(async () => {
    for (const looked of stores.splice(0)) await looked.close();
  });

  for (const share of [0.01, 0.5, 1])
    for (const [name, declare, sort] of [
      ["the time", byTime, { createdAt: -1 }],
      ["the time, turned", byTime, { createdAt: 1 }],
      ["a field", byScore, { score: 1 }],
    ] as const)
      test(`a page in the order of ${name} is walked along it where it holds ${share * 100} % of the rows`, async () => {
        const plain = await storeWith(new DocumentSchema(), { share });
        const looked = await storeWith(schemaOf(declare), { share });
        for (const page of [{ limit: 1 }, { limit: 20 }, { limit: 3, skip: 4 }, { limit: null }])
          for (const query of [live, q.all(live, { note: null })] as DocumentQuery[]) {
            const { answer, plan } = await readOf(looked, () => looked.store.findIds(query, { ...page, sort }));
            expect([page, plan]).toEqual([page, expect.stringContaining("INDEX some")]);
            expect(answer).toEqual(await plain.store.findIds(query, { ...page, sort }));
          }
        const { answer, plan } = await readOf(looked, () =>
          looked.store.findIds(live, { limit: 9, sort, withRemoved: true }),
        );
        expect(plan).toContain("INDEX some");
        expect(answer).toEqual(await plain.store.findIds(live, { limit: 9, sort, withRemoved: true }));
      });

  for (const share of [0.01, 0.5, 1])
    test(`an update of the newest match finds it along the time where it holds ${share * 100} % of the rows`, async () => {
      const plain = await storeWith(new DocumentSchema(), { share });
      const looked = await storeWith(schemaOf(byTime), { share });
      for (let run = 0; run < 3; run++) {
        const close = (one: LookedStore) => one.store.updateOneByQuery(live, { phase: "done" });
        const { answer, plan } = await readOf(looked, () => close(looked));
        expect(plan).toMatch(/^SEARCH lookRow USING INDEX sqlite_autoindex_lookRow_1 \(id=\?\)[^]*INDEX some/);
        expect(answer).toEqual(await close(plain));
      }
      const left = await looked.store.findIds(live, { limit: null });
      expect(left).toEqual(await plain.store.findIds(live, { limit: null }));
      expect(left.length).toBeGreaterThan(0);
    });

  test("an update of the newest match is made by its id, whatever index the filter leads to beside it", async () => {
    const looked = await storeWith(
      schemaOf((schema) => byTime(schema.index({ removedAt: 1, score: 1 }))),
      { share: 0.01 },
    );
    const asked = q.all(live, { score: q.gte(0) });
    const [newest] = await looked.store.findIds(asked, { limit: 1 });
    const { plan } = await readOf(looked, () => looked.store.updateOneByQuery(asked, { phase: "done" }));
    expect(plan).toStartWith("SEARCH lookRow USING INDEX sqlite_autoindex_lookRow_1 (id=?)");
    expect(await looked.store.findIds(asked, { limit: null })).not.toContain(newest);
  });

  test("another condition that an index narrows by still leads to that index", async () => {
    const looked = await storeWith(
      schemaOf((schema) => byTime(schema).index({ removedAt: 1, room: 1 })),
      { share: 0.5 },
    );
    const asked = q.all(live, { room: "r3" });
    const { plan } = await readOf(looked, () => looked.store.findIds(asked, { limit: 20 }));
    expect(plan).toContain("lookRow_removedAt_room");
  });

  test("a table of which few rows are live is read by its live rows", async () => {
    const looked = await storeWith(schemaOf(byTime), { share: 0.5, removed: 0.9 });
    const { plan } = await readOf(looked, () => looked.store.findIds(live, { limit: 20 }));
    expect(plan).toContain("(removedAt=?)");
  });

  test("a count takes it where it holds few rows, and an index of the field alone where it holds most", async () => {
    const declare = (schema: DocumentSchema) => byTime(schema).index({ removedAt: 1, phase: 1 });
    for (const [share, index] of [
      [0.01, "INDEX some"],
      [0.95, "INDEX lookRow_removedAt_phase"],
    ] as const) {
      const looked = await storeWith(schemaOf(declare), { share });
      const { answer, plan } = await readOf(looked, () => looked.store.count(live));
      expect(plan).toContain(index);
      expect(answer).toBe((await looked.store.findIds(live, { limit: null })).length);
    }
  });

  test("a condition on `removedAt` beside the list keeps the index for a count and a page", async () => {
    const where = q.all(q.empty("removedAt"), live);
    const looked = await storeWith(
      schemaOf((schema) => schema.index({ removedAt: 1, createdAt: -1, id: -1 }, { name: "some", where })),
      { share: 0.01 },
    );
    for (const read of [() => looked.store.count(live), () => looked.store.findIds(live, { limit: 20 })])
      expect((await readOf(looked, read)).plan).toContain("INDEX some");
  });
});
