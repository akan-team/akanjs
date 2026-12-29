import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { type DocumentQuery, DocumentSchema } from "akanjs/document";
import { LookedStore, type StoredLook } from "./valueLook.fixture";

const phaseOf = (i: number) => (i % 100 === 3 ? "rare" : "done");
const rows: StoredLook[] = Array.from({ length: 3000 }, (_, i) => ({
  id: i.toString(16).padStart(24, "0"),
  createdAt: i,
  doc: { phase: phaseOf(i), room: `r${i % 20}`, score: i % 500, tags: [] },
}));
const paged = () => new DocumentSchema().index({ removedAt: 1, createdAt: -1 });
const asked = (phase: string) => ({ phase }) as DocumentQuery;

type Ask = (store: LookedStore["store"], phase: string) => Promise<unknown>;
const asks: [name: string, ask: Ask, rare: unknown, done: unknown][] = [
  ["a count", async (store, phase) => await store.count(asked(phase)), 30, 2970],
  ["a whole list", async (store, phase) => (await store.findIds(asked(phase), { limit: null })).length, 30, 2970],
  ["a page", async (store, phase) => (await store.findIds(asked(phase), { limit: 20 })).length, 20, 20],
  ["whether there is one", async (store, phase) => !!(await store.exists(asked(phase))), true, true],
  ["an update of one", async (store, phase) => await updated(store, "updateOneByQuery", phase), 1, 1],
  ["an update of all", async (store, phase) => await updated(store, "updateManyByQuery", phase), 30, 2970],
];
const updated = async (
  store: LookedStore["store"],
  way: "updateOneByQuery" | "updateManyByQuery",
  phase: string,
): Promise<number> => (await store[way](asked(phase), { note: "n" })).matchedCount;

describe("a server that goes on while a newer release adds an index for one value to its file", () => {
  let looked: LookedStore | undefined;
  afterEach(async () => {
    await looked?.close();
    looked = undefined;
  });

  const releaseBeside = async (file: string) => {
    const newer = paged().index(
      { removedAt: 1, createdAt: -1 },
      { name: "rare_first", where: { phase: "rare" } as DocumentQuery },
    );
    const other = await LookedStore.start(newer, { file });
    await other.sqlite.analyze();
    await other.close();
  };

  test.each(asks)("finds the rows of every other value: %s", async (_name, ask, rare, done) => {
    looked = await LookedStore.start(paged());
    await looked.insert(rows);
    const { store, file } = looked;
    expect([await ask(store, "rare"), await ask(store, "done")]).toEqual([rare, done]);
    await releaseBeside(file);
    const after = [await ask(store, "rare"), await ask(store, "done"), await ask(store, "rare")];
    expect(after).toEqual([rare, done, rare]);
  });

  test("lets go of the file once it is closed, whatever it had asked", async () => {
    const stopped = await LookedStore.start(paged());
    await stopped.insert(rows.slice(0, 10));
    await stopped.store.count(asked("rare"));
    await stopped.sqlite.onDestroy();
    const next = new Database(stopped.file);
    expect(next.query("PRAGMA journal_mode = DELETE").values()).toEqual([["delete"]]);
    next.close();
  });

  test("and inside a transaction, which reads by the connection it writes on", async () => {
    looked = await LookedStore.start(paged());
    await looked.insert(rows);
    const { store, file, sqlite } = looked;
    const counts = async () =>
      await sqlite.transaction(async () => [await store.count(asked("rare")), await store.count(asked("done"))]);
    expect(await counts()).toEqual([30, 2970]);
    await releaseBeside(file);
    expect([await counts(), await counts()]).toEqual([
      [30, 2970],
      [30, 2970],
    ]);
  });
});
