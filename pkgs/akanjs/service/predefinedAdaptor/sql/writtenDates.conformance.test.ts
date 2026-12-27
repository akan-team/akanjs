import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { dayjs, Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentId,
  createDocumentUpdateHelper,
  type DatabaseCls,
  DatabaseRegistry,
  DocumentSchema,
  type DocumentUpdate,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { RawDocumentTable } from "./RawDocumentTable";
import { SqlDocumentStore } from "./SqlDocumentStore";

const u = createDocumentUpdateHelper();

class StaySpan extends via((f) => ({
  from: f(Date),
  until: f(Date).optional(),
  seenAt: f(Date, { default: () => dayjs(9) }),
  note: f(String, { default: "" }),
})) {}
ConstantRegistry.buildScalar("staySpan", StaySpan, { StaySpan });
class StayTrip extends via((f) => ({ name: f(String), span: f(StaySpan) })) {}
ConstantRegistry.buildScalar("stayTrip", StayTrip, { StayTrip });
class StayInput extends via((f) => ({
  day: f(Date),
  leftAt: f(Date).optional(),
  days: f([Date]),
  span: f(StaySpan),
  nextSpan: f(StaySpan).optional(),
  spans: f([StaySpan]),
  trip: f(StayTrip).optional(),
  usual: f(StaySpan, { default: () => new StaySpan() }),
  byRoom: f(Map, { of: StaySpan }).optional(),
  dayOf: f(Map, { of: Date }).optional(),
})) {}
class StayObject extends via(StayInput, () => ({})) {}
class StayLight extends via(StayObject, ["day"] as const, () => ({})) {}
class StayFull extends via(StayObject, StayLight, () => ({})) {}
class StayInsight extends via(StayFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const stayConstant = ConstantRegistry.buildModel("stayConf", StayInput, StayObject, StayFull, StayLight, StayInsight, {
  StayInput,
  StayObject,
  StayFull,
  StayLight,
  StayInsight,
});
class StayFilter extends from(StayFull, () => ({ query: {}, sort: {} })) {}
class StayDoc extends by(StayFull) {}
class StayModel extends into(StayDoc, StayFilter, stayConstant, () => ({})) {}
const stayDatabase = DatabaseRegistry.buildModel(
  "stayConf",
  StayInput as unknown as DatabaseCls<InstanceType<typeof StayInput>>,
  StayDoc,
  StayModel,
  StayObject,
  StayInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  StayFilter,
);

interface StayRecord extends Record<string, unknown> {
  id: string;
  spans: Record<string, unknown>[];
  set: (patch: Record<string, unknown>) => StayRecord;
  save: () => Promise<StayRecord>;
}
type Fields = Record<string, unknown>;

const describeDriver = (kind: SqlDriverKind) => {
  describe(`the dates a write gives (${kind})`, () => {
    const day = dayjs(1_700_000_000_000);
    const at = day.valueOf();
    const span = { from: day };
    const none = dayjs("no day");
    const schema = new DocumentSchema();
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    let raw: RawDocumentTable;
    let hook: ((doc: Fields) => void) | null = null;

    const opened = () => new SqlDocumentStore(driver.database, stayConstant, stayDatabase, schema, driver.dialect);

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      schema.pre("save", function (this: Fields) {
        hook?.(this);
      });
      store = opened();
      raw = new RawDocumentTable(store.table, () => driver.database.getConnection(), driver.dialect);
      await store.ensure();
    });
    afterAll(async () => {
      await driver?.close();
    });

    const storedOf = async (id: string) => (await raw.get(id))?._doc;
    const make = async (data: Fields = {}) => (await store.create({ day, span, ...data })) as unknown as StayRecord;
    const pick = async (id: string) => (await store.pickById(id)) as unknown as StayRecord;
    const imported = async (doc: Fields) => {
      const id = createDocumentId();
      const _doc = { day: at, days: [], span: { from: at }, spans: [], ...doc };
      await store.importRows([{ id, createdAt: 1, updatedAt: 1, removedAt: null, _doc }]);
      return id;
    };
    const invalid = (field: string) => ({ error: "base.error.invalidField", statusCode: 400, data: { field } });
    const refusedByEach = async (data: Fields, refusal: object) => {
      const id = await imported({});
      const before = await storedOf(id);
      const count = await store.count();
      for (const write of [
        () => make(data),
        () => store.createMany([{ day, span, ...data }]),
        () => store.upsertById({ id: createDocumentId(), day, span, ...data }),
        async () => await (await pick(id)).set(data).save(),
        () => store.update(id, data),
        () => store.change(id, (doc) => Object.assign(doc, data)),
      ])
        await expect(write()).rejects.toMatchObject(refusal);
      expect(await storedOf(id)).toEqual(before);
      expect(await store.count()).toBe(count);
    };
    const refusedByQuery = async (update: DocumentUpdate, refusal: object) => {
      const id = await imported({});
      const before = await storedOf(id);
      const count = await store.count();
      for (const write of [
        () => store.updateOneByQuery({ id }, update),
        () => store.updateManyByQuery({ id }, update),
        () => store.updateOneByQuery({ id: createDocumentId() }, update, { upsert: true }),
        () => store.bulkWrite([{ updateOne: { filter: { id }, update } }] as never),
      ])
        await expect(write()).rejects.toMatchObject(refusal);
      expect(await storedOf(id)).toEqual(before);
      expect(await store.count()).toBe(count);
    };

    const unusable: [name: string, value: unknown][] = [
      ["an invalid date", none],
      ["an invalid Date", new Date(Number.NaN)],
      ["NaN", Number.NaN],
      ["a text that names none", "someday"],
      ["an empty text", ""],
      ["an object", { on: "monday" }],
      ["a list", [2026, 1, 2]],
      ["true", true],
      [
        "an object that is no number",
        {
          valueOf: () => {
            throw new TypeError("no number");
          },
        },
      ],
    ];
    test.each(unusable)("%s is refused where a date belongs", async (_, value) => {
      await refusedByEach({ day: value, span: { from: value } }, invalid("day"));
      await refusedByEach({ spans: [span, { ...span, until: value }] }, invalid("spans.1.until"));
      await refusedByQuery({ leftAt: value as never }, invalid("leftAt"));
      await refusedByQuery({ "span.from": u.set(value) }, invalid("span.from"));
    });

    test.each<[field: string, data: Fields]>([
      ["leftAt", { leftAt: none }],
      ["days.1", { days: [day, none] }],
      ["span.from", { span: { from: none } }],
      ["nextSpan.until", { nextSpan: { ...span, until: none } }],
      ["nextSpan.until", { nextSpan: new StaySpan({ ...span, until: none }) }],
      ["spans.2.from", { spans: [span, span, { from: none }] }],
      ["trip.span.from", { trip: { name: "a", span: { from: none } } }],
      ["byRoom.a.until", { byRoom: { a: { ...span, until: none } } }],
      ["byRoom.a.b.from", { byRoom: new Map([["a.b", { from: none }]]) }],
      ["dayOf.a", { dayOf: new Map([["a", none]]) }],
    ])("a document is refused by the path of its date that is none: %s", async (field, data) => {
      await refusedByEach(data, invalid(field));
    });

    test.each<[field: string, update: DocumentUpdate]>([
      ["day", { day: u.max("someday") }],
      ["days", { days: u.push(none) }],
      ["span.from", { span: { from: none } }],
      ["spans.from", { spans: u.push({ from: none }) }],
      ["spans.from", { spans: u.addToSet({ from: none }) }],
      ["spans.0.from", { spans: [{ from: none }] as never }],
      ["byRoom.a.from", { "byRoom.a": { from: none } }],
      ["byRoom.a.until", { "byRoom.a.until": u.set(none) }],
      ["dayOf.a", { "dayOf.a": u.set(none) }],
      ["nextSpan.from", { nextSpan: u.setOnInsert({ from: none }) }],
    ])("an update by query is refused by the path of its date that is none: %s", async (field, update) => {
      await refusedByQuery(update, invalid(field));
    });

    const warnedBy = async (write: (fresh: SqlDocumentStore) => Promise<unknown>) => {
      const warned = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      try {
        await write(opened());
        const told = warned.mock.calls.map(([text]) =>
          /^stayConf\.(\S+) is a required date.* later version/.exec(String(text)),
        );
        return told.flatMap((found) => found?.[1] ?? []);
      } finally {
        warned.mockRestore();
      }
    };

    test("a required date left out of an object is stored as before, and the log names its path once", async () => {
      const left = new StaySpan({ until: day });
      const holding = { from: -1, until: at };
      const ids: string[] = [];
      const told = await warnedBy(async (fresh) => {
        const made = async (data: Fields) =>
          ids.push(((await fresh.create({ day, span, ...data })) as { id: string }).id);
        await made({ span: { until: day }, spans: [span, left], usual: span });
        await made({ span: left, spans: [left, { until: day }], byRoom: new Map([["a.b", left]]), usual: span });
        await made({ trip: new StayTrip({ name: "a", span: left }), nextSpan: { from: null }, usual: span });
        await fresh.createMany([{ day, span: left, usual: span }]);
        await fresh.upsertById({ id: ids[0], day, span: left, usual: span });
        await fresh.update(ids[1], { span: left });
      });

      expect(told).toEqual(["span.from", "spans.1.from", "byRoom.a.b.from", "nextSpan.from", "trip.span.from"]);
      expect(await storedOf(ids[0])).toMatchObject({ span: holding });
      expect(await storedOf(ids[1])).toMatchObject({ span: holding, spans: [holding, holding] });
      expect(await storedOf(ids[2])).toMatchObject({ trip: { span: holding }, nextSpan: { from: null } });
    });

    test("an update by query that leaves one out is stored as before, and the log names its path once", async () => {
      const { id } = await make();
      const left = { until: day };
      const told = await warnedBy(async (fresh) => {
        const update = async (...updates: DocumentUpdate[]) => {
          for (const each of updates) await fresh.updateOneByQuery({ id }, each);
        };
        await update(
          { span: left },
          { span: u.set(new StaySpan(left)) },
          { spans: u.push(left) },
          { spans: u.addToSet(left) },
        );
        await update({ "byRoom.a": left }, { "byRoom.a.from": null }, { "nextSpan.from": u.unset() });
        await fresh.updateOneByQuery({ id: createDocumentId() }, { day, trip: { name: "a" } }, { upsert: true });
      });

      expect(told).toEqual([
        "span.from",
        "spans.from",
        "byRoom.a.from",
        "nextSpan.from",
        "trip.span.from",
        "usual.from",
      ]);
      expect(await storedOf(id)).toMatchObject({ span: { from: -1, until: at }, spans: [{ until: at }] });
    });

    test("nothing is said of a date that may be left out, nor of what the row held none for already", async () => {
      const id = await imported({ span: { from: -1 }, spans: [{ until: at }], usual: { from: at } });
      const told = await warnedBy(async (fresh) => {
        const doc = (await fresh.pickById(id)) as unknown as StayRecord;
        await doc.set({ leftAt: null, nextSpan: { from: day, until: null, seenAt: null } }).save();
        await fresh.update(id, { days: [day], span: { ...(doc.span as object), until: day } });
        await fresh.updateOneByQuery(
          { id },
          { leftAt: u.unset(), "nextSpan.until": u.unset(), "nextSpan.seenAt": null },
        );
        await fresh.updateOneByQuery({ id }, { spans: u.pull({ from: -1 }), days: u.pull(day) });
      });

      expect(told).toEqual([]);
      expect(await storedOf(id)).toMatchObject({ days: [], span: { from: -1, until: at } });
    });

    test("a row that holds none is found by the date it reads as", async () => {
      const id = await imported({ span: { from: -1 } });
      const whole = await imported({});
      const found = await store.findIds({ "span.from": dayjs(-1) });

      expect(found).toContain(id);
      expect(found).not.toContain(whole);
    });

    test("a date inside an object is asked with q's operators, and one of MongoDB is refused by its name", async () => {
      const id = await imported({ span: { from: at } });

      expect(await store.findIds({ "span.from": { gte: day } })).toContain(id);
      await expect(store.findIds({ "span.from": { $gte: day } })).rejects.toMatchObject({
        code: "invalidQuery",
        message: expect.stringContaining("use q.gte()") as string,
      });
    });

    test("a save hook is held to the same, and one that puts it right is not refused", async () => {
      const [{ id }, refusals]: [StayRecord, [(doc: Fields) => void, object][]] = [
        await make(),
        [
          [(doc) => void (doc.day = none), invalid("day")],
          [(doc) => void (doc.leftAt = "someday"), invalid("leftAt")],
          [(doc) => void (doc.nextSpan = { from: day, until: none }), invalid("nextSpan.until")],
        ],
      ];
      for (const [broken, refusal] of refusals) {
        hook = broken;
        await expect(make()).rejects.toMatchObject(refusal);
        await expect(store.update(id, { days: [day] })).rejects.toMatchObject(refusal);
      }
      hook = (doc) => void (doc.span = span);
      const repaired = await make({ span: { from: none } });
      hook = null;
      expect(await storedOf(repaired.id)).toMatchObject({ span: { from: at } });
    });

    test("a text that names a date is stored as one, however it is written", async () => {
      const text = day.toISOString();
      const { id } = await make({ leftAt: text, days: [text], spans: [{ from: text }], dayOf: { a: text } });
      const written = { leftAt: at, days: [at], spans: [{ from: at }], dayOf: { a: at } };
      expect(await storedOf(id)).toMatchObject(written);
      const other = await make();
      await store.updateOneByQuery({ id: other.id }, { leftAt: text, days: u.push(text), dayOf: { a: text } });
      await store.updateOneByQuery({ id: other.id }, { spans: u.push({ from: text }) });
      expect(await storedOf(other.id)).toMatchObject(written);
      await store.updateOneByQuery({ id: other.id }, { days: u.pull(text) });
      expect(await storedOf(other.id)).toMatchObject({ days: [] });
      hook = (doc) => void (doc.leftAt = text);
      expect((await make()).leftAt).toEqual(day);
      hook = null;
    });

    test("an upsert that stores a new row takes the dates of its filter and of its update however they are written", async () => {
      const later = day.add(1, "day");
      const spellings: [name: string, of: (date: typeof day) => unknown][] = [
        ["a text", (date) => date.toISOString()],
        ["a Date", (date) => date.toDate()],
        ["milliseconds", (date) => date.valueOf()],
        ["a dayjs", (date) => date],
      ];
      for (const [name, asked] of spellings)
        for (const [other, given] of spellings) {
          const upserted = async (days: unknown[], update: DocumentUpdate) => {
            const { upsertedId } = await store.updateOneByQuery(
              { id: createDocumentId(), leftAt: asked(day) as never, days: days as never },
              { day, span, ...update },
              { upsert: true },
            );
            const row = (await storedOf(String(upsertedId))) as Fields;
            return { of: `${name}, ${other}`, leftAt: row.leftAt, days: row.days };
          };
          const [first, second] = [at, later.valueOf()];
          expect(await upserted([asked(day)], { leftAt: u.max(given(later)), days: u.addToSet(given(later)) })).toEqual(
            {
              of: `${name}, ${other}`,
              leftAt: second,
              days: [first, second],
            },
          );
          expect(await upserted([asked(day)], { leftAt: u.min(given(later)), days: u.addToSet(given(day)) })).toEqual({
            of: `${name}, ${other}`,
            leftAt: first,
            days: [first],
          });
          expect(await upserted([asked(day), asked(later)], { days: u.pull(given(day)) })).toEqual({
            of: `${name}, ${other}`,
            leftAt: first,
            days: [second],
          });
        }
    });

    test("a row that holds none where one is required reads as before, and is saved, copied and mended", async () => {
      const old = { span: { from: -1 }, spans: [{ from: -1 }, { until: at }, { from: null }], byRoom: { a: {} } };
      const id = await imported({ ...old, nextSpan: { from: "someday" } });
      const doc = await pick(id);
      const read = doc.spans.map(({ from }) => (from as typeof day).valueOf());
      expect(read).toEqual([-1, -1, -1]);

      await doc.set({ leftAt: day }).save();
      await (await pick(id)).set({ spans: [...(await pick(id)).spans, span] }).save();
      expect((await pick(id)).spans).toHaveLength(4);
      expect(await storedOf(id)).toMatchObject({ leftAt: at, span: { from: -1 } });
      expect(await storedOf((await make({ spans: doc.spans })).id)).toMatchObject({ spans: [{ from: -1 }, {}, {}] });
      await store.updateOneByQuery({ id }, { spans: doc.spans as never });

      const other = await imported({ nextSpan: { from: "someday" } });
      const broken = (await pick(other)).set({ nextSpan: { from: none, until: none } });
      await expect(broken.save()).rejects.toMatchObject(invalid("nextSpan.until"));
      await store.updateManyByQuery({ id }, { spans: u.pull({ from: -1 }) });
      await (await pick(id)).set({ span, spans: [span] }).save();
      expect(await storedOf(id)).toMatchObject({ span: { from: at }, spans: [{ from: at }] });
    });

    test("a row from before a list of dates was made one date is saved, and mended by a date", async () => {
      const id = await imported({ leftAt: [] });
      await (await pick(id)).set({ span }).save();
      expect(await storedOf(id)).toMatchObject({ leftAt: [], span: { from: at } });
      await (await pick(id)).set({ leftAt: day }).save();
      expect(await storedOf(id)).toMatchObject({ leftAt: at });
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("written dates")) describeDriver(kind);
