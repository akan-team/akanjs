import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { Scheduler } from "../schedule.adaptor";
import { queryPlanOf, type SentQuery } from "./sentStatements.fixture";
import { SqliteStatistics } from "./SqliteStatistics";
import { SqliteSteps } from "./sqliteSteps.fixture";
import type { SortOption } from "./types";
import { LookedStore } from "./valueLook.fixture";

const q = createDocumentQueryHelper();
const rowCount = 12_000;
const waiting = q.empty("gone");
const queue = () =>
  new DocumentSchema()
    .index({ removedAt: 1, createdAt: -1 })
    .index({ createdAt: 1 }, { name: "look_queue", where: waiting });

const fill = async (looked: LookedStore) => {
  await looked.insert(
    Array.from({ length: rowCount }, (_, idx) => ({
      id: idx.toString(16).padStart(24, "0"),
      createdAt: rowCount - idx,
      doc: { room: idx % 4 ? `r${idx % 97}` : "big", phase: `p${idx % 3}`, score: (idx * 7919) % 100_003, tags: [] },
    })),
  );
  await looked.sqlite.analyze();
};
const connectionOf = (looked: LookedStore) => looked.driver.database.getConnection();
const statisticsOf = async (looked: LookedStore) =>
  await connectionOf(looked)
    .prepare(`SELECT "idx", "stat" FROM "sqlite_stat1" ORDER BY "idx"`)
    .all<{ idx: string; stat: string }>();
const workOff = async (looked: LookedStore, left: number, are: "newest" | "oldest" = "oldest") =>
  await connectionOf(looked).execute(
    `UPDATE "lookRow" SET "_doc" = json_set("_doc", '$.gone', 'g') WHERE "createdAt" ${are === "oldest" ? `> ${left}` : `<= ${rowCount - left}`}`,
  );
const refill = async (looked: LookedStore) =>
  await connectionOf(looked).execute(`UPDATE "lookRow" SET "_doc" = json_remove("_doc", '$.gone')`);

describe("an index with a condition that emptied since it was counted (sqlite)", () => {
  const servers: LookedStore[] = [];
  const start = async (schema: DocumentSchema, file?: string) => {
    const registered = spyOn(Scheduler.prototype, "registerInterval");
    const looked = await LookedStore.start(schema, { file });
    const look = registered.mock.calls.find(([key]) => key === SqliteStatistics.intervalKey)?.[2];
    registered.mockRestore();
    servers.push(looked);
    if (!look) throw new Error("no look is registered");
    return { looked, look };
  };
  afterEach(async () => {
    for (const looked of servers.splice(0).reverse()) await looked.close();
  });

  //? The newest was written first, so an order that rises tells the index from the table. EXPLAIN would open a connection
  //? of its own, and that one has the statistics before the one the server reads on.
  const readsTheQueue = async (looked: LookedStore) => {
    const rows = await connectionOf(looked)
      .prepare(`SELECT "createdAt" AS "at" FROM "lookRow" WHERE json_extract("_doc", '$.gone') IS NULL`)
      .all<{ at: number }>();
    return (rows[0]?.at ?? 0) < (rows.at(-1)?.at ?? 0);
  };

  test("its rows are counted in it within a minute, by the server beside too, until it fills again", async () => {
    const { looked, look } = await start(queue());
    await fill(looked);
    const beside = await start(queue(), looked.file);
    const both = [looked, beside.looked];
    const planOf = async () => {
      const { sent } = await looked.watch(() => looked.store.count(waiting));
      return await queryPlanOf(looked.driver, sent[0] as SentQuery);
    };
    const counted = await statisticsOf(looked);
    await workOff(looked, 30);
    expect(await planOf()).toBe("SCAN lookRow");
    for (const server of both) expect(await readsTheQueue(server)).toBe(false);

    await look();
    await beside.look();
    const emptied = await statisticsOf(looked);
    expect(emptied).toEqual(
      counted.map(({ idx, stat }) => ({ idx, stat: idx === "look_queue" ? "6000 1 counted=12000,1" : stat })),
    );
    expect(await planOf()).toMatch(/^SCAN lookRow USING (COVERING )?INDEX look_queue$/);
    for (const server of both) expect(await readsTheQueue(server)).toBe(true);
    for (const { store } of both) expect(await store.count(waiting)).toBe(30);
    await look();
    await beside.look();
    expect(await statisticsOf(looked)).toEqual(emptied);

    await refill(looked);
    await beside.look();
    await look();
    expect(await statisticsOf(looked)).toEqual(counted);
    for (const server of both) expect(await readsTheQueue(server)).toBe(false);
  });

  test("a table that is empty yet, of whose index nothing was counted, is left as it is", async () => {
    const { looked, look } = await start(queue().index({ removedAt: 1, createdAt: 1 }, { where: waiting }));
    const told = await statisticsOf(looked);
    const version = async () => await connectionOf(looked).prepare("PRAGMA schema_version").get();
    const before = await version();
    expect(told.some(({ stat }) => stat.endsWith(" assumed"))).toBe(true);
    await look();
    expect([await statisticsOf(looked), await version()]).toEqual([told, before]);
  });

  test("two servers that see it at once tell of it once, and one dropped meanwhile keeps no other from it", async () => {
    const schema = () => queue().index({ removedAt: 1, createdAt: 1 }, { name: "look_live", where: waiting });
    const { looked, look } = await start(schema());
    await fill(looked);
    const beside = await start(schema(), looked.file);
    await workOff(looked, 30);
    await Promise.all([look(), beside.look()]);
    const told = await statisticsOf(looked);
    expect(told.filter(({ stat }) => / counted=12000,[\d,]+( share=100)?$/.test(stat))).toHaveLength(2);

    await refill(looked);
    const fullOf = SqliteStatistics.prototype.fullOf;
    const found = spyOn(SqliteStatistics.prototype, "fullOf").mockImplementation(function (this: SqliteStatistics, db) {
      const full = fullOf.call(this, db);
      db.run(`DROP INDEX "look_queue"`);
      return full;
    });
    await look();
    found.mockRestore();
    const left = (await statisticsOf(looked)).filter(({ idx }) => ["look_queue", "look_live"].includes(idx));
    expect(left).toEqual([{ idx: "look_live", stat: expect.stringMatching(/^12000 \d+ 1 share=100$/) }]);
  });

  test.skipIf(!SqliteSteps.isAvailable)(
    "no read takes more steps for it, and those that went through the table fewer",
    async () => {
      const rooms: DocumentQuery[] = [{ room: "big" }, { room: "r5" }, { room: q.oneOf(["r5", "r6"]) }];
      const others: DocumentQuery[] = [{ phase: "p1" }, { createdAt: q.lt(200) }, { score: q.between(5000, 5500) }, {}];
      const sorts: SortOption[] = [{ createdAt: 1 }, { createdAt: -1 }, { score: 1 }, { score: -1, createdAt: -1 }];
      const wrong: string[] = [];
      let shorter = 0;
      let copies = 0;
      for (const [live, are] of [
        [{}, "oldest"],
        [{ removedAt: 1 }, "newest"],
      ] as const) {
        const schema = new DocumentSchema()
          .index({ removedAt: 1, createdAt: -1 })
          .index({ removedAt: 1, score: -1, createdAt: -1 })
          .index({ removedAt: 1, phase: 1 })
          .index({ removedAt: 1, room: 1, createdAt: 1 })
          .index({ ...live, createdAt: 1 }, { name: "look_queue", where: waiting })
          .index({ ...live, room: 1 }, { name: "look_rooms", where: waiting });
        const { looked, look } = await start(schema);
        const { store } = looked;
        await fill(looked);
        await workOff(looked, 300, are);
        const reads = [...rooms, ...others].flatMap((part) => {
          const query = q.all(waiting, part);
          return [
            () => store.count(query),
            () => store.insight(query),
            () => store.group(query, { by: ["phase"] }),
            () => store.latestPer(query, { by: "phase" }),
            ...sorts.flatMap((sort) => [
              () => store.findIds(query, { sort, limit: 20 }),
              () => store.findIds(query, { sort }),
            ]),
          ];
        });
        const costs = async () => {
          //? A copy: on Linux this is another SQLite than the server's, and its close would delete the log of the server.
          const copy = `${looked.file}.${copies++}`;
          await connectionOf(looked).execute(`VACUUM INTO '${copy}'`);
          const steps = new SqliteSteps(copy);
          const taken: { steps: number; answer: unknown; sql: string }[] = [];
          for (const read of reads) {
            const { sent, answer } = await looked.watch<unknown>(read);
            taken.push({ steps: steps.of(sent), answer, sql: sent.map(({ sql }) => sql).join("; ") });
          }
          steps.close();
          return taken;
        };
        const before = await costs();
        await look();
        for (const [idx, now] of (await costs()).entries()) {
          const was = before[idx] as typeof now;
          if (!Bun.deepEquals(now.answer, was.answer)) wrong.push(`another answer: ${now.sql}`);
          if (now.steps > was.steps) wrong.push(`${was.steps} -> ${now.steps}: ${now.sql}`);
          if (now.steps * 10 < was.steps) shorter++;
        }
      }
      expect(wrong).toEqual([]);
      expect(shorter).toBeGreaterThan(3);
    },
  );
});
