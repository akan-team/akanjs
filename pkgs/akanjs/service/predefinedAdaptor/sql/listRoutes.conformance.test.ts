import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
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
import { ListRoutes } from "./ListRoutes";
import { MemberReads } from "./members/MemberReads";
import { QueryScope } from "./QueryScope";
import { firstSent, queryPlanOf, sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { FindManyOptions } from "./types";

const q = createDocumentQueryHelper();

class RouteCard extends via((f) => ({
  owner: f(ID).optional(),
  state: f(String).optional(),
  isTold: f(Boolean, { default: false }),
})) {}
class RouteInput extends via((f) => ({
  org: f(ID),
  room: f(ID),
  kind: f(String),
  dueAt: f(Int),
  tags: f([String]),
  card: f(RouteCard).optional(),
})) {}
class RouteObject extends via(RouteInput, () => ({})) {}
class RouteLight extends via(RouteObject, ["kind"] as const, () => ({})) {}
class RouteFull extends via(RouteObject, RouteLight, () => ({})) {}
class RouteInsight extends via(RouteFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const routeConstant = ConstantRegistry.buildModel(
  "routeRow",
  RouteInput,
  RouteObject,
  RouteFull,
  RouteLight,
  RouteInsight,
  { RouteCard, RouteInput, RouteObject, RouteFull, RouteLight, RouteInsight },
);
class RouteFilter extends from(RouteFull, () => ({ query: {}, sort: {} })) {}
class RouteDoc extends by(RouteFull) {}
class RouteModel extends into(RouteDoc, RouteFilter, routeConstant, () => ({})) {}
const routeDatabase = DatabaseRegistry.buildModel(
  "routeRow",
  RouteInput as unknown as DatabaseCls<InstanceType<typeof RouteInput>>,
  RouteDoc,
  RouteModel,
  RouteObject,
  RouteInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  RouteFilter,
);
const schema = new DocumentSchema()
  .index({ removedAt: 1, createdAt: -1, id: -1 }, { name: "byTime" })
  .index({ removedAt: 1, org: 1, createdAt: -1, id: -1 }, { name: "byOrg" })
  .index({ removedAt: 1, org: 1, createdAt: -1, id: -1 }, { name: "byOrgNote", where: { kind: "note" } })
  .index({ removedAt: 1, room: 1, createdAt: -1, id: -1 }, { name: "byRoom" })
  .index(
    { removedAt: 1, room: 1, "card.owner": 1, createdAt: -1, id: -1 },
    { name: "byRoomOwner", where: { "card.owner": q.ne(null) } },
  )
  .index({ removedAt: 1, "card.owner": 1 }, { name: "byToldOwner", where: { "card.isTold": true } })
  .index({ removedAt: 1, tags: 1 }, { where: { "card.owner": q.ne(null) } })
  .index({ "card.state": 1, dueAt: 1 }, { name: "byState" });

const rowCount = 6000;
const states = ["done", "canceled", "stale"];
const docOf = (idx: number) => ({
  org: idx % 20 ? "o0" : "o1",
  room: idx % 3 ? "main" : idx % 4 ? "side" : `r${idx % 60}`,
  kind: idx % 7 ? "chat" : "note",
  dueAt: (idx * 3571) % rowCount,
  tags: idx % 100 === 21 ? ["late", "all"] : ["all"],
  ...(idx % 4 === 1 && {
    card: { owner: `u${(idx >> 2) % 40}`, state: idx === 5 ? "lost" : states[(idx >> 2) % 3], isTold: idx % 8 === 1 },
  }),
});
const fill = async ({ database }: SqlDriver) => {
  const batch = 500;
  await database.transaction(async () => {
    const insert = database
      .getConnection()
      .prepare(
        `INSERT INTO "routeRow" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES ${new Array(batch).fill("(?, ?, ?, ?, ?)").join(", ")}`,
      );
    for (let at = 0; at < rowCount; at += batch)
      await insert.run(
        ...Array.from({ length: batch }, (_, offset) => at + offset).flatMap((idx) => [
          idx.toString(16).padStart(24, "0"),
          idx,
          idx,
          null,
          JSON.stringify(docOf(idx)),
        ]),
      );
  });
};

const oldest: FindManyOptions = { sort: { createdAt: 1 }, limit: 5 };
const latest: FindManyOptions = { sort: { createdAt: -1 }, limit: 20 };
const mine = { room: "main", "card.owner": "u7", "card.isTold": false };
type Routed = [name: string, index: string, query: DocumentQuery, page: FindManyOptions];
const inOrder: Routed[] = [
  ["an owner's rows beside a list of states", "byRoomOwner", { ...mine, "card.state": q.oneOf(states) }, oldest],
  ["the same with two states", "byRoomOwner", { ...mine, "card.state": q.oneOf(["done", "stale"]) }, oldest],
  [
    "the same with fifty",
    "byRoomOwner",
    { ...mine, "card.state": q.oneOf([...states, ...Array.from({ length: 47 }, (_, idx) => `x${idx}`)]) },
    oldest,
  ],
  [
    "the same with a range in the order of the sort",
    "byRoomOwner",
    { ...mine, "card.state": q.oneOf(states), createdAt: q.gte(rowCount / 2) },
    oldest,
  ],
  [
    "a list of states and a range of their index",
    "byRoomOwner",
    { ...mine, "card.state": q.oneOf(states), dueAt: q.gte(100) },
    oldest,
  ],
  [
    "a room of an org that holds nearly every row",
    "byRoom",
    { org: "o0", room: "side", "card.state": q.oneOf(states) },
    latest,
  ],
  ["the index of one kind of row", "byOrgNote", { org: "o0", kind: "note", "card.state": q.oneOf(states) }, latest],
  [
    "a room's rows that have an owner",
    "byRoom",
    { room: "main", "card.owner": q.ne(null), "card.state": q.oneOf(states) },
    latest,
  ],
];
const found: Routed[] = [
  ["states of one row", "byState", { ...mine, "card.state": q.oneOf(["lost", "none"]) }, oldest],
  ["states of one row in the common org", "byState", { org: "o0", "card.state": q.oneOf(["lost", "none"]) }, latest],
  [
    "an owner in one of two rooms",
    "byRoomOwner",
    { "card.owner": "u7", room: q.oneOf(["r0", "side"]), "card.state": q.oneOf(states) },
    oldest,
  ],
];

const describeDriver = (kind: SqlDriverKind) => {
  describe(`the index a sorted list with a list of values is read through (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = new SqlDocumentStore(driver.database, routeConstant, routeDatabase, schema, driver.dialect);
      await store.ensure();
      await fill(driver);
      if (kind === "postgres") await driver.database.getConnection().execute(`ANALYZE "routeRow"`);
    });
    afterAll(async () => {
      await driver?.close();
    });

    const late: DocumentQuery = { tags: "late", "card.owner": q.oneOf(["u5", "u15"]) };
    const tagged: Routed[] = [
      ["an element beside an owner", "tags", late, latest],
      ["the same in a room", "tags", { ...late, org: "o0", room: "main", "card.state": q.oneOf(states) }, latest],
      ["an element of every row", "tags", { tags: "all", org: "o0", room: "side", "card.owner": "u7" }, latest],
    ];
    test("holds the rows, in the order, one statement has", async () => {
      for (const [name, , query, { sort }] of [...inOrder, ...found, ...tagged])
        for (const page of [{ limit: 5 }, { limit: 20, skip: 10 }, {}]) {
          const listed = await store.findIds(query, { sort, ...page });
          const spies = [
            spyOn(QueryScope.prototype, "raceOf").mockReturnValue(null),
            spyOn(MemberReads.prototype, "list").mockResolvedValue(null),
          ];
          const plain = await store.findIds(query, { sort, ...page }).finally(() => {
            for (const spy of spies) spy.mockRestore();
          });
          expect([name, page, listed]).toEqual([name, page, plain]);
        }
    });

    test("is the one on a list field that leaves out empty rows, for a filter that asks a value", async () => {
      expect(await store.count(late)).toBe((await store.findIds(late)).length);
      for (const run of [() => store.find(late, latest), () => store.count(late)]) {
        const sent = await sentQueries(driver, run);
        expect(await queryPlanOf(driver, sent[sent.length - 1])).toContain("_has_routeRow_tags");
      }
      const others = await sentQueries(driver, async () => await store.find({ tags: "late" }, latest));
      expect(others.map(({ sql }) => sql).join()).not.toContain("_has_routeRow_tags");
    });

    test("may be one of the live rows alone, which are all a list reads", () => {
      const live = new DocumentSchema()
        .index({ removedAt: 1, createdAt: -1 })
        .index({ room: 1, createdAt: -1 }, { where: q.empty("removedAt") })
        .index({ "card.state": 1, dueAt: 1 }, { where: { removedAt: null } });
      const routes = new ListRoutes(live, store.compiler);
      const asked = routes.of({ room: "main", "card.state": q.oneOf(states) }, { createdAt: -1 });
      expect(asked?.walks.map(({ paths }) => [...paths])).toEqual([["room"]]);
      expect(asked?.narrow.map(({ paths }) => [...paths])).toEqual([["card.state"]]);
    });

    test(`is ${kind === "sqlite" ? "" : "not "}looked for by its condition alone`, async () => {
      const told = { "card.isTold": true, room: q.oneOf(["side", "r9"]) };
      const spy = spyOn(ListRoutes.prototype, "of");
      await store.find(told, latest);
      const narrow = spy.mock.results.flatMap(({ value }) => (value as ReturnType<ListRoutes["of"]>)?.narrow ?? []);
      spy.mockRestore();
      expect(narrow.map(({ index, isByWhere }) => [index.name, isByWhere])).toEqual([
        ["byRoom", false],
        ...(kind === "sqlite" ? [["byToldOwner", true]] : []),
      ]);
    });

    if (kind !== "sqlite") return;
    const planOf = async (query: DocumentQuery, page: FindManyOptions) => {
      const sent = await firstSent(driver, async () => await store.find(query, page));
      return await queryPlanOf(driver, sent[sent.length - 1]);
    };
    for (const isGathered of [false, true])
      test(`is the shortest ${isGathered ? "with" : "before any"} statistics`, async () => {
        if (isGathered && "analyze" in driver.database) await driver.database.analyze();
        for (const [name, index, query, page] of inOrder) {
          const plan = await planOf(query, page);
          expect([name, plan]).toEqual([name, expect.stringMatching(new RegExp(String.raw`USING INDEX ${index} \(`))]);
          expect([name, plan]).not.toEqual([name, expect.stringContaining("TEMP B-TREE")]);
        }
        for (const [name, index, query, page] of found) {
          const plan = await planOf(query, page);
          expect([name, plan]).toEqual([
            name,
            expect.stringMatching(new RegExp(String.raw`LIST SUBQUERY.*\n.*INDEX ${index} \(`)),
          ]);
        }
      });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sql list routes")) describeDriver(kind);
