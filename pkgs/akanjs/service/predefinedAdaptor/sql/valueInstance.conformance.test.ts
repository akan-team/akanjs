import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dayjs, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentUpdateHelper,
  type DatabaseCls,
  DatabaseRegistry,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { SqlDocumentStore } from "./SqlDocumentStore";

const u = createDocumentUpdateHelper();

class VisitSpan extends via((f) => ({ from: f(Date), until: f(Date).optional(), note: f(String, { default: "" }) })) {}
ConstantRegistry.buildScalar("visitSpan", VisitSpan, { VisitSpan });
class VisitInput extends via((f) => ({
  day: f(Date),
  span: f(VisitSpan),
  spans: f([VisitSpan]),
  byRoom: f(Map, { of: VisitSpan }).optional(),
})) {}
class VisitObject extends via(VisitInput, () => ({})) {}
class VisitLight extends via(VisitObject, ["day"] as const, () => ({})) {}
class VisitFull extends via(VisitObject, VisitLight, () => ({})) {}
class VisitInsight extends via(VisitFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const visitConstant = ConstantRegistry.buildModel(
  "valueInstanceConf",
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
  "valueInstanceConf",
  VisitInput as unknown as DatabaseCls<InstanceType<typeof VisitInput>>,
  VisitDoc,
  VisitModel,
  VisitObject,
  VisitInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  VisitFilter,
);

interface VisitRecord {
  span: unknown;
  spans: unknown[];
  byRoom: Map<string, unknown>;
  set: (patch: Record<string, unknown>) => VisitRecord;
  save: () => Promise<unknown>;
}

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a value built with its class (${kind})`, () => {
    const day = dayjs(1_700_000_000_000);
    const plain = { from: day, until: day.add(1, "hour"), note: "" };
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

    const span = () => new VisitSpan(plain);
    const read = async (id: unknown) => (await store.pickById(id as string)) as unknown as VisitRecord;

    test("is created with its dates", async () => {
      const { id } = await store.create({ day, span: span(), spans: [span()], byRoom: new Map([["a", span()]]) });
      const doc = await read(id);

      expect(doc.span).toEqual(plain);
      expect(doc.spans).toEqual([plain]);
      expect(doc.byRoom.get("a")).toEqual(plain);
    });

    test("is saved and updated with its dates", async () => {
      const { id } = await store.create({ day, span: { from: dayjs(0) }, spans: [] });
      await (await read(id)).set({ span: span() }).save();
      expect((await read(id)).span).toEqual(plain);

      await store.updateOneByQuery({ id: id as string }, { span: { from: dayjs(0) }, spans: u.push(span()) });
      await store.updateOneByQuery({ id: id as string }, { span: u.set(span()) });
      expect(await read(id)).toMatchObject({ span: plain, spans: [plain] });
    });

    test("is found by its dates", async () => {
      const { id } = await store.create({ day, span: { ...plain, note: "asked" }, spans: [] });

      expect(await store.findIds({ span: new VisitSpan({ ...plain, note: "asked" }) } as never, {})).toEqual([
        id as string,
      ]);
    });

    test("keeps them where an upsert writes into the object its filter names", async () => {
      const { upsertedId } = await store.updateOneByQuery(
        { span: new VisitSpan({ ...plain, note: "named" }) } as never,
        { day, spans: [], "span.note": "written" },
        { upsert: true },
      );

      expect((await read(upsertedId)).span).toEqual({ ...plain, note: "written" });
    });

    test("may be the whole record", async () => {
      const later = day.add(1, "day");
      const visit = (at: typeof day) => new VisitInput({ day: at, span: span(), spans: [span()] }) as never;
      const id = (await store.create(visit(day))).id as string;
      expect(await read(id)).toMatchObject({ day, span: plain, spans: [plain] });

      await store.update(id, visit(later));
      expect(await read(id)).toMatchObject({ day: later });
      await (await read(id)).set(visit(day)).save();
      expect(await read(id)).toMatchObject({ day });
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("a value built with its class")) describeDriver(kind);
