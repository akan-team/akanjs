import { afterEach, describe, expect, test } from "bun:test";
import { type DocumentQuery, DocumentSchema } from "akanjs/document";
import { queryPlanOf } from "./sentStatements.fixture";
import { LookedStore } from "./valueLook.fixture";

const rowCount = 20_000;
const undone = { room: "busy", phase: "open" } as DocumentQuery;
const rows = Array.from({ length: rowCount }, (_, idx) => ({
  id: idx.toString(16).padStart(24, "0"),
  createdAt: idx,
  doc: { room: idx % 2 ? "busy" : `r${idx}`, phase: idx % 3 ? "open" : "done", score: idx, tags: [] },
}));

describe("an update of the newest match (sqlite)", () => {
  const stores: LookedStore[] = [];
  const open = async (schema: DocumentSchema) => {
    const looked = await LookedStore.open(schema, rows);
    stores.push(looked);
    return looked;
  };
  afterEach(async () => {
    for (const looked of stores.splice(0)) await looked.close();
  });

  test("is made by its id, whatever index the filter leads to beside it", async () => {
    const looked = await open(new DocumentSchema().index({ removedAt: 1, room: 1, createdAt: -1 }));
    const { sent } = await looked.watch(() => looked.store.updateOneByQuery(undone, { phase: "done" }));
    const plan = await queryPlanOf(looked.driver, sent[sent.length - 1]);
    expect(plan).toStartWith("SEARCH lookRow USING INDEX sqlite_autoindex_lookRow_1 (id=?)");
  });

  test("changes the newest, one after the other", async () => {
    const looked = await open(new DocumentSchema().index({ removedAt: 1, room: 1 }));
    const matches = rows.filter(({ doc }) => doc.room === "busy" && doc.phase === "open").map(({ id }) => id);
    for (let run = 1; run <= 3; run++) {
      expect(await looked.store.updateOneByQuery(undone, { phase: "done" })).toMatchObject({ matchedCount: 1 });
      expect(await looked.store.findIds(undone, { limit: 5 })).toEqual(matches.slice(-run - 5, -run).reverse());
    }
  });
});
