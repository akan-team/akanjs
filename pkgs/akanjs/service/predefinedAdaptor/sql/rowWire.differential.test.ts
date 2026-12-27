import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { Any, type Cls, Float, ID, Int } from "akanjs/base";
import { type ConstantModel, ConstantRegistry, serialize, via } from "akanjs/constant";
import { by, type DatabaseModel, DatabaseRegistry, DocumentSchema, from, into } from "akanjs/document";
import { ReturnResolver } from "../../../signal/returnResolver";
import { BunSqliteClient } from "./driver/bunSqlite";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { DocumentDatabaseOwner } from "./types";

const seedOf = (seed: number) => {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (max: number) => Math.floor(next() * max);
  return {
    below,
    pick: <T>(items: readonly T[]) => items[below(items.length)] as T,
    chance: (p: number) => next() < p,
  };
};
type Random = ReturnType<typeof seedOf>;

//? The models here are declared from data, which the builders' inference has nothing to say about.
const modelVia = via as unknown as (...parts: any[]) => new () => object;
const docBy = by as unknown as (model: unknown) => new () => object;
const filterFrom = from as unknown as (...parts: any[]) => new () => object;
const modelInto = into as unknown as (...parts: any[]) => new () => object;
const buildConstant = ConstantRegistry.buildModel.bind(ConstantRegistry) as unknown as (
  ...parts: unknown[]
) => ConstantModel;
const buildDatabase = DatabaseRegistry.buildModel.bind(DatabaseRegistry) as unknown as (
  ...parts: unknown[]
) => DatabaseModel;

class WireGeo extends modelVia((f: any) => ({
  type: f(String, { default: "Point" }),
  lat: f(Float),
  at: f(Date).optional(),
  tags: f([String]),
  code: f.secret(String),
  extra: f(Any).optional(),
  marks: f(Map, { of: Date, default: () => new Map() }),
})) {}
ConstantRegistry.buildScalar("wireGeo", WireGeo as never, { WireGeo } as never);
class WirePlace extends modelVia((f: any) => ({
  name: f(String, { default: "" }),
  geo: f(WireGeo),
  geos: f([WireGeo]),
})) {}
ConstantRegistry.buildScalar("wirePlace", WirePlace as never, { WirePlace } as never);

const secret = "TOP-SECRET";
const strings = [
  "",
  "plain",
  'q"uo\\te',
  "한글 é 😀",
  "\u2028\u2029\u007f",
  "line\nbreak\t\u0001",
  "\ud800 lone",
  "null",
  "[1,2]",
  "1e5",
];
const ints = [0, -0, 1, -7, 2 ** 53 - 1, -(2 ** 53 - 1)];
const floats = [...ints, 0.1 + 0.2, 1e21, 1e-7, 5e-324, 1.7976931348623157e308, 123456789.123];
const dates = [0, -1, 1, 1.7e12, 1.7e12 + 0.5, 8.64e15, -8.64e15, 253402300800000];
const ids = ["", "0123456789abcdefABCDEF01", "ffffffffffffffffffffffff"];
const anys = [
  {},
  [],
  "text",
  0,
  false,
  { b: 1, a: { 2: "x", 1: [null, { t: "한" }] } },
  [1, [null]],
  { toJSON: 1, __proto__x: 2 },
];
const oddities = [
  null,
  "",
  "2024-01-02T03:04:05.000Z",
  "17",
  17,
  1.5,
  true,
  "yes",
  {},
  [],
  [null],
  [[1]],
  { lat: 1 },
  1e300,
  9e15,
];

const geo = (r: Random) => ({
  type: r.pick(strings),
  lat: r.pick(floats),
  ...(r.chance(0.7) ? { at: r.chance(0.2) ? null : r.pick(dates) } : {}),
  ...(r.chance(0.8) ? { tags: [r.pick(strings)] } : {}),
  ...(r.chance(0.5) ? { code: secret } : {}),
  ...(r.chance(0.5) ? { extra: r.pick(anys) } : {}),
  marks: { a: r.pick(dates), 7: r.pick(dates), 'k"': null },
  undeclared: secret,
});
const place = (r: Random) => ({
  name: r.pick(strings),
  geo: geo(r),
  geos: Array.from({ length: r.below(3) }, () => geo(r)),
});

interface Kind {
  declare: (f: any) => any;
  value: (r: Random) => unknown;
  direct?: false;
}
const listOf = (items: readonly unknown[]) => (r: Random) => Array.from({ length: r.below(4) }, () => r.pick(items));
const kinds: Record<string, Kind> = {
  string: { declare: (f) => f(String), value: (r) => r.pick(strings) },
  stringBlank: { declare: (f) => f(String, { default: "" }), value: (r) => r.pick(strings) },
  stringDefault: { declare: (f) => f(String, { default: 'd"ef' }), value: (r) => r.pick(strings) },
  stringOptional: { declare: (f) => f(String).optional(), value: (r) => r.pick(strings) },
  stringOptionalDefault: { declare: (f) => f(String, { default: "x" }).optional(), value: (r) => r.pick(strings) },
  stringThunk: { declare: (f) => f(String, { default: () => "made" }), value: (r) => r.pick(strings) },
  id: { declare: (f) => f(ID), value: (r) => r.pick(ids) },
  idOptional: { declare: (f) => f(ID).optional(), value: (r) => r.pick(ids) },
  int: { declare: (f) => f(Int, { default: 3 }), value: (r) => r.pick(ints) },
  intOptional: { declare: (f) => f(Int).optional(), value: (r) => r.pick(ints) },
  float: { declare: (f) => f(Float), value: (r) => r.pick(floats) },
  floatOptional: { declare: (f) => f(Float).optional(), value: (r) => r.pick(floats) },
  boolean: { declare: (f) => f(Boolean, { default: true }), value: (r) => r.chance(0.5) },
  booleanOptional: { declare: (f) => f(Boolean).optional(), value: (r) => r.chance(0.5) },
  date: { declare: (f) => f(Date), value: (r) => r.pick(dates) },
  dateOptional: { declare: (f) => f(Date).optional(), value: (r) => r.pick(dates) },
  any: { declare: (f) => f(Any), value: (r) => r.pick(anys) },
  anyThunk: { declare: (f) => f(Any, { default: () => ({ made: 1 }) }), value: (r) => r.pick(anys) },
  anyShared: { declare: (f) => f(Any, { default: { shared: 1 } }), value: (r) => r.pick(anys) },
  strings: { declare: (f) => f([String]), value: listOf(strings) },
  stringsOptional: { declare: (f) => f([String]).optional(), value: listOf(strings) },
  stringsDefault: { declare: (f) => f([String], { default: ["a", "b"] }), value: listOf(strings) },
  idList: { declare: (f) => f([ID]), value: listOf(ids) },
  dates: { declare: (f) => f([Date]), value: listOf(dates) },
  matrix: { declare: (f) => f([[Float]]), value: (r) => [listOf(floats)(r), listOf(floats)(r)] },
  anyList: { declare: (f) => f([Any]), value: listOf(anys) },
  map: {
    declare: (f) => f(Map, { of: Int, default: () => new Map() }),
    value: (r) => ({ z: r.pick(ints), 3: r.pick(ints), a: 1 }),
  },
  mapDates: { declare: (f) => f(Map, { of: Date }).optional(), value: (r) => ({ z: r.pick(dates), 3: r.pick(dates) }) },
  mapDateLists: { declare: (f) => f(Map, { of: [Date] }).optional(), value: (r) => ({ z: [r.pick(dates)], 3: [] }) },
  mapText: { declare: (f) => f(Map, { of: [String] }).optional(), value: (r) => ({ z: [r.pick(strings)] }) },
  scalar: { declare: (f) => f(WireGeo), value: geo },
  scalarOptional: { declare: (f) => f(WireGeo).optional(), value: geo },
  scalars: { declare: (f) => f([WireGeo]), value: (r) => [geo(r), geo(r)] },
  scalarDeep: { declare: (f) => f(WirePlace), value: place },
  secret: { declare: (f) => f.secret(String), value: () => secret },
  hidden: { declare: (f) => f.hidden(String), value: () => secret },
  hiddenDefault: { declare: (f) => f.hidden(String, { default: secret }), value: () => secret },
  hiddenScalar: { declare: (f) => f.hidden(WireGeo), value: () => ({ type: secret }) },
  visual: { declare: (f) => f.visual(String), value: (r) => r.pick(strings) },
};

class Owner {
  readonly #meta = new Map<string, string>();
  constructor(readonly client: BunSqliteClient) {}
  getConnection() {
    return this.client;
  }
  getSearchIndex() {
    return null;
  }
  getMeta(key: string) {
    return this.#meta.get(key);
  }
  async setMeta(key: string, value: string) {
    this.#meta.set(key, value);
  }
  listMeta() {
    return [];
  }
  async deleteMeta(key: string) {
    this.#meta.delete(key);
  }
  async afterCommit(fn: () => unknown) {
    await fn();
  }
}

let models = 0;
let rowId = 0;
const modelOf = async (
  declared: Record<string, (f: any) => any>,
  picked: readonly string[] = Object.keys(declared),
  docMembers: PropertyDescriptorMap = {},
) => {
  const refName = `wireModel${++models}`;
  class Input extends modelVia((f: any) =>
    Object.fromEntries(Object.entries(declared).map(([key, declare]) => [key, declare(f)])),
  ) {}
  class Obj extends modelVia(Input, () => ({})) {}
  class Light extends modelVia(Obj, picked, () => ({})) {}
  class Full extends modelVia(Obj, Light, () => ({})) {}
  class Insight extends modelVia(Full, (f: any) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
  const constant = buildConstant(refName, Input, Obj, Full, Light, Insight, {
    Input,
    Obj,
    Full,
    Light,
    Insight,
  });
  class Filter extends filterFrom(Full, () => ({ query: {}, sort: {} })) {}
  class Doc extends docBy(Full) {}
  Object.defineProperties(Doc.prototype, docMembers);
  class Model extends modelInto(Doc, Filter, constant, () => ({})) {}
  const database = buildDatabase(refName, Input, Doc, Model, Obj, Insight, Filter);
  const db = new Database(":memory:", { strict: true });
  const store = new SqlDocumentStore(
    new Owner(new BunSqliteClient(db)) as unknown as DocumentDatabaseOwner,
    constant,
    database,
    new DocumentSchema(),
  );
  await store.ensure();
  const light = constant.light as unknown as Cls;
  const insert = (doc: unknown, at: { id?: string; createdAt?: number | string } = {}) =>
    db
      .query(`INSERT INTO "${refName}" ("id","createdAt","updatedAt","removedAt","_doc") VALUES (?,?,?,NULL,?)`)
      .run(
        at.id ?? (++rowId).toString(16).padStart(24, "0"),
        at.createdAt ?? 1.7e12,
        1.6e12 + 1,
        typeof doc === "string" ? doc : JSON.stringify(doc),
      );
  const clear = () => db.run(`DELETE FROM "${refName}"`);
  const select = Object.fromEntries([...picked, "id", "createdAt", "updatedAt", "removedAt"].map((key) => [key, true]));
  const byDocuments = async () => {
    try {
      const docs = await store.find({}, { select, sort: { id: 1 } });
      const none = { registry: {} as never, live: {} as never };
      const resolved = await ReturnResolver.resolveReturn(docs, { returnRef: light as never, arrDepth: 1, ...none });
      return await Response.json(serialize(light as never, 1, resolved, "object", {})).text();
    } catch {
      return null;
    }
  };
  const byRows = async () => (await store.textReader(light)?.({}, { sort: { id: 1 } })) ?? null;
  return { store, light, db, insert, clear, byDocuments, byRows };
};
type Declared = Record<string, (f: any) => any>;

describe("a list answered from its rows", () => {
  test("is the document path's bytes, or is left to it", async () => {
    const names = Object.keys(kinds);
    const tally = { answered: 0, left: 0, refused: 0, wrong: [] as string[] };
    for (let seed = 1; seed <= 120; seed++) {
      const r = seedOf(seed);
      const fields = Object.fromEntries(
        Array.from({ length: 1 + r.below(12) }, (_, at) => [`f${at}`, kinds[r.pick(names)] as Kind]),
      );
      const picked = Object.keys(fields).filter(() => r.chance(0.85));
      const model = await modelOf(
        Object.fromEntries(Object.entries(fields).map(([key, { declare }]) => [key, declare])) as Declared,
        picked.length ? picked : ["f0"],
      );
      for (let round = 0; round < 14; round++) {
        model.clear();
        const [gap, odd] = [r.pick([0, 0, 0.15]), r.pick([0, 0, 0, 0.05])];
        for (let row = r.below(4); row >= 0; row--) {
          const doc: Record<string, unknown> = { undeclared: secret };
          for (const [key, { value }] of Object.entries(fields).reverse()) {
            if (r.chance(gap)) continue;
            doc[key] = r.chance(gap) ? null : r.chance(odd) ? r.pick(oddities) : value(r);
          }
          model.insert(doc);
        }
        const [expected, got] = [await model.byDocuments(), await model.byRows()];
        //? A row the wire refused rests it; the next round asks again.
        if (got === null) for (let rest = 0; rest < 100; rest++) model.store.textReader(model.light);
        if (got === null) tally.left += 1;
        else if (got === expected) tally.answered += 1;
        else tally.wrong.push(`seed ${seed} round ${round}\n${expected}\n${got}`);
        if (expected === null) tally.refused += 1;
        if (got?.includes(secret)) tally.wrong.push(`seed ${seed} leaked`);
      }
      model.db.close();
    }
    expect(tally.wrong).toEqual([]);
    expect(tally.answered).toBeGreaterThan(500);
    expect(tally.left).toBeGreaterThan(100);
    expect(tally.refused).toBeGreaterThan(20);
  }, 60_000);

  test("writes every kind of field itself when its value is an ordinary one", async () => {
    const r = seedOf(7);
    for (const [name, { declare, value }] of Object.entries(kinds)) {
      const model = await modelOf({ field: declare });
      for (let row = 0; row < 12; row++) model.insert({ field: value(r) });
      const text = await model.byRows();
      expect([name, text]).toEqual([name, await model.byDocuments()]);
      expect([name, text === null]).toEqual([name, false]);
      expect(text).not.toContain(secret);
      model.db.close();
    }
  });

  test.each([
    ["models", WireGeo, geo],
    ["lists of models", [WireGeo], (r: Random) => [geo(r), geo(r)]],
  ])("leaves a Map of %s to the documents", async (_name, of, value) => {
    const r = seedOf(11);
    const model = await modelOf({ field: (f) => f(Map, { of }), name: (f) => f(String) });
    model.insert({ name: "n", field: { a: value(r), b: value(r) } });
    expect(await model.byRows()).toBeNull();
    const text = await model.byDocuments();
    expect(text).toContain('"field":{"a":');
    expect(text).not.toContain(secret);
  });

  test("answers an empty list, base columns alone and text another writer spaced or escaped", async () => {
    const model = await modelOf({ name: (f) => f(String), count: (f) => f(Int).optional() });
    expect(await model.byRows()).toBe("[]");
    model.insert('{ "name" : "\\u00e9\\/", "count" : 1.0 , "name2": 1 }');
    const text = await model.byRows();
    expect(text).toContain('"name":"é/","count":1}');
    expect(text).toBe(await model.byDocuments());
  });

  test.each([
    ["createdAt held as text", {}, { createdAt: "2024-01-02T03:04:05.000Z" }],
    ["an id of another shape", {}, { id: "not-an-id" }],
  ])("leaves %s to the documents", async (_name, doc, at) => {
    const model = await modelOf({ name: (f) => f(String, { default: "n" }) });
    model.insert(doc, at);
    expect(await model.byRows()).toBeNull();
  });

  test("rests after a row it could not write, then asks again", async () => {
    const model = await modelOf({ name: (f) => f(String, { default: () => "made" }) });
    model.insert({});
    expect(model.store.textReader(model.light)).not.toBeNull();
    expect(await model.byRows()).toBeNull();
    model.clear();
    for (let list = 0; list < 100; list++) expect(model.store.textReader(model.light)).toBeNull();
    expect(await model.byRows()).toBe("[]");
  });

  test("never starts where a document would answer differently from its row", async () => {
    const plain: Declared = { name: (f) => f(String) };
    const getter = { get: () => "computed", set: () => undefined, configurable: true };
    expect(await (await modelOf(plain, ["name"], { name: getter })).byRows()).toBeNull();
    const { store, light } = await modelOf(plain);
    expect(store.textReader(light)).not.toBeNull();
    store.hydrate = (data) => data as never;
    expect(store.textReader(light)).toBeNull();
    expect(await (await modelOf({ "1st": (f) => f(String) })).byRows()).toBeNull();
    expect(await (await modelOf({ save: (f) => f(String) })).byRows()).toBeNull();
  });
});
