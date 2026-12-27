import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dayjs, FIELD_META, Float, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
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

class DrawnPlace extends via((f) => ({ city: f(String), floor: f(Int).optional() })) {}
ConstantRegistry.buildScalar("drawnPlace", DrawnPlace, { DrawnPlace });
class DrawnInput extends via((f) => ({
  title: f(String),
  status: f(String).optional(),
  score: f(Int).optional(),
  ratio: f(Float).optional(),
  open: f(Boolean).optional(),
  dueAt: f(Date).optional(),
  tags: f([String], { default: [] }),
  nums: f([Int]).optional(),
  place: f(DrawnPlace).optional(),
  labels: f(Map, { of: String }).optional(),
})) {}
class DrawnObject extends via(DrawnInput, () => ({})) {}
class DrawnLight extends via(DrawnObject, ["title"] as const, () => ({})) {}
class DrawnFull extends via(DrawnObject, DrawnLight, () => ({})) {}
class DrawnInsight extends via(DrawnFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const drawnConstant = ConstantRegistry.buildModel(
  "drawnParity",
  DrawnInput,
  DrawnObject,
  DrawnFull,
  DrawnLight,
  DrawnInsight,
  { DrawnInput, DrawnObject, DrawnFull, DrawnLight, DrawnInsight },
);
class DrawnFilter extends from(DrawnFull, () => ({ query: {}, sort: {} })) {}
class DrawnDoc extends by(DrawnFull) {}
class DrawnModel extends into(DrawnDoc, DrawnFilter, drawnConstant, () => ({})) {}
const drawnDatabase = DatabaseRegistry.buildModel(
  "drawnParity",
  DrawnInput as unknown as DatabaseCls<InstanceType<typeof DrawnInput>>,
  DrawnDoc,
  DrawnModel,
  DrawnObject,
  DrawnInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  DrawnFilter,
);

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

const texts = ["a", "A", "b", "é", "É", "100%", "a_b", "a\\b", "5", "10", "한글", "😀", "\uffee", "", "null", `a'b"`];
const ints = [0, 1, -1, 2, 5, 10, 2 ** 53, -5];
const floats = [0, 0.1, 0.1 + 0.2, 1.5, -2.25, 1e21, 1e-7, 1];
const dates = [0, 1_000, 5_000, -1_000, 1.7e12].map((at) => dayjs(at));
const cities = ["Seoul", "Busan"];
const scalars: [path: string, values: readonly unknown[]][] = [
  ["title", texts],
  ["status", texts],
  ["score", ints],
  ["ratio", floats],
  ["open", [true, false]],
  ["dueAt", dates],
  ["place.city", cities],
  ["place.floor", ints],
  ["nums.1", ints],
];
const inside = ["labels.x", "labels.0", "tags.0", "tags.2"];
const lists: [path: string, values: readonly unknown[]][] = [
  ["tags", texts],
  ["nums", ints],
];

const docOf = (dice: Dice) => {
  //? A field that can be empty is left out, stored as a null, or set.
  const maybe = <T>(field: string, value: () => T): Record<string, T | null> => {
    const roll = dice.upTo(5);
    return roll === 0 ? {} : { [field]: roll === 1 ? null : value() };
  };
  return {
    title: dice.of(texts),
    ...maybe("status", () => dice.of(texts)),
    ...maybe("score", () => dice.of(ints)),
    ...maybe("ratio", () => dice.of(floats)),
    ...maybe("open", () => dice.of([true, false])),
    ...maybe("dueAt", () => dice.of(dates)),
    tags: dice.some(texts, 3),
    ...maybe("nums", () => dice.some(ints, 3)),
    ...maybe("place", () => ({ city: dice.of(cities), ...maybe("floor", () => dice.of([1, 2])) })),
    ...maybe("labels", () => new Map([[dice.of(["x", "y", "0"]), dice.of(texts)]])),
  };
};

const listed = (dice: Dice, values: readonly unknown[]) => dice.some([...values, null], 3);
//? One that holds nothing but nulls is refused.
const barred = (dice: Dice, values: readonly unknown[]) => {
  const drawn = listed(dice, values);
  return q.notOneOf(drawn.every((value) => value === null) ? [] : drawn);
};
const conditionOf = (dice: Dice): unknown => {
  if (!dice.upTo(4)) {
    const [path, values] = dice.of(lists);
    const value = () => dice.of(values);
    const condition = [
      value,
      () => null,
      () => dice.some(values, 2),
      () => q.has(value()),
      () => q.has([value(), value()]),
      () => q.oneOf(listed(dice, values)),
      () => barred(dice, values),
      () => q.ne(dice.some(values, 2)),
      () => dice.of([q.eq, q.ne])(value()),
    ];
    return { [path]: dice.of(condition)() };
  }
  if (!dice.upTo(8)) {
    const place = () => ({ city: dice.of(cities), floor: dice.of([1, 2, null]) });
    return dice.of([
      () => ({ place: place() }),
      () => ({ place: q.ne(place()) }),
      () => ({ place: q.oneOf([place(), dice.of([null, place()])]) }),
      () => ({ place: q.notOneOf([place(), dice.of([null, place()])]) }),
      () => ({ [dice.of(inside)]: dice.of([q.eq, q.ne, q.contains])(dice.of(texts)) }),
      () => ({ [dice.of(inside)]: dice.upTo(2) ? q.oneOf(listed(dice, texts)) : barred(dice, texts) }),
    ])();
  }
  const [path, values] = dice.of(scalars);
  const value = () => dice.of(values);
  const condition = [
    value,
    () => dice.of([q.eq, q.ne])(dice.of([...values, null])),
    () => dice.of([q.gt, q.gte, q.lt, q.lte])(value()),
    () => q.between(value(), value()),
    () => q.oneOf(listed(dice, values)),
    () => barred(dice, values),
    () => ({ gte: value(), lte: value() }),
    () => ({ empty: true }),
    () => (values === texts ? q.contains(dice.of(texts)) : null),
  ];
  return { [path]: dice.of(condition)() };
};
const queryOf = (dice: Dice, depth = 0): DocumentQuery => {
  const roll = depth > 2 ? 0 : dice.upTo(10);
  if (roll < 4) return conditionOf(dice) as DocumentQuery;
  if (roll < 5) return Object.assign({}, conditionOf(dice), conditionOf(dice)) as DocumentQuery;
  if (roll < 8) return dice.of([q.all, q.any])(queryOf(dice, depth + 1), queryOf(dice, depth + 1));
  return q.not(queryOf(dice, depth + 1));
};

//? What a row holds that was written while the field was no list yet.
const singled = (dice: Dice, doc: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(doc).map(([field, value]) => [
      field,
      Array.isArray(value) && value.length && dice.upTo(2) ? value[0] : value,
    ]),
  );
const placeInList = /"(tags|nums)\.\d"/;

const describeDriver = (kind: SqlDriverKind) => {
  describe(`query evaluator matches SQL over drawn queries (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    let rows: { id: string; row: ReturnType<typeof DocumentQueryEvaluator.rowViewOf> }[] = [];
    const evaluator = new DocumentQueryEvaluator(DrawnFull[FIELD_META]);

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = new SqlDocumentStore(driver.database, drawnConstant, drawnDatabase, new DocumentSchema(), driver.dialect);
      await store.ensure();
      const dice = new Dice(20261225);
      await store.createMany(Array.from({ length: 80 }, () => docOf(dice)));
      rows = (await store.find({})).map((doc) => ({
        id: doc.id as string,
        row: DocumentQueryEvaluator.rowViewOf(doc),
      }));
    });
    afterAll(async () => {
      await driver?.close();
    });

    for (const seed of [1, 2, 3, 4])
      test(`answers the same rows, seed ${seed}`, async () => {
        const dice = new Dice(seed);
        const wrong: string[] = [];
        for (let round = 0; round < 250; round++) {
          const query = queryOf(dice);
          const fromSql = (await store.findIds(query)).sort().join();
          const inMemory = rows.filter(({ row }) => evaluator.evaluate(query, row)).map(({ id }) => id);
          if (inMemory.sort().join() !== fromSql) wrong.push(JSON.stringify(query));
        }
        expect(wrong).toEqual([]);
      });

    test("answers the same rows where some hold one value in place of a list", async () => {
      const dice = new Dice(5);
      const exported = await store.exportRows("", 100);
      await store.purgeManyByQuery({ createdAt: q.gte(0) });
      await store.importRows(exported.map((row) => ({ ...row, _doc: singled(dice, row._doc) })));
      const views = (await store.find({})).map((doc) => ({
        id: doc.id as string,
        row: DocumentQueryEvaluator.rowViewOf(doc),
      }));
      const wrong: string[] = [];
      for (let round = 0; round < 500; round++) {
        const query = queryOf(dice);
        if (placeInList.test(JSON.stringify(query))) continue;
        const fromSql = (await store.findIds(query)).sort().join();
        const inMemory = views.filter(({ row }) => evaluator.evaluate(query, row)).map(({ id }) => id);
        if (inMemory.sort().join() !== fromSql) wrong.push(JSON.stringify(query));
      }
      expect(wrong).toEqual([]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("query evaluator parity over drawn queries")) describeDriver(kind);
