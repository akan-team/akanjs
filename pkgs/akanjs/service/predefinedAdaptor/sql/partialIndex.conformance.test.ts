import { afterEach, describe, expect, test } from "bun:test";
import { createDocumentQueryHelper, DocumentSchema } from "akanjs/document";
import { queryPlanOf } from "./sentStatements.fixture";
import { LookedStore } from "./valueLook.fixture";

const q = createDocumentQueryHelper();
const rowCount = 6_000;
const live = { phase: q.notOneOf(["done", "gone"]) };

interface Filled {
  share: number;
  removed?: number;
}

describe("beside an index of part of the rows (sqlite)", () => {
  const stores: LookedStore[] = [];
  const schemaOf = (declare: (schema: DocumentSchema) => DocumentSchema) =>
    declare(new DocumentSchema().index({ removedAt: 1, createdAt: -1 }));
  /** The oldest `share` of the rows meets the filter. */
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
  afterEach(async () => {
    for (const looked of stores.splice(0)) await looked.close();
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

  test("an update of the newest match closes the newest, one after the other", async () => {
    const plain = await storeWith(new DocumentSchema(), { share: 0.5 });
    const looked = await storeWith(schemaOf(byTime), { share: 0.5 });
    const close = ({ store }: LookedStore) => store.updateOneByQuery(live, { phase: "done" });
    for (let run = 0; run < 3; run++) expect(await close(looked)).toEqual(await close(plain));
    const left = await looked.store.findIds(live, { limit: null });
    expect(left).toEqual(await plain.store.findIds(live, { limit: null }));
    expect(left.length).toBeGreaterThan(0);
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
