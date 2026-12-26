import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Any, dayjs, FIELD_META, ID, Int } from "akanjs/base";
import { ConstantRegistry, InputParser, via } from "akanjs/constant";
import {
  by,
  createDocumentQueryHelper,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentQueryEvaluator,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import { SqlDocumentStore } from "./database.adaptor";

const q = createDocumentQueryHelper();

class ParityPlace extends via((f) => ({
  city: f(String),
  floor: f(Int, { default: 0 }),
  inside: f(Boolean, { default: false }),
  guests: f([String]).optional(),
})) {}
class ParityInput extends via((f) => ({
  title: f(String),
  status: f(String, { default: "active" }),
  score: f(Int, { default: 0 }),
  ownerId: f(ID, { default: "" }),
  archived: f(Boolean, { default: false }),
  tags: f([String], { default: [] }),
  note: f(String).optional(),
  dueAt: f(Date).optional(),
  kind: f(String, { default: "image" }),
  place: f(ParityPlace).optional(),
  places: f([ParityPlace], { default: [] }),
  labels: f(Map, { of: String }).optional(),
  rating: f(Int).optional(),
  marks: f([String]).optional(),
  grid: f([[String]], { default: [] }),
  stops: f(Map, { of: [String] }).optional(),
})) {}
class ParityObject extends via(ParityInput, () => ({})) {}
class ParityLight extends via(ParityObject, ["title"] as const, () => ({})) {}
class ParityFull extends via(ParityObject, ParityLight, () => ({})) {}
class ParityInsight extends via(ParityFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const parityConstant = ConstantRegistry.buildModel(
  "queryParity",
  ParityInput,
  ParityObject,
  ParityFull,
  ParityLight,
  ParityInsight,
  { ParityInput, ParityObject, ParityFull, ParityLight, ParityInsight },
);
class ParityFilter extends from(ParityFull, () => ({ query: {}, sort: {} })) {}
class ParityDoc extends by(ParityFull) {}
class ParityModel extends into(ParityDoc, ParityFilter, parityConstant, () => ({})) {}
const parityDatabase = DatabaseRegistry.buildModel(
  "queryParity",
  ParityInput as unknown as DatabaseCls<InstanceType<typeof ParityInput>>,
  ParityDoc,
  ParityModel,
  ParityObject,
  ParityInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  ParityFilter,
);

const seeds = [
  { title: "alpha", status: "active", score: 10, ownerId: "u1", tags: ["hot", "new"], note: "Hello World" },
  { title: "beta", status: "draft", score: 0, ownerId: "u1", tags: [], archived: true, kind: "video" },
  { title: "gamma", status: "archived", score: 42, ownerId: "u2", tags: ["hot"], dueAt: dayjs(5_000) },
  { title: "delta", status: "active", score: 7, ownerId: "u2", tags: ["cold"], note: "goodbye" },
  {
    title: "epsilon",
    status: "active",
    score: 42,
    ownerId: "u3",
    tags: ["new", "cold"],
    dueAt: dayjs(50_000),
    kind: "video",
    place: { floor: 2, inside: true, city: "Seoul", guests: ["ann", "bo"] },
    places: [
      { floor: 2, inside: true, city: "Seoul" },
      { floor: 1, inside: false, city: "Busan" },
    ],
    labels: new Map([
      ["b", "2"],
      ["a", "1"],
      ["0", "zero"],
    ]),
    grid: [["a", "b"], ["c"]],
    stops: new Map([
      ["mon", ["x", "y"]],
      ["mon.0", ["y"]],
    ]),
  },
  {
    title: "zeta",
    status: "draft",
    score: 3,
    ownerId: "u3",
    tags: [],
    note: null,
    kind: "all",
    place: { city: "Busan", floor: 1, inside: false },
    places: [{ city: "Busan", floor: 1, inside: false }],
    labels: new Map([["a", "1"]]),
  },
  { title: "Omega", status: "active", score: 1, ownerId: "u4", tags: ["hot"], note: "Élan 50%" },
  { title: "theta", rating: 3, marks: ["x", "y"], note: "kept" },
  { title: "iota", rating: 0, marks: [] },
  { title: "kappa", rating: null, marks: null, dueAt: null, place: null, labels: null },
] as const;

// Every case runs through the `empty("removedAt")` wrapper the store adds to every read, or the sides would differ.
const cases: { name: string; query: DocumentQuery }[] = [
  { name: "empty query", query: {} },
  { name: "eq on a string", query: { status: "active" } },
  { name: "eq on a number", query: { score: 42 } },
  { name: "eq on a boolean", query: { archived: true } },
  { name: "eq on a date", query: { dueAt: dayjs(5_000) } },
  { name: "eq on an absent optional", query: { note: null } },
  { name: "ne", query: { status: q.ne("active") } },
  { name: "ne against null", query: { note: q.ne(null) } },
  { name: "gt", query: { score: q.gt(7) } },
  { name: "gte", query: { score: q.gte(7) } },
  { name: "lt", query: { score: q.lt(10) } },
  { name: "lte", query: { score: q.lte(10) } },
  { name: "gt on a date", query: { dueAt: q.gt(dayjs(6_000)) } },
  { name: "between", query: { score: q.between(1, 41) } },
  { name: "oneOf on a scalar", query: { status: q.oneOf(["draft", "archived"]) } },
  { name: "oneOf empty", query: { status: q.oneOf([]) } },
  { name: "oneOf on an array field", query: { tags: q.oneOf(["hot", "cold"]) } },
  { name: "notOneOf on a scalar", query: { status: q.notOneOf(["draft"]) } },
  { name: "notOneOf empty", query: { status: q.notOneOf([]) } },
  { name: "notOneOf on an array field", query: { tags: q.notOneOf(["hot"]) } },
  { name: "empty", query: q.empty("note") },
  { name: "empty on a date", query: q.empty("dueAt") },
  { name: "empty shorthand", query: { note: { empty: true } } },
  { name: "empty on a base column", query: q.empty("removedAt") },
  { name: "exists on a base column", query: q.exists("removedAt") },
  { name: "has", query: { tags: q.has("hot") } },
  { name: "bare value on an array field", query: { tags: "cold" } },
  { name: "a whole list on an array field", query: { tags: ["new", "cold"] } },
  { name: "a whole list in another order", query: { tags: ["cold", "new"] } },
  { name: "a list of one value", query: { tags: ["hot"] } },
  { name: "an empty list", query: { tags: [] } },
  { name: "eq with a whole list", query: { tags: q.eq(["new", "cold"]) } },
  { name: "ne with a whole list", query: { tags: q.ne(["hot"]) } },
  { name: "eq with one value on an array field", query: { tags: q.eq("hot") } },
  { name: "ne with one value on an array field", query: { tags: q.ne("hot") } },
  { name: "has every value of a list", query: { tags: q.has(["cold", "new"]) } },
  { name: "has every value of an empty list", query: { tags: q.has([]) } },
  { name: "an object as it was written", query: { place: { floor: 2, inside: true, city: "Seoul" } } },
  { name: "an object with its keys in another order", query: { place: { city: "Seoul", inside: true, floor: 2 } } },
  { name: "eq with an object in another order", query: { place: q.eq({ city: "Seoul", floor: 2, inside: true }) } },
  { name: "a part of an object", query: { place: { city: "Seoul" } } },
  { name: "ne with an object in another order", query: { place: q.ne({ city: "Seoul", floor: 2, inside: true }) } },
  { name: "a number is no boolean inside an object", query: { place: { city: "Busan", floor: 1, inside: 0 } } },
  { name: "oneOf objects", query: { place: q.oneOf([{ inside: false, floor: 1, city: "Busan" }, { city: "x" }]) } },
  { name: "oneOf one object", query: { place: q.oneOf([{ inside: false, floor: 1, city: "Busan" }]) } },
  { name: "notOneOf objects", query: { place: q.notOneOf([{ inside: false, floor: 1, city: "Busan" }]) } },
  { name: "has an object", query: { places: { inside: false, floor: 1, city: "Busan" } } },
  { name: "has an object as it was written", query: { places: { city: "Busan", floor: 1, inside: false } } },
  { name: "has a part of an object", query: { places: q.has({ city: "Busan" }) } },
  { name: "has a list of objects", query: { places: q.has([{ inside: false, floor: 1, city: "Busan" }]) } },
  { name: "has a list with a part of an object", query: { places: q.has([{ city: "Busan" }]) } },
  { name: "oneOf on a list of objects", query: { places: q.oneOf([{ inside: false, floor: 1, city: "Busan" }]) } },
  { name: "notOneOf on a list of objects", query: { places: q.notOneOf([{ inside: true, floor: 2, city: "Seoul" }]) } },
  { name: "a whole list of objects", query: { places: q.eq([{ inside: false, floor: 1, city: "Busan" }]) } },
  { name: "has on a list inside an object", query: { "place.guests": q.has("ann") } },
  { name: "a whole list inside an object", query: { "place.guests": ["ann", "bo"] } },
  { name: "no list inside an object", query: { "place.guests": null } },
  { name: "a map in another order", query: { labels: { a: "1", b: "2" } } },
  {
    name: "a map given as a Map",
    query: {
      labels: new Map([
        ["a", "1"],
        ["b", "2"],
      ]) as unknown as Record<string, string>,
    },
  },
  { name: "contains", query: { note: q.contains("hello") } },
  { name: "contains folds ASCII only", query: { note: q.contains("é") } },
  { name: "contains takes % as text", query: { note: q.contains("%") } },
  { name: "contains takes _ as text", query: { note: q.contains("o_") } },
  { name: "lt on a string compares bytes", query: { title: q.lt("beta") } },
  { name: "between strings", query: { title: q.between("A", "b") } },
  { name: "operator shorthand", query: { score: { gte: 7, lt: 42 } } },
  { name: "all", query: q.all({ status: "active" }, { score: q.gte(10) }) },
  { name: "any", query: q.any({ status: "draft" }, { tags: q.has("cold") }) },
  { name: "not", query: q.not({ status: "active" }) },
  { name: "not over any", query: q.not(q.any({ status: "draft" }, { score: q.gt(40) })) },
  { name: "nested groups", query: q.all(q.any({ ownerId: "u1" }, { ownerId: "u2" }), q.not({ score: 0 })) },
  { name: "base column compare", query: { createdAt: q.gt(dayjs(0)) } },
  { name: "empty group", query: q.all() },
  { name: "eq on a field named kind", query: { kind: "video" } },
  { name: "eq on kind with a node's name", query: { kind: "all" } },
  { name: "kind beside another field", query: { kind: "image", status: "active" } },
  { name: "oneOf on kind", query: { kind: q.oneOf(["video", "all"]) } },
  { name: "kind inside a group", query: q.any({ kind: "video" }, { kind: "op", score: 1 }) },
  { name: "not eq on a field that can be empty", query: q.not({ note: "goodbye" }) },
  { name: "not ne on a field that can be empty", query: q.not({ note: q.ne("goodbye") }) },
  { name: "not gt on a field that can be empty", query: q.not({ rating: q.gt(1) }) },
  { name: "not between on a date that can be empty", query: q.not({ dueAt: q.between(dayjs(0), dayjs(6_000)) }) },
  { name: "not oneOf on a field that can be empty", query: q.not({ note: q.oneOf(["goodbye", "kept"]) }) },
  { name: "not notOneOf on a field that can be empty", query: q.not({ note: q.notOneOf(["goodbye"]) }) },
  { name: "not contains on a field that can be empty", query: q.not({ note: q.contains("goodbye") }) },
  { name: "not an operator shorthand", query: q.not({ rating: { gte: 1, lt: 9 } }) },
  { name: "not all of two, one of them unknown", query: q.not(q.all({ note: "goodbye" }, { score: q.gt(5) })) },
  { name: "not any of two, one of them unknown", query: q.not(q.any({ note: "goodbye" }, { score: q.gt(5) })) },
  { name: "not two fields of one object", query: q.not({ note: "goodbye", score: 7 }) },
  { name: "not not", query: q.not(q.not({ note: q.ne("goodbye") })) },
  { name: "not empty", query: q.not(q.empty("note")) },
  { name: "not a whole object", query: q.not({ place: { floor: 2, inside: true, city: "Seoul" } }) },
  { name: "not ne with a whole object", query: q.not({ place: q.ne({ floor: 2, inside: true, city: "Seoul" }) }) },
  { name: "not oneOf objects", query: q.not({ place: q.oneOf([{ floor: 2, inside: true, city: "Seoul" }]) }) },
  { name: "not a path in an object", query: q.not({ "place.city": "Seoul" }) },
  { name: "not a whole list that can be empty", query: q.not({ marks: ["x", "y"] }) },
  { name: "not has on a list that can be empty", query: q.not({ marks: q.has("x") }) },
  { name: "not notOneOf on a list that can be empty", query: q.not({ marks: q.notOneOf(["x"]) }) },
  { name: "oneOf with a null", query: { rating: q.oneOf([3, null]) } },
  { name: "oneOf with a null alone", query: { note: q.oneOf([null]) } },
  { name: "oneOf with a null on a boolean's default", query: { archived: q.oneOf([true, null]) } },
  { name: "oneOf with a null on a date", query: { dueAt: q.oneOf([dayjs(5_000), null]) } },
  {
    name: "oneOf with a null and an object",
    query: { place: q.oneOf([{ floor: 1, inside: false, city: "Busan" }, null]) },
  },
  { name: "oneOf with a null on a base column", query: { removedAt: q.oneOf([null]) } },
  { name: "oneOf with a null on a list", query: { marks: q.oneOf(["x", null]) } },
  { name: "not oneOf with a null", query: q.not({ rating: q.oneOf([3, null]) }) },
  { name: "notOneOf with a null", query: { rating: q.notOneOf([3, null]) } },
  { name: "notOneOf with a null on a list", query: { marks: q.notOneOf(["x", null]) } },
  { name: "oneOf with a null alone on a list", query: { marks: q.oneOf([null]) } },
  { name: "not oneOf with a null on a list", query: q.not({ marks: q.oneOf(["x", null]) }) },
  { name: "not oneOf with a null alone", query: q.not({ note: q.oneOf([null]) }) },
  { name: "not notOneOf with a null", query: q.not({ rating: q.notOneOf([3, null]) }) },
  { name: "oneOf with a null as shorthand", query: { note: { oneOf: ["kept", null] } } },
  { name: "oneOf passes over undefined", query: { note: q.oneOf(["kept", undefined]) } },
  { name: "not oneOf passes over undefined", query: q.not({ note: q.oneOf(["kept", undefined]) }) },
  { name: "below infinity", query: { rating: q.lt(Number.POSITIVE_INFINITY) } },
  { name: "above infinity", query: { rating: q.gt(Number.POSITIVE_INFINITY) } },
  { name: "above minus infinity", query: { rating: { gt: Number.NEGATIVE_INFINITY } } },
  { name: "null on a list", query: { marks: null } },
  { name: "has null", query: { marks: q.has(null) } },
  { name: "not has null", query: q.not({ marks: q.has(["x", null]) }) },
  { name: "a place in a list", query: { "tags.0": "hot" } },
  { name: "a place written with a zero before it", query: { "tags.01": "cold" } },
  { name: "not a place in a list", query: q.not({ "tags.0": "hot" }) },
  { name: "ne at a place", query: { "tags.0": q.ne("hot") } },
  { name: "null at a place", query: { "tags.1": null } },
  { name: "empty at a place", query: q.empty("tags.0") },
  { name: "oneOf at a place", query: { "tags.1": q.oneOf(["new", "cold", null]) } },
  { name: "notOneOf at a place", query: { "tags.0": q.notOneOf(["new"]) } },
  { name: "contains at a place", query: { "tags.0": q.contains("O") } },
  { name: "a place past the end", query: { "tags.7": "hot" } },
  { name: "null past the end", query: { "tags.7": null } },
  { name: "a place past every list", query: { "tags.4294967296": "hot" } },
  { name: "null past every list", query: { "tags.99999999999999999999": null } },
  { name: "a field of an object at a place", query: { "places.1.city": "Busan" } },
  { name: "a range on a field at a place", query: { "places.0.floor": q.gt(1) } },
  { name: "a boolean at a place", query: { "places.0.inside": false } },
  { name: "a field no object has at a place", query: { "places.0.name": null } },
  { name: "a whole object at a place", query: { "places.0": { city: "Busan", floor: 1, inside: false } } },
  { name: "a place in a list inside an object", query: { "place.guests.1": "bo" } },
  { name: "a place in a list in a list", query: { "grid.0.1": "b" } },
  { name: "a whole list at a place", query: { "grid.1": ["c"] } },
  { name: "has at a place", query: { "grid.0": q.has(["b", "a"]) } },
  { name: "a number that is a key of a map", query: { "labels.0": "zero" } },
  { name: "a number in the key of a map of lists", query: { "stops.mon.0": q.has("y") } },
  { name: "no key of a map of lists", query: { "stops.mon.1": null } },
];

const describeDriver = (kind: SqlDriverKind) => {
  describe(`query evaluator matches SQL (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    let all: { id: string; row: ReturnType<typeof DocumentQueryEvaluator.rowViewOf> }[] = [];
    const evaluator = new DocumentQueryEvaluator(ParityFull[FIELD_META]);

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = new SqlDocumentStore(
        driver.database,
        parityConstant,
        parityDatabase,
        new DocumentSchema(),
        driver.dialect,
      );
      await store.ensure();
      for (const seed of seeds) await store.create({ ...seed });
      const created = await store.find({}, { skip: null, limit: null });
      // Picked by title: seeds created in one millisecond tie on `createdAt`, and Postgres orders ties arbitrarily.
      await store.remove(created.find(({ title }) => title === "delta")?.id as string);
      all = (await store.find({}, { skip: null, limit: null, withRemoved: true })).map((doc) => ({
        id: doc.id as string,
        row: DocumentQueryEvaluator.rowViewOf(doc as unknown as Record<string, unknown>),
      }));
    });
    afterAll(async () => {
      await driver?.close();
    });

    test("every seed is readable", () => {
      expect(all).toHaveLength(seeds.length);
    });

    test("a field named kind is a field, in a read and in an upsert's inserted row", async () => {
      const titles = async (query: DocumentQuery) =>
        (await store.find(query, { skip: null, limit: null })).map(({ title }) => title).sort();
      expect(await titles({ kind: "video" })).toEqual(["beta", "epsilon"]);
      expect(await titles({ kind: "all" })).toEqual(["zeta"]);
      const { upsertedId } = await store.updateOneByQuery(
        { kind: "audio", title: "eta" },
        { score: 5 },
        { upsert: true },
      );
      expect(await store.find({ id: upsertedId })).toMatchObject([{ kind: "audio", title: "eta", score: 5 }]);
      await store.remove(upsertedId as string);
    });

    test("a condition the compiler refuses, the evaluator refuses too", async () => {
      const [requested] = InputParser.parse(Any, 0, [{ ne: "nobody" }], { key: "args" }) as [string];
      const refused: DocumentQuery[] = [
        { score: q.any() },
        q.any({ title: "alpha" }, { score: q.not({ title: "alpha" }) }),
        { status: requested },
        JSON.parse('{"kind":"raw","sql":"1 = 1","params":[]}'),
        { rating: q.gt(null) },
        { rating: q.lte(undefined) },
        { rating: q.gte(Number.NaN) },
        { createdAt: q.lt(null) },
        { dueAt: q.gt(dayjs("no date")) },
        { rating: q.between(null, 3) },
        { rating: q.between(1, undefined) },
        { rating: { gte: 1, lt: undefined } },
        q.not(q.any({ title: "alpha" }, { rating: q.gt(null) })),
        { note: q.ne(undefined) },
        { note: q.eq(undefined) },
        { note: q.notOneOf(["kept", undefined]) },
        { note: q.notOneOf([null]) },
        { marks: { notOneOf: [null, null] } },
        q.not({ note: q.notOneOf([null]) }),
      ];
      for (const query of refused) {
        await expect(store.find(query)).rejects.toThrow();
        expect(() => {
          for (const { row } of all) evaluator.evaluate(query, row);
        }).toThrow();
        expect(DocumentQueryEvaluator.unevaluableReason(query)).not.toBeNull();
      }
    });

    test("a path into a list of objects, and a single value for a list in one, are refused by name", async () => {
      const refusals: [query: DocumentQuery, message: string][] = [
        [{ "places.city": "Seoul" }, '"places.city" goes through the list "places"'],
        [{ "places.city": q.ne("Seoul") }, '"places.city" goes through the list "places"'],
        [{ "places.city": null }, '"places.city" goes through the list "places"'],
        [q.not({ "places.city": q.oneOf(["Busan", "Seoul"]) }), '"places.city" goes through the list "places"'],
        [{ "places.city": q.notOneOf(["Jeju"]) }, '"places.city" goes through the list "places"'],
        [q.any({ title: "alpha" }, q.empty("places.city")), '"places.city" goes through the list "places"'],
        [{ "place.guests": "ann" }, '"place.guests" is a list inside an object'],
        [{ "place.guests": q.oneOf(["ann"]) }, '"place.guests" is a list inside an object'],
        [{ "tags.-1": "hot" }, '"tags.-1" goes through the list "tags"'],
        [{ "grid.0.x": "a" }, '"grid.0.x" goes through the list "grid.0"'],
        [{ "grid.0": "a" }, '"grid.0" is a list inside another'],
        [{ "places.0.guests": "ann" }, '"places.0.guests" is a list inside an object'],
      ];
      for (const [query, message] of refusals) await expect(store.find(query)).rejects.toThrow(message);
    });

    test("the evaluator reads a path below a list as a field without a value", () => {
      const row = DocumentQueryEvaluator.rowViewOf({ id: "a", places: [{ city: "Busan" }] });
      expect(evaluator.evaluate({ "places.city": null }, row)).toBe(true);
      for (const query of [{ "places.city": "Busan" }, { "places.city": q.notOneOf(["Jeju"]) }])
        for (const asked of [query, q.not(query)]) expect(evaluator.evaluate(asked, row)).toBe(false);
    });

    for (const { name, query } of cases) {
      test(name, async () => {
        const wrapped = q.all(q.empty("removedAt"), query);
        const fromSql = (await store.find(wrapped, { skip: null, limit: null, withRemoved: true }))
          .map((doc) => doc.id)
          .sort((a, b) => a.localeCompare(b));
        const fromEvaluator = all
          .filter(({ row }) => evaluator.evaluate(wrapped, row))
          .map(({ id }) => id)
          .sort((a, b) => a.localeCompare(b));
        expect(fromEvaluator).toEqual(fromSql);
      });
    }
  });
};

for (const kind of ConformanceEnv.sqlDrivers("query evaluator parity")) describeDriver(kind);
