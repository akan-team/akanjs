import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { dayjs, ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentId,
  createDocumentQueryHelper,
  createDocumentUpdateHelper,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { SqlDocumentStore } from "./SqlDocumentStore";

const q = createDocumentQueryHelper();
const u = createDocumentUpdateHelper();

class VisitPlace extends via((f) => ({ city: f(String), floor: f(Int, { default: 0 }) })) {}
class VisitInput extends via((f) => ({
  user: f(ID),
  day: f(Date),
  count: f(Int, { default: 0 }),
  kind: f(String).optional(),
  tags: f([String], { default: [] }),
  place: f(VisitPlace).optional(),
  labels: f(Map, { of: Int }).optional(),
})) {}
class VisitObject extends via(VisitInput, () => ({})) {}
class VisitLight extends via(VisitObject, ["user"] as const, () => ({})) {}
class VisitFull extends via(VisitObject, VisitLight, () => ({})) {}
class VisitInsight extends via(VisitFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const visitConstant = ConstantRegistry.buildModel(
  "visitConf",
  VisitInput,
  VisitObject,
  VisitFull,
  VisitLight,
  VisitInsight,
  { VisitInput, VisitObject, VisitFull, VisitLight, VisitInsight },
);
class VisitFilter extends from(VisitFull, () => ({ query: {}, sort: {} })) {}
class VisitDoc extends by(VisitFull) {}
class VisitModel extends into(VisitDoc, VisitFilter, visitConstant, () => ({})) {}
const visitDatabase = DatabaseRegistry.buildModel(
  "visitConf",
  VisitInput as unknown as DatabaseCls<InstanceType<typeof VisitInput>>,
  VisitDoc,
  VisitModel,
  VisitObject,
  VisitInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  VisitFilter,
);

const user = createDocumentId();
const day = dayjs("2026-12-25T00:00:00Z");
const seoul = { city: "Seoul", floor: 2 };

const describeDriver = (kind: SqlDriverKind) => {
  describe(`the row an upsert inserts (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = new SqlDocumentStore(driver.database, visitConstant, visitDatabase, new DocumentSchema(), driver.dialect);
      await store.ensure();
    });
    afterAll(async () => {
      await driver?.close();
    });
    beforeEach(async () => {
      await driver.database.getConnection().execute(`DELETE FROM "visitConf"`);
    });

    const rows = async () => (await store.exportRows("", 1000)).map(({ _doc }) => _doc);
    const upsert = async (query: DocumentQuery) =>
      await store.updateOneByQuery(query, { count: u.inc(1) }, { upsert: true });

    const at = day.valueOf();
    const filters: [name: string, query: DocumentQuery, stored: Record<string, unknown>][] = [
      ["a dayjs", { user, day }, { user, day: at }],
      ["a Date", { user, day: day.toDate() }, { user, day: at }],
      ["q.eq", { user: q.eq(user), day: q.eq(day), kind: q.eq("daily") }, { user, day: at, kind: "daily" }],
      ["{ eq }", { user: { eq: user }, day: { eq: day.toDate() } }, { user, day: at }],
      ["q.all", q.all({ user }, q.all({ day }, { kind: "daily" })), { user, day: at, kind: "daily" }],
      ["a whole list", { user, day, tags: ["a", "b"] }, { tags: ["a", "b"] }],
      ["an element of a list", { user, day, tags: "a" }, { tags: ["a"] }],
      ["an object", { user, day, place: seoul }, { place: seoul }],
      ["a Map", { user, day, labels: q.eq(new Map([["x", 1]])) }, { labels: { x: 1 } }],
      ["a path", { user, day, "place.city": "Seoul", "labels.x": 1 }, { place: { city: "Seoul" }, labels: { x: 1 } }],
      ["null", { user, day, kind: null }, { user, day: at }],
      ["an equality beside a range", { user, day, count: { eq: 0, gte: 0 } }, { user, day: at }],
    ];
    test.each(filters)("holds what the filter compares with: %s", async (name, query, stored) => {
      const { upsertedId } = await upsert(query);
      expect(upsertedId).toBeString();
      expect(await rows()).toMatchObject([{ ...stored, count: 1 }]);
      if (name === "an equality beside a range") return;
      expect(await upsert(query)).toMatchObject({ matchedCount: 1, upsertedId: null });
      expect(await rows()).toMatchObject([{ ...stored, count: 2 }]);
    });

    test("holds none of the other conditions", async () => {
      await upsert(q.all({ user, day, kind: q.oneOf(["daily"]), tags: q.has("a") }, q.not({ "place.city": "Seoul" })));
      await upsert(q.all({ user, day }, q.any({ kind: "daily" }, { kind: "weekly" })));
      for (const row of await rows()) {
        expect(row).toMatchObject({ tags: [], count: 1 });
        expect(row.kind ?? null).toBeNull();
        expect(row.place ?? null).toBeNull();
      }
    });

    test("a filter below a list, an id or a single value is refused by its path", async () => {
      const refusals = {
        "tags.x": '"tags.x" goes through the list "tags"',
        "user.x": 'Cannot upsert by a filter on "user.x": "user" holds',
        "place.city.x": 'Cannot upsert by a filter on "place.city.x": "place.city" holds',
      };
      for (const [path, refusal] of Object.entries(refusals))
        await expect(upsert({ day, [path]: "a" })).rejects.toThrow(refusal);
      expect(await rows()).toEqual([]);
    });

    test("the update is applied over the filter, and the filter is left as it was given", async () => {
      const place = { ...seoul };
      const labels = new Map([["x", 1]]);
      await store.updateOneByQuery(
        { user, day, place, labels: q.eq(labels), tags: ["a"] },
        { "place.floor": 9, "labels.y": u.inc(2), "labels.x": u.inc(1), tags: u.push("b") },
        { upsert: true },
      );
      expect(await rows()).toMatchObject([
        { place: { city: "Seoul", floor: 9 }, labels: { x: 2, y: 2 }, tags: ["a", "b"] },
      ]);
      expect(place).toEqual(seoul);
      expect(labels).toEqual(new Map([["x", 1]]));
    });

    test("a counter for each day counts, also when asked for at the same moment", async () => {
      const days = [day, day.add(1, "day")];
      await Promise.all(
        Array.from({ length: 12 }, async (_, idx) => {
          const of = days[idx % 2];
          return await upsert({ user, day: idx % 4 < 2 ? of : of.toDate() });
        }),
      );
      const counted = (await rows()).map(({ day, count }) => [day, count]);
      expect(counted.sort(([a], [b]) => Number(a) - Number(b))).toEqual(days.map((of) => [of.valueOf(), 6]));
    });

    test("bulkWrite upserts by a date as well", async () => {
      const updateOne = { filter: { user, day }, update: { count: u.inc(1) }, upsert: true };
      await store.bulkWrite([{ updateOne }, { updateOne }]);
      expect(await rows()).toMatchObject([{ day: at, count: 2 }]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("upserted row")) describeDriver(kind);
