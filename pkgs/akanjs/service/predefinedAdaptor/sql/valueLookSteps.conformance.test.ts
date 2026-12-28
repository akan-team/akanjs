import { afterEach, describe, expect, test } from "bun:test";
import { createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { SqliteSteps } from "./sqliteSteps.fixture";
import type { SortOption } from "./types";
import { LookedStore, type StoredLook } from "./valueLook.fixture";

const q = createDocumentQueryHelper();

class Dice {
  #state: number;
  constructor(seed: number) {
    this.#state = seed * 7919;
  }
  below(count: number) {
    this.#state = (Math.imul(this.#state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((this.#state / 2 ** 32) * count);
  }
  chance(share: number) {
    return this.below(1000) < share * 1000;
  }
  one<T>(of: readonly T[]): T {
    return of[this.below(of.length)] as T;
  }
}

const rowCount = 12_000;
/** A quarter of all rows is in one room; the rows without a parent are the newest, the oldest, or any. */
const rowsOf = (dice: Dice): StoredLook[] => {
  const [share, removed, gone] = [dice.one([0.3, 0.6, 0.95]), dice.one([0, 0.3]), dice.one([0.05, 0.9])];
  const place = dice.one(["newest", "oldest", "any"]);
  const tie = dice.one([1, 1, 50]);
  const isEmpty = (idx: number) =>
    place === "any" ? dice.chance(share) : place === "newest" ? idx >= rowCount * (1 - share) : idx < rowCount * share;
  return Array.from({ length: rowCount }, (_, idx) => ({
    id: ((idx * 7919) % 1_000_003).toString(16).padStart(24, "0"),
    createdAt: Math.floor(idx / tie),
    removedAt: dice.chance(removed) ? idx : null,
    doc: {
      room: dice.chance(0.25) ? "big" : `r${dice.below(60)}`,
      phase: `p${dice.below(3)}`,
      score: (idx * 7919) % 100_003,
      tags: [`t${dice.below(50)}`],
      ...(!isEmpty(idx) && { parent: `p${idx}` }),
      ...(!dice.chance(gone) && { gone: `g${dice.below(9)}` }),
    },
  }));
};
const schemaOf = (dice: Dice) => {
  const schema = new DocumentSchema();
  const leads = ["room", "parent", ...Array.from({ length: 3 }, () => dice.one(["gone", "phase", "parent", "room"]))];
  for (const [idx, lead] of leads.entries()) {
    const way = dice.one([1, -1] as const);
    const second: SortOption = dice.chance(0.2) ? { [lead === "room" ? "phase" : "room"]: 1 } : {};
    const order = dice.one<SortOption>([{}, { createdAt: way }, { createdAt: way, id: way }, { score: 1 }]);
    const live: SortOption = dice.chance(0.65) ? { removedAt: 1 } : {};
    schema.index({ ...live, [lead]: 1, ...second, ...order }, { name: `look_${idx}` });
  }
  return dice.chance(0.6) ? schema.index({ removedAt: 1, createdAt: 1, id: 1 }) : schema;
};
const filterOf = (dice: Dice): DocumentQuery => {
  const value = () =>
    dice.one<DocumentQuery>([
      { room: "big" },
      { room: "big" },
      { room: `r${dice.below(60)}` },
      { room: q.oneOf(["big", "r3"]) },
      { room: q.ne("big") },
      { phase: "p1" },
      { score: q.between(5000, 5500) },
      { createdAt: q.gte(dice.below(rowCount)) },
      { createdAt: { gte: 10, lt: dice.below(rowCount) } },
      { tags: "t3" },
      q.any({ room: "big" }, { room: "r5" }),
      q.any({ createdAt: q.lt(String(dice.below(rowCount))) }, { score: 5 }),
      q.not({ createdAt: q.gt(String(dice.below(rowCount))) }),
    ] as DocumentQuery[]);
  const empty = () => dice.one<DocumentQuery>([q.empty("parent"), { parent: null }, q.empty("gone")]);
  const parts = [value(), empty(), ...(dice.chance(0.3) ? [value()] : []), ...(dice.chance(0.25) ? [empty()] : [])];
  return q.all(...(dice.chance(0.3) ? parts.reverse() : parts));
};

describe.skipIf(!SqliteSteps.isAvailable)("random filters with an empty field (sqlite)", () => {
  let looked: LookedStore | undefined;
  afterEach(async () => {
    await looked?.close();
  });

  test.each([2, 8, 10, 12, 13, 24])(
    "answers as without a look, and takes no more steps than that and the look (seed %i)",
    async (seed) => {
      const dice = new Dice(seed);
      looked = await LookedStore.open(schemaOf(dice), rowsOf(dice));
      const { store } = looked;
      const steps = new SqliteSteps(looked.file);
      const wrong: string[] = [];
      let shorter = 0;
      for (let count = 0; count < 200; count++) {
        const query = filterOf(dice);
        const sort = dice.one<SortOption>([undefined, { createdAt: 1 }, { createdAt: -1, id: 1 }, { score: 1 }]);
        const page = { sort, limit: dice.one([1, 20, 150, 500]), skip: dice.one([0, 0, 30]) };
        const read = dice.one<() => Promise<unknown>>([
          () => store.findIds(query, page),
          () => store.findIds(query, page),
          () => store.findIds(query, { sort }),
          () => store.insight(query),
          () => store.group(query, { by: ["phase"] }),
          () => store.latestPer(query, { by: "phase" }),
        ]);
        const now = await looked.watch(read);
        const before = await looked.plainly(read);
        if (Bun.deepEquals(now.sent, before.sent)) continue;
        const [taken, usual] = [steps.of(now.sent), steps.of(before.sent)];
        if (taken * 2 < usual) shorter++;
        if (!Bun.deepEquals(now.answer, before.answer)) wrong.push(`another answer: ${JSON.stringify(query)}`);
        if (taken > usual * 1.5 + 8000) wrong.push(`${usual} -> ${taken}: ${JSON.stringify([query, page])}`);
      }
      steps.close();
      expect(wrong).toEqual([]);
      expect(shorter).toBeGreaterThan(5);
    },
    30_000,
  );

  test("costs what it did where the index of the field tells most rows apart by their time", async () => {
    const count = 60_000;
    looked = await LookedStore.open(
      new DocumentSchema().index({ removedAt: 1, room: 1 }).index({ removedAt: 1, parent: 1, createdAt: 1 }),
      Array.from({ length: count }, (_, idx) => ({
        id: idx.toString(16).padStart(24, "0"),
        createdAt: idx,
        doc: { room: idx % 11 ? `r${idx % 25}` : "big", score: idx, ...(idx % 4 === 0 && { parent: `p${idx}` }) },
      })),
    );
    const { store, file } = looked;
    const steps = new SqliteSteps(file);
    const dearer: string[] = [];
    for (const part of [
      q.any({ createdAt: q.lt(50) }, { createdAt: q.gt(count - 50) }),
      q.not({ createdAt: q.between(50, count - 50) }),
    ]) {
      const query = q.all({ room: "big" }, q.empty("parent"), part);
      const reads: (() => Promise<unknown>)[] = [
        () => store.count(query),
        () => store.findIds(query),
        () => store.sum("score", query),
      ];
      for (const read of reads) {
        const [now, before] = [await looked.watch(read), await looked.plainly(read)];
        expect(now.answer).toEqual(before.answer);
        const [taken, usual] = [steps.of(now.sent), steps.of(before.sent)];
        if (taken > usual + 8000) dearer.push(`${usual} -> ${taken}: ${now.sent.at(-1)?.sql}`);
      }
    }
    steps.close();
    expect(dearer).toEqual([]);
  }, 30_000);
});
