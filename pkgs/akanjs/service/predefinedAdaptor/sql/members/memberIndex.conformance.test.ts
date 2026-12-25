import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createDocumentQueryHelper, type DocumentQuery, documentUpdateHelper } from "akanjs/document";
import {
  ConformanceEnv,
  type SqlDriver,
  type SqlDriverKind,
  type SqlDriverOptions,
} from "../../../../test/conformance";
import { PLANNED_PER_RUN } from "../driver/postgres";
import { queryPlanOf, sentQueries } from "../sentStatements.fixture";
import { SqlDocumentStore } from "../SqlDocumentStore";
import type { FindManyOptions, TransferRow } from "../types";
import { heldConstant, heldDatabase, heldSchema } from "./memberModel.fixture";
import { MemberReads } from "./MemberReads";

const q = createDocumentQueryHelper();
const u = documentUpdateHelper;

class Dice {
  #state: number;
  constructor(seed: number) {
    this.#state = seed;
  }
  upTo(end: number) {
    this.#state = (Math.imul(this.#state, 1664525) + 1013904223) >>> 0;
    return Math.floor((this.#state / 2 ** 32) * end);
  }
  of<T>(items: readonly T[]): T {
    return items[this.upTo(items.length)] as T;
  }
  some<T>(items: readonly T[], most: number): T[] {
    return Array.from({ length: this.upTo(most + 1) }, () => this.of(items));
  }
}

const long = `${"가".repeat(300)}`;
const members = ["m1", "m2", "m3", "m4", "all", "none-holds-it"];
const tags = [
  "",
  "a",
  "A",
  "é",
  "e\u0301",
  "가나",
  "😀",
  "'",
  '"',
  "\\",
  "%",
  "1",
  "true",
  "null",
  "[]",
  long,
  `${long}x`,
  `${long}y`,
];
const nums = [0, 1, 2, -1, 1.5, 1e21, 2 ** 53, 0.1];
const orgs = ["o1", "o2", "o3"];
const statuses = ["open", "done", "stuck"];
const titles = ["", " ", "a", "B", "b", "가", undefined, null];

const describeDriver = (kind: SqlDriverKind, storage: string, options: SqlDriverOptions = {}) =>
  describe(`an index on a list field (${kind}, ${storage})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind, options);
      store = new SqlDocumentStore(driver.database, heldConstant, heldDatabase, heldSchema(), driver.dialect);
      await store.ensure();
    });
    afterAll(async () => {
      await driver?.close();
    });

    const plainly = async <T>(run: () => Promise<T>) => {
      const spies = [
        spyOn(MemberReads.prototype, "list").mockResolvedValue(null),
        spyOn(MemberReads.prototype, "matches").mockResolvedValue(null),
      ];
      try {
        return await run();
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    };
    const docOf = (dice: Dice) => {
      const title = dice.of(titles);
      return {
        org: dice.of(orgs),
        owner: dice.of(members),
        members: [...dice.some(members.slice(0, 4), 5), ...(dice.upTo(3) ? ["all"] : [])],
        tags: dice.some(tags, 6),
        nums: dice.some(nums, 3),
        parts: [],
        status: dice.of(statuses),
        ...(title === undefined ? {} : { title }),
        ...(dice.upTo(3) ? { rank: dice.upTo(8) } : {}),
      };
    };
    let made = 0;
    const rowOf = (dice: Dice): TransferRow => ({
      id: `${dice.upTo(36 ** 4).toString(36)}-${made++}`,
      createdAt: dice.upTo(60),
      updatedAt: dice.upTo(60),
      removedAt: dice.upTo(6) ? null : dice.upTo(60),
      _doc: docOf(dice),
    });
    const strange = [null, undefined, [], [null], [null, "a", null], 5, [true, 1, "1"], [false, 0], ["a", "a", 1, 1.0]];

    const conditionOf = (dice: Dice, depth = 0): DocumentQuery => {
      switch (dice.upTo(depth < 2 ? 17 : 13)) {
        case 0:
        case 1:
          return { members: dice.of(members) };
        case 2:
          return { tags: q.has(dice.of(tags)) };
        case 3:
          return { nums: q.has(dice.of(nums)) };
        case 4:
          return { tags: q.oneOf(dice.some(tags, 3)) };
        case 5:
          return { members: q.oneOf([dice.of(members), dice.of(members)]) };
        case 6:
          return { org: dice.of(orgs) };
        case 7:
          return { status: dice.of([...statuses, "open", "open"]) };
        case 8:
          return { status: q.oneOf([dice.of(statuses), dice.of(statuses)]) };
        case 9:
          return { createdAt: dice.of([q.gt, q.gte, q.lt, q.lte])(dice.upTo(60)) };
        case 10:
          return dice.of<DocumentQuery>([
            { rank: q.between(2, 5) },
            { rank: q.lt(4) },
            q.empty("rank"),
            { rank: 3 },
            { rank: q.oneOf([3, null]) },
            { title: q.oneOf([null]) },
            { title: q.notOneOf(["b", null]) },
            { title: q.lte("b") },
            { title: "" },
            { title: null },
          ]);
        case 11:
          return { owner: dice.of(members) };
        case 12:
          return dice.of<DocumentQuery>([
            { tags: null },
            q.empty("members"),
            { members: q.notOneOf(["m1", "m2"]) },
            { tags: q.has(null) },
            { tags: q.oneOf(["a", null]) },
            { nums: q.notOneOf([1, null]) },
            { nums: q.has(true) },
            { nums: q.has("1") },
            { id: q.gt("h") },
            { tags: q.has(`a\0b`) },
          ]);
        case 13:
        case 14:
          return q.any(...Array.from({ length: 1 + dice.upTo(3) }, () => conditionOf(dice, depth + 1)));
        case 15:
          return q.not(conditionOf(dice, depth + 1));
        default:
          return q.all(conditionOf(dice, depth + 1), conditionOf(dice, depth + 1));
      }
    };
    const sorts: FindManyOptions["sort"][] = [
      null,
      { createdAt: -1 },
      { createdAt: 1 },
      { createdAt: -1, id: -1 },
      { createdAt: -1, id: 1 },
      { rank: 1 },
      { rank: -1 },
      { title: 1 },
      { title: -1 },
      { updatedAt: -1 },
      { status: 1, createdAt: 1 },
      { id: 1 },
    ];
    const expectSame = async (dice: Dice, times: number) => {
      const used = { list: 0, matches: 0 };
      for (let at = 0; at < times; at++) {
        const query = q.all(...Array.from({ length: 1 + dice.upTo(3) }, () => conditionOf(dice)));
        const limit = dice.of([1, 5, 20, 200, 0]);
        const page = { sort: dice.of(sorts), skip: limit && dice.of([0, 0, 3, 40]), limit };
        const read = async () => ({
          ids: await store.findIds(query, page),
          light: (await store.find(query, { ...page, select: { org: true } })).map(({ id }) => String(id)),
          exists: await store.exists(query),
          removedToo: await store.findIds(query, { ...page, withRemoved: true }),
          count: await store.count(query),
          insight: await store.insight(query),
          sum: await store.sum("rank", query),
          groups: await store.group(query, { by: ["status"], sum: ["rank"] } as never),
        });
        const spies = [spyOn(MemberReads.prototype, "list"), spyOn(MemberReads.prototype, "matches")];
        const found = await read();
        for (const [idx, name] of (["list", "matches"] as const).entries())
          for (const { value } of spies[idx]?.mock.results ?? []) if (await value) used[name]++;
        for (const spy of spies) spy.mockRestore();
        expect({ query, page, ...found }).toEqual({ query, page, ...(await plainly(read)) });
      }
      return used;
    };

    for (const seed of [11, 22, 33, 44])
      test(`answers what the plain filter answers, whatever was written (${seed})`, async () => {
        const dice = new Dice(seed);
        const rows = Array.from({ length: 300 }, () => rowOf(dice));
        await store.importRows(rows);
        const used = await expectSame(dice, 40);
        expect([used.list > 10, used.matches > 10]).toEqual([true, true]);
        const client = driver.database.getConnection();
        const cast = kind === "postgres" ? "?::text::jsonb" : "?";
        for (let round = 0; round < 6; round++) {
          for (let at = 0; at < 25; at++) {
            const { id } = dice.of(rows);
            const listed = { withRemoved: !!dice.upTo(2) };
            switch (dice.upTo(9)) {
              case 0:
                await store.create(docOf(dice));
                break;
              case 1:
                await store.updateManyByQuery({ members: dice.of(members) }, { rank: dice.upTo(8) });
                break;
              case 2:
                await store.updateOneByQuery({ id }, { members: dice.of([u.push, u.pull, u.addToSet])("m2") }, listed);
                break;
              case 3:
                await store.updateOneByQuery({ id }, { tags: dice.some(tags, 6), status: dice.of(statuses) }, listed);
                break;
              case 4:
                await store.updateOneByQuery({ id }, { removedAt: dice.of([null, 5]) } as never, { withRemoved: true });
                break;
              case 5: {
                const doc = {
                  ...docOf(dice),
                  tags: dice.of(strange),
                  members: dice.of(strange),
                  nums: dice.of(strange),
                };
                await client
                  .prepare(`UPDATE "heldRow" SET "_doc" = ${cast}, "createdAt" = ? WHERE "id" = ?`)
                  .run(JSON.stringify(doc), dice.upTo(60), id);
                break;
              }
              case 6:
                await client.prepare(`DELETE FROM "heldRow" WHERE "id" = ?`).run(id);
                break;
              case 7:
                await store.importRows([{ ...rowOf(dice), id }]);
                break;
              case 8:
                await store.removeOneByQuery({ members: dice.of(members), status: "stuck" });
                break;
            }
          }
          await expectSame(dice, 12);
        }
      }, 120_000);

    test("a write by an element reaches the rows the plain filter names, and no others", async () => {
      const held = { members: "m1", status: "open" };
      const [matched, others] = [await plainly(async () => await store.findIds(held)), await store.count({ rank: 77 })];
      expect(others).toBe(0);
      const { modifiedCount } = await store.updateManyByQuery(held, { rank: 77 });
      expect(modifiedCount).toBe(matched.length);
      expect((await store.findIds({ rank: 77 })).toSorted()).toEqual(matched.toSorted());
      const newest = await plainly(async () => await store.findId(held));
      await store.updateOneByQuery(held, { members: u.pull("m1"), rank: 78 });
      expect(await store.findIds({ rank: 78 })).toEqual([newest ?? ""]);
      expect(await store.findIds(held)).not.toContain(newest ?? "");
      const removed = await store.removeManyByQuery(held);
      expect([removed.modifiedCount, await store.count(held), await store.exists(held)]).toEqual([
        matched.length - 1,
        0,
        null,
      ]);
    });

    test("a rolled back write leaves the index as it was", async () => {
      const query = { members: "m9" };
      await driver.database
        .transaction(async () => {
          await store.create({ ...docOf(new Dice(5)), members: ["m9"] });
          expect(await store.count(query)).toBe(1);
          throw new Error("undo");
        })
        .catch(() => undefined);
      expect([await store.count(query), await store.findIds(query, { limit: 5 })]).toEqual([0, []]);
    });

    if (storage !== "memory")
      test("a page of an element most rows hold comes off the index of the sort", async () => {
        const many = Array.from({ length: 1500 }, (_, idx) => ({
          ...rowOf(new Dice(idx)),
          createdAt: 1000 + idx,
          removedAt: null,
        }));
        await store.importRows(many.map((row) => ({ ...row, _doc: { ...(row._doc as object), tags: ["most"] } })));
        if (kind === "postgres") await driver.database.getConnection().execute("ANALYZE");
        const sent = await sentQueries(driver, async () => await store.findIds({ tags: "most" }, { limit: 20 }));
        const plan = await queryPlanOf(driver, sent.at(-1) ?? { sql: "", params: [] });
        expect(plan).toContain("heldRow_removedAt_createdAt");
        expect(plan).not.toMatch(/-> +Sort |B-TREE FOR ORDER BY/);
        expect(await store.findIds({ tags: "most" }, { limit: 20 })).toEqual(
          many
            .slice(-20)
            .toReversed()
            .map(({ id }) => id),
        );
      });

    if (kind === "postgres")
      test("a statement is planned for the element it asks, not for the ones asked before", async () => {
        const sent = await sentQueries(driver, async () => {
          await store.findIds({ tags: "most", rank: -5 }, { limit: 20 });
          await store.updateManyByQuery({ tags: "most", rank: -5 }, { title: "none" });
        });
        const reads = sent.filter(({ sql }) => sql.includes(`"id" IN (`));
        expect(reads.length).toBeGreaterThan(0);
        expect(reads.filter(({ sql }) => !sql.includes(PLANNED_PER_RUN))).toEqual([]);
      });

    if (storage !== "memory")
      test("a page in the order of the index, and a count, read the index alone", async () => {
        const planOf = async (run: () => Promise<unknown>) => {
          const sent = await sentQueries(driver, run);
          expect(sent.length).toBe(1);
          return await queryPlanOf(driver, sent[0] ?? { sql: "", params: [] });
        };
        const page = await planOf(async () => await store.findIds({ members: "all" }, { limit: 20 }));
        const counted = await planOf(async () => await store.count({ members: "all" }));
        const either = await planOf(
          async () => await store.findIds(q.any({ owner: "m1" }, { members: "m2" }), { limit: 20 }),
        );
        for (const plan of [page, counted, either]) {
          expect(plan).toContain("_has_heldRow_members");
          expect(plan).not.toMatch(/SCAN heldRow|Seq Scan|removedAt=\?\)$/m);
        }
        expect(counted).not.toMatch(/SEARCH heldRow|on "?heldRow/);
        if (kind === "sqlite")
          expect(page).toMatch(/SEARCH _has_heldRow_members_createdAt_\w+ USING PRIMARY KEY \(_v=\?\)/);
      });
  });

describeDriver("sqlite", "stored");
describeDriver("sqlite", "memory", { memory: true });
if (ConformanceEnv.has("an index on a list field", "postgres")) describeDriver("postgres", "stored");
