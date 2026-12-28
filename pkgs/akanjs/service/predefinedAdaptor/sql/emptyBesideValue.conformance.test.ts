import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentQueryHelper,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { sqliteSince } from "../../../test/sqliteSince";
import { Scheduler } from "../schedule.adaptor";
import { firstSent, queryPlanOf } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { SqliteDatabase } from "./SqliteDatabase";
import { SqliteStatistics } from "./SqliteStatistics";

const q = createDocumentQueryHelper();

class VoidInput extends via((f) => ({
  room: f(ID),
  phase: f(String),
  parent: f(ID).optional(),
  assignee: f(ID).optional(),
  gone: f(String).optional(),
  mark: f(String).optional(),
  kind: f(String),
  score: f(Int),
  note: f(String),
})) {}
class VoidObject extends via(VoidInput, () => ({})) {}
class VoidLight extends via(VoidObject, ["room"] as const, () => ({})) {}
class VoidFull extends via(VoidObject, VoidLight, () => ({})) {}
class VoidInsight extends via(VoidFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
  done: f(Int, { default: 0, accumulate: { phase: "done" } }),
})) {}
const constant = ConstantRegistry.buildModel("voidRow", VoidInput, VoidObject, VoidFull, VoidLight, VoidInsight, {
  VoidInput,
  VoidObject,
  VoidFull,
  VoidLight,
  VoidInsight,
});
class VoidFilter extends from(VoidFull, () => ({ query: {}, sort: {} })) {}
class VoidDoc extends by(VoidFull) {}
class VoidModel extends into(VoidDoc, VoidFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "voidRow",
  VoidInput as unknown as DatabaseCls<InstanceType<typeof VoidInput>>,
  VoidDoc,
  VoidModel,
  VoidObject,
  VoidInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  VoidFilter,
);

const at = { createdAt: 1, id: 1 } as const;
const byRoom = () => new DocumentSchema().index({ removedAt: 1, room: 1, ...at });
const byBoth = () => byRoom().index({ removedAt: 1, parent: 1, ...at });
const byEach = () =>
  byBoth()
    .index({ removedAt: 1, ...at })
    .index({ removedAt: 1, phase: 1, ...at })
    .index({ removedAt: 1, assignee: 1, ...at })
    .index({ removedAt: 1, gone: 1, ...at });

const rowCount = 6000;
/** 30 rows to a room, a parent and a mark in three of a hundred; an assignee is missing from one of a hundred. */
const rowOf = (idx: number) => ({
  room: `r${idx % 200}`,
  phase: idx % 5 < 3 ? "open" : "done",
  kind: `k${idx % 7}`,
  score: (idx * 7919) % 1009,
  note: `n${idx}`,
  ...((idx * 13) % 100 < 3 && { parent: `p${idx % 900}` }),
  ...((idx * 29) % 100 >= 1 && { assignee: `a${idx % 40}` }),
  ...(idx % 1000 === 0 && { gone: "g" }),
  ...((idx * 17) % 100 < 3 && { mark: `m${idx % 700}` }),
});
const isRemoved = (idx: number) => idx % 40 === 39;
const idOf = (idx: number) => idx.toString(16).padStart(24, "0");

const bootOn = async (driver: SqlDriver, schema: DocumentSchema) => {
  const store = new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect);
  await store.ensure();
  return store;
};
const fill = async (driver: SqlDriver, rows = rowCount) => {
  const batch = Math.min(500, rows);
  const values = new Array(batch).fill("(?, ?, ?, ?, ?)").join(", ");
  await driver.database.transaction(async () => {
    const insert = driver.database
      .getConnection()
      .prepare(`INSERT INTO "voidRow" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES ${values}`);
    for (let first = 0; first < rows; first += batch)
      await insert.run(
        ...Array.from({ length: batch }, (_, step) => first + step).flatMap((idx) => [
          idOf(idx),
          idx,
          idx,
          isRemoved(idx) ? idx : null,
          JSON.stringify(rowOf(idx)),
        ]),
      );
  });
};
const count = async (driver: SqlDriver) => {
  if (driver.kind === "sqlite") await (driver.database as SqliteDatabase).analyze();
  else await driver.database.getConnection().execute(`ANALYZE "voidRow"`);
};
const openFilled = async (kind: SqlDriverKind, schema: DocumentSchema) => {
  const driver = await ConformanceEnv.openSqlDriver(kind);
  const store = await bootOn(driver, schema);
  await fill(driver);
  await count(driver);
  return { driver, store };
};

/** The declared indexes `run` reads, by their columns behind `removedAt`, a list's short looks ahead aside. */
const readBy = async (driver: SqlDriver, run: () => Promise<unknown>) => {
  const sent = (await firstSent(driver, run)).at(-1);
  if (!sent) throw new Error("nothing was sent");
  const plan = await queryPlanOf(driver, sent);
  return [...new Set(plan.match(/(?<!autoindex_)voidRow_(?!pkey|\d+\b)\w+/g) ?? [])]
    .map((name) => name.replace(/^voidRow_(?:removedAt_)?/, "").replace(/_?createdAt(?:_id)?$/, ""))
    .sort();
};
const page = { limit: 20 };
const readsOf = (store: SqlDocumentStore, query: DocumentQuery): [name: string, run: () => Promise<unknown>][] => [
  ["a page", () => store.find(query, page)],
  ["a further page", () => store.find(query, { ...page, skip: 5 })],
  ["a page in another order", () => store.find(query, { ...page, sort: { score: -1 } })],
  ["every match", () => store.find(query)],
  ["a count", () => store.count(query)],
  ["a sum", () => store.sum("score", query)],
  ["an insight", () => store.insight(query)],
  ["groups", () => store.group(query, { by: ["kind"] })],
  ["the latest of each", () => store.latestPer(query, { by: "kind" })],
  ["an update of one", () => store.updateOneByQuery(query, { note: "x" })],
  ["an update", () => store.updateManyByQuery(query, { note: "x" })],
  ["a removal", () => store.removeManyByQuery(query)],
];

for (const kind of ConformanceEnv.sqlDrivers("emptyFields"))
  describe(`a value beside a field that most rows leave empty (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;

    beforeAll(async () => {
      ({ driver, store } = await openFilled(kind, byBoth()));
    });
    afterAll(async () => {
      await driver?.close();
    });

    test.each<[name: string, query: (room: string) => DocumentQuery]>([
      ["empty", (room) => q.all({ room }, q.empty("parent"))],
      ["null", (room) => ({ room, parent: q.eq(null) })],
      ["missing", (room) => q.all({ room }, q.missing("parent"))],
      ["empty in an any", (room) => q.all({ room }, q.any(q.empty("parent"), { parent: "p77" }))],
      [
        "empty in an any of some",
        (room) => q.all({ room }, q.any(q.all({ kind: "k1" }, q.empty("parent")), { parent: "p77" })),
      ],
    ])("%s: every read and every write goes by the value", async (name, queryOf) => {
      const query = queryOf(`r${name.length}`);
      for (const [read, run] of readsOf(store, query))
        expect([read, await readBy(driver, run)]).toEqual([read, ["room"]]);
      expect(await store.count(query)).toBe(0);
    });

    test("the answers are those of the filter", async () => {
      type Row = ReturnType<typeof rowOf> & { parent?: string; assignee?: string; gone?: string };
      const filters: [DocumentQuery, (row: Row) => boolean][] = [
        [q.empty("parent"), (row) => !row.parent],
        [q.eq(null) && { assignee: q.eq(null) }, (row) => !row.assignee],
        [{ room: q.oneOf(["r51", "r52"]) }, ({ room }) => room === "r51" || room === "r52"],
        [{ room: "r51" }, ({ room }) => room === "r51"],
        [{ phase: "open" }, ({ phase }) => phase === "open"],
        [q.any(q.empty("parent"), { parent: "p77" }), ({ parent }) => !parent || parent === "p77"],
        [q.any({ room: "r60" }, q.empty("gone")), ({ room, gone }) => room === "r60" || !gone],
        [q.not(q.empty("assignee")), ({ assignee }) => !!assignee],
      ];
      const rows = Array.from({ length: rowCount }, (_, idx) => ({ idx, row: rowOf(idx) as Row })).filter(
        ({ idx }) => !isRemoved(idx) && idx % 200 > 50,
      );
      for (const [first, isFirst] of filters)
        for (const [second, isSecond] of filters) {
          const query = q.all(first, second, { createdAt: q.gte(0) }, { room: q.ne("r0") });
          const expected = rows.filter(({ row }) => isFirst(row) && isSecond(row)).map(({ idx }) => idOf(idx));
          const beyond = q.all(query, { room: q.notOneOf(Array.from({ length: 51 }, (_, idx) => `r${idx}`)) });
          expect(await store.count(beyond)).toBe(expected.length);
          const listed = await store.find(beyond, page);
          expect(listed.map(({ id }) => id)).toEqual(expected.toReversed().slice(0, 20));
        }
    });
  });

describe("the index a filter with an empty field is read by (sqlite)", () => {
  let driver: SqlDriver;
  const openWith = async (schema: DocumentSchema) => {
    const opened = await openFilled("sqlite", schema);
    driver = opened.driver;
    return opened.store;
  };
  /** Beside `openWith`, the look a server takes every minute. */
  const openWatched = async (schema: DocumentSchema) => {
    const registered = spyOn(Scheduler.prototype, "registerInterval");
    const store = await openWith(schema);
    const look = registered.mock.calls.find(([key]) => key === SqliteStatistics.intervalKey)?.[2];
    registered.mockRestore();
    if (!look) throw new Error("no look is registered");
    return { store, look };
  };
  const statisticsOf = async () =>
    await driver.database
      .getConnection()
      .prepare(`SELECT "idx", "stat" FROM "sqlite_stat1" WHERE "tbl" = 'voidRow' ORDER BY "idx"`)
      .all<{ idx: string; stat: string }>();
  const inRoom = q.all({ room: "r7" }, q.empty("parent"));

  afterEach(async () => {
    await driver?.close();
  });

  test("a field that is seldom empty keeps its own", async () => {
    const store = await openWith(byEach());
    const unassigned = q.all({ phase: "open" }, q.empty("assignee"));
    for (const [read, run] of readsOf(store, unassigned))
      expect([read, await readBy(driver, run)]).toEqual([read, ["assignee"]]);
  });

  test("one that holds the value and the empty field answers both", async () => {
    const both = await openWith(byBoth().index({ removedAt: 1, room: 1, parent: 1, ...at }));
    for (const [read, run] of readsOf(both, inRoom))
      expect([read, await readBy(driver, run)]).toEqual([read, ["room_parent"]]);
    await driver.close();

    const turned = await openWith(byBoth().index({ removedAt: 1, parent: 1, room: 1, ...at }));
    for (const [read, run] of readsOf(turned, inRoom))
      expect([read, await readBy(driver, run)]).toEqual([read, ["parent_room"]]);
  });

  test("one of the rows that leave the field empty is still taken for them", async () => {
    const open = { phase: "open" };
    const store = await openWith(
      new DocumentSchema()
        .index({ removedAt: 1, parent: 1, ...at })
        .index({ removedAt: 1, phase: 1, kind: 1, ...at }, { name: "voidRow_unassigned", where: q.empty("assignee") }),
    );
    const unassigned = q.all(open, { kind: "k3" }, q.empty("assignee"));
    expect(await readBy(driver, () => store.find(unassigned, page))).toEqual(["unassigned"]);
    expect(await readBy(driver, () => store.count(unassigned))).toEqual(["unassigned"]);
    const top = q.all(unassigned, q.empty("parent"));
    expect(await readBy(driver, () => store.find(top, page))).toEqual(["unassigned"]);
    expect(await readBy(driver, () => store.count(top))).toEqual(["unassigned"]);
  });

  test("a list of values beside it is read by the values, whatever else holds them", async () => {
    const rooms = { room: q.oneOf(["r7", "r8", "r9"]) };
    const partial = byEach().index({ removedAt: 1, room: 1, ...at }, { name: "voidRow_top", where: q.empty("parent") });
    for (const schema of [byBoth(), byEach(), partial]) {
      const store = await openWith(schema);
      for (const query of [
        q.all(rooms, q.empty("parent")),
        q.all(rooms, q.missing("parent"), q.empty("gone")),
        q.all(rooms, q.any(q.empty("parent"), { parent: "p77" })),
      ])
        for (const [read, run] of readsOf(store, query).slice(0, 6)) {
          const others = (await readBy(driver, run)).filter((name) => name && name !== "room");
          expect([read, others]).toEqual([read, []]);
        }
      await driver.close();
    }
  });

  test("a field one side of an any() asks empty is still found by the value another side asks of it", async () => {
    const store = await openWith(byBoth().index({ removedAt: 1, assignee: 1, ...at }));
    const thread = (side: DocumentQuery) =>
      q.all({ assignee: "a12" }, q.any(side, q.all({ room: "r12" }, q.empty("parent"))));
    const sides: DocumentQuery[] = [
      { parent: "p312" },
      { parent: q.oneOf(["p312", "p852"]) },
      { parent: q.between("p312", "p313") },
      q.all({ parent: "p312" }, { kind: "k4" }),
    ];
    for (const side of sides)
      for (const [read, run] of readsOf(store, thread(side)).slice(4))
        expect([read, await readBy(driver, run)]).toEqual([read, ["parent", "room"]]);
  });

  test("a stretch of the empty rows is read, whatever else is to be empty that no index told of", async () => {
    const byParent = new DocumentSchema().index({ removedAt: 1, parent: 1, createdAt: -1 });
    const store = await openWith(byParent.index({ removedAt: 1, gone: 1, mark: 1 }));
    const query = q.all(q.empty("parent"), q.empty("mark"), q.empty("gone"), { createdAt: q.gte(rowCount - 60) });
    for (const run of [() => store.count(query), () => store.find(query, page)])
      expect(await readBy(driver, run)).toEqual(["parent"]);
  });

  test("a page in order goes on past an index that holds the value behind an empty field", async () => {
    const schema = new DocumentSchema().index({ removedAt: 1, parent: 1, phase: 1 });
    const store = await openWith(schema.index({ removedAt: 1, mark: 1, createdAt: 1 }));
    const query = q.all({ phase: "open" }, q.empty("parent"), q.empty("mark"));
    expect(await readBy(driver, () => store.find(query, page))).toEqual(["mark"]);
  });

  test("a page in the order of the empty rows goes by them where it is full sooner", async () => {
    const byScore = new DocumentSchema().index({ removedAt: 1, parent: 1, score: 1, createdAt: 1 });
    const store = await openWith(byScore.index({ removedAt: 1, kind: 1 }));
    const query = q.all({ kind: "k3" }, q.empty("parent"));
    expect(await readBy(driver, () => store.find(query, { ...page, sort: { score: -1 } }))).toEqual(["parent_score"]);
    expect(await readBy(driver, () => store.find(query))).toEqual(["kind"]);
  });

  test("an index of the empty rows alone is found by its own value beside another empty field", async () => {
    const schema = new DocumentSchema().index({ removedAt: 1, room: 1, ...at }, { where: { gone: q.eq(null) } });
    schema.index({ removedAt: 1, parent: 1, ...at }).index({ removedAt: 1, assignee: 1, ...at });
    const store = await openWith(schema.index({ removedAt: 1, kind: 1, gone: 1 }));
    const query = q.all({ room: "r7", assignee: "a7" }, q.empty("gone"), q.empty("parent"));
    for (const run of [() => store.count(query), () => store.find(query, page)])
      expect(await readBy(driver, run)).toEqual(["room"]);
  });

  test("the field alone, or beside conditions no index answers, leads to its own as before", async () => {
    const store = await openWith(byBoth());
    for (const query of [q.empty("parent"), q.all(q.empty("parent"), { kind: "k3" }, { note: q.contains("9") })])
      for (const [read, run] of readsOf(store, query).slice(0, 5))
        expect([read, await readBy(driver, run)]).toEqual([read, ["parent"]]);
  });

  test("rows SQLite would not sort are no reason to pass over the field: it would read the table in order", async () => {
    const schema = byBoth()
      .index({ removedAt: 1, kind: 1 })
      .index({ removedAt: 1, ...at });
    const store = await openWith(schema);
    const query = q.all({ kind: "k3" }, q.empty("parent"));
    expect(await readBy(driver, () => store.find(query, page))).toEqual(["parent"]);
    expect(await readBy(driver, () => store.count(query))).toEqual(["kind"]);
    expect(await readBy(driver, () => store.group(query, { by: ["phase"] }))).toEqual(["kind"]);
  });

  test("an index of both that leaves the order out is still less to read than the empty rows in order", async () => {
    const store = await openWith(
      new DocumentSchema().index({ removedAt: 1, room: 1, parent: 1 }).index({ removedAt: 1, parent: 1, ...at }),
    );
    for (const [read, run] of readsOf(store, inRoom))
      expect([read, await readBy(driver, run)]).toEqual([read, ["room_parent"]]);
  });

  test("a page SQLite reads in order rather than sort a wide value is not read by the empty field instead", async () => {
    const store = await openWith(
      new DocumentSchema()
        .index({ removedAt: 1, kind: 1 })
        .index({ removedAt: 1, parent: 1 })
        .index({ removedAt: 1, ...at }),
    );
    const query = q.all({ kind: "k3" }, q.empty("parent"));
    expect(await readBy(driver, () => store.find(query, page))).toEqual([""]);
    expect(await readBy(driver, () => store.count(query))).toEqual(["kind"]);
    const seldomFilled = q.all(query, { phase: "open" });
    expect(await readBy(driver, () => store.find(seldomFilled, page))).toEqual(["parent"]);
  });

  test("a page is not kept from the empty rows in order where SQLite would walk the table instead", async () => {
    const schema = new DocumentSchema().index({ removedAt: 1, ...at });
    for (const lead of ["kind", "room", "parent"]) schema.index({ removedAt: 1, [lead]: 1, createdAt: 1 });
    const store = await openWith(schema);
    const query = q.all({ kind: "k3" }, q.empty("parent"));
    for (const sort of [{ createdAt: 1 }, { createdAt: -1 }] as const)
      for (const limit of [20, 100]) {
        expect(await readBy(driver, () => store.find(query, { limit, sort }))).toEqual(["parent"]);
        expect(await readBy(driver, () => store.find(inRoom, { limit, sort }))).toEqual(["room"]);
      }
    expect(await readBy(driver, () => store.count(query))).toEqual(["kind"]);
  });

  test("a queue of a value many rows share is read from its oldest waiting row on", async () => {
    driver = await ConformanceEnv.openSqlDriver("sqlite");
    const store = await bootOn(driver, byBoth().index({ removedAt: 1, kind: 1, ...at }));
    const [rows, sent] = [24_000, 12_000];
    await driver.database.getConnection().execute(
      `INSERT INTO "voidRow" ("id", "createdAt", "updatedAt", "_doc")
        WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${rows - 1})
        SELECT printf('%024x', i), i, i, json_patch('{}', json_object('kind', 'k' || (i % 10), 'room', 'r' || (i % 1000),
          'parent', iif(i < ${sent}, 'p' || i, NULL))) FROM n`,
    );
    await count(driver);
    const queue = q.all({ kind: "k3" }, q.empty("parent"));
    const oldest = { ...page, sort: { createdAt: 1 } } as const;
    expect(await readBy(driver, () => store.find(queue, oldest))).toEqual(["parent"]);
    expect((await store.find(queue, oldest)).map(({ id }) => id)).toEqual(
      Array.from({ length: page.limit }, (_, idx) => idOf(sent + 3 + idx * 10)),
    );
    expect(await readBy(driver, () => store.find(inRoom, oldest))).toEqual(["room"]);
    expect(await readBy(driver, () => store.count(queue))).toEqual(["kind"]);
  });

  test("of several empty fields none leads where the value gives fewer rows", async () => {
    const store = await openWith(byEach());
    const query = q.all(inRoom, q.empty("gone"));
    expect(await readBy(driver, () => store.find(query, page))).toEqual(["room"]);
    expect(await readBy(driver, () => store.count(query))).toEqual(["room"]);
    expect(await readBy(driver, () => store.count(q.all({ phase: "open" }, query)))).toEqual(["room"]);
  });

  test("one row is changed by its id, whatever index found it and however few rows were counted", async () => {
    for (const rows of [40, rowCount]) {
      driver = await ConformanceEnv.openSqlDriver("sqlite");
      const store = await bootOn(driver, byBoth());
      await fill(driver, rows);
      await count(driver);
      const [changed] = await firstSent(driver, () => store.updateOneByQuery(q.empty("parent"), { note: "x" }));
      expect((await queryPlanOf(driver, changed)).split("\n")[0]).toMatch(/sqlite_autoindex_voidRow_1 \(id=\?\)$/);
      if (rows < rowCount) await driver.close();
    }
  });

  test("what was counted of the empty rows holds across a restart, and in a server beside this one", async () => {
    await openWith(byBoth());
    const gathered = await statisticsOf();
    driver = await driver.restart();
    const again = await bootOn(driver, byBoth());
    expect(await readBy(driver, () => again.find(inRoom, page))).toEqual(["room"]);
    expect(await statisticsOf()).toEqual(gathered);
    const beside = await driver.sibling();
    const other = await bootOn(beside, byBoth());
    expect(await readBy(beside, () => other.find(inRoom, page))).toEqual(["room"]);
    await beside.close();
  });

  test("before anything was counted, and on an empty table, a filter is read as it was", async () => {
    driver = await ConformanceEnv.openSqlDriver("sqlite");
    const store = await bootOn(driver, byBoth());
    const plain = async () => (await firstSent(driver, () => store.count(inRoom))).at(-1)?.sql ?? "";
    expect(await plain()).not.toContain("+json_extract");
    await fill(driver);
    expect(await plain()).not.toContain("+json_extract");
    expect(await store.count(inRoom)).toBeGreaterThan(0);

    await count(driver);
    expect(await plain()).toContain("+json_extract");
  });

  test("a file 4.0.3 counted opens with what that told, and is counted once more after the start", async () => {
    await openWith(byBoth());
    const gathered = await statisticsOf();
    await driver.database
      .getConnection()
      .execute(
        `UPDATE "sqlite_stat1" SET "stat" = replace("stat", substr("stat", instr("stat", ' each=')), ' share=98') WHERE "stat" LIKE '% each=%'`,
      );
    const earlier = await statisticsOf();
    expect(earlier).not.toEqual(gathered);

    const registered = spyOn(Scheduler.prototype, "registerInterval");
    driver = await driver.restart();
    const everyMinute = registered.mock.calls.find(([key]) => key === SqliteStatistics.intervalKey)?.[2];
    registered.mockRestore();
    const store = await bootOn(driver, byBoth());
    //? Before 3.46 every boot counts (`SqliteStatistics`).
    if (sqliteSince("3.46.0")) {
      expect(await statisticsOf()).toEqual(earlier);
      expect((await firstSent(driver, () => store.count(inRoom))).at(-1)?.sql).not.toContain("+json_extract");
    }
    await everyMinute?.();
    expect(await statisticsOf()).toEqual(gathered);
    expect(await readBy(driver, () => store.find(inRoom, page))).toEqual(["room"]);
  });

  test("a field filled since it was counted leads to the few rows still empty, and to the value once many are", async () => {
    const { store, look } = await openWatched(byBoth().index({ removedAt: 1, kind: 1, ...at }));
    const connection = driver.database.getConnection();
    const waiting = q.all({ kind: "k1" }, q.empty("parent"));
    const reads = [
      () => store.find(waiting, page),
      () => store.count(waiting),
      () => store.updateOneByQuery(waiting, { note: "x" }),
    ];
    const gathered = await statisticsOf();
    await look();
    expect(await statisticsOf()).toEqual(gathered);
    for (const run of reads) expect(await readBy(driver, run)).toEqual(["kind"]);

    await connection.execute(
      `UPDATE "voidRow" SET "_doc" = json_set("_doc", '$.parent', 'at' || "createdAt") WHERE "createdAt" < ${rowCount - 40}`,
    );
    await look();
    for (const run of reads) expect(await readBy(driver, run)).toEqual(["parent"]);
    expect(await store.count(waiting)).toBeWithin(1, 10);
    const emptied = await statisticsOf();
    expect(emptied).not.toEqual(gathered);
    await look();
    expect(await statisticsOf()).toEqual(emptied);

    await connection.execute(`UPDATE "voidRow" SET "_doc" = json_remove("_doc", '$.parent')`);
    await look();
    for (const run of reads) expect(await readBy(driver, run)).toEqual(["kind"]);
  });

  test("a table found empty keeps what was told of it, and is counted once it holds rows again", async () => {
    const { store, look } = await openWatched(byBoth());
    const connection = driver.database.getConnection();
    const numbersOf = async () => (await statisticsOf()).map(({ stat }) => stat.replace(/ [a-z].*$/, ""));
    const versionOf = async () => await connection.prepare("PRAGMA schema_version").get<{ schema_version: number }>();
    //? As 4.0.3 told of it, which is why the next look counts.
    await connection.execute(
      `UPDATE "sqlite_stat1" SET "stat" = replace("stat", substr("stat", instr("stat", ' each=')), ' share=98') WHERE "stat" LIKE '% each=%'`,
    );
    const numbers = await numbersOf();
    await connection.execute(`DELETE FROM "voidRow"`);
    await look();
    expect(numbers.length).toBeGreaterThan(0);
    expect(await numbersOf()).toEqual(numbers);
    const looked = await versionOf();
    await look();
    expect(await versionOf()).toEqual(looked);

    await fill(driver);
    await look();
    expect((await statisticsOf()).filter(({ stat }) => / each=\d+ empty=\d+ share=98$/.test(stat))).toHaveLength(2);
    expect(await readBy(driver, () => store.find(inRoom, page))).toEqual(["room"]);
  });

  test("a filter of very many conditions is compiled as it was, at no cost of its own", async () => {
    const store = await openWith(byBoth());
    const sides = (many: number) =>
      q.all(inRoom, q.any(...Array.from({ length: many }, (_, score) => q.all({ score }, q.empty("parent")))));
    const sent = async (many: number) => (await firstSent(driver, () => store.count(sides(many)))).at(-1)?.sql;
    expect(await sent(20)).toContain("+json_extract");
    expect(await sent(200)).not.toContain("+json_extract");
  });
});
