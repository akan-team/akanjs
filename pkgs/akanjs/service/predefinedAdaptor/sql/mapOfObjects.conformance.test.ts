import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Cls, dayjs, Int } from "akanjs/base";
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

class RouteStop extends via((f) => ({
  at: f(Date),
  seen: f([Date]),
  floor: f(Int, { default: 1 }),
  note: f(String).optional(),
})) {}
ConstantRegistry.buildScalar("routeStop", RouteStop, { RouteStop });
class RouteLeg extends via((f) => ({ from: f(RouteStop), via: f([RouteStop]) })) {}
ConstantRegistry.buildScalar("routeLeg", RouteLeg, { RouteLeg });
class RouteInput extends via((f) => ({
  stop: f(RouteStop),
  stops: f(Map, { of: RouteStop }),
  days: f(Map, { of: [RouteStop] }).optional(),
  legs: f(Map, { of: RouteLeg }).optional(),
})) {}
class RouteObject extends via(RouteInput, () => ({})) {}
class RouteLight extends via(RouteObject, ["stop", "stops"] as const, () => ({})) {}
class RouteFull extends via(RouteObject, RouteLight, () => ({})) {}
class RouteInsight extends via(RouteFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const routeConstant = ConstantRegistry.buildModel(
  "mapOfObjectsConf",
  RouteInput,
  RouteObject,
  RouteFull,
  RouteLight,
  RouteInsight,
  { RouteInput, RouteObject, RouteFull, RouteLight, RouteInsight },
);
class RouteFilter extends from(RouteFull, () => ({ query: {}, sort: {} })) {}
class RouteDoc extends by(RouteFull) {}
class RouteModel extends into(RouteDoc, RouteFilter, routeConstant, () => ({})) {}
const routeDatabase = DatabaseRegistry.buildModel(
  "mapOfObjectsConf",
  RouteInput as unknown as DatabaseCls<InstanceType<typeof RouteInput>>,
  RouteDoc,
  RouteModel,
  RouteObject,
  RouteInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  RouteFilter,
);

type Stop = Record<string, unknown>;
interface StoredRoute {
  stop: Stop;
  stops: Record<string, Stop>;
  days: Record<string, Stop[]>;
}
interface RouteRecord {
  id: string;
  stop: Stop;
  stops: Map<string, Stop>;
  days: Map<string, Stop[]>;
  legs: Map<string, { from: Stop; via: Stop[] }>;
  save: () => Promise<unknown>;
}

const describeDriver = (kind: SqlDriverKind) => {
  describe(`the objects a Map holds (${kind})`, () => {
    const [at, later] = [dayjs(1_700_000_000_000), dayjs(1_700_000_005_000)];
    const given = { at, seen: [later], note: "n" };
    const whole = { ...given, floor: 1 };
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    let saving: () => Promise<unknown> = async () => undefined;

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      const schema = new DocumentSchema();
      schema.pre("save", async () => {
        const meanwhile = saving;
        saving = async () => undefined;
        await meanwhile();
      });
      store = new SqlDocumentStore(driver.database, routeConstant, routeDatabase, schema, driver.dialect);
      await store.ensure();
    });
    afterAll(async () => {
      await driver?.close();
    });

    const make = async (data: Record<string, unknown>) =>
      (await store.create({ stop: given, stops: new Map(), ...data })).id as string;
    const read = async (id: string) => (await store.pickById(id)) as RouteRecord;
    const storedOf = async (id: string) =>
      (await store.exportRows("", 100)).find((each) => each.id === id)?._doc as unknown as StoredRoute;

    test("read as the same object in a field of its own does", async () => {
      const leg = { from: given, via: [given] };
      const id = await make({
        stops: new Map([["home", given]]),
        days: { monday: [given, given] },
        legs: new Map([["first", leg]]),
      });
      const { stop, stops, days, legs } = await read(id);

      expect(stop).toEqual(whole);
      expect(stops.get("home")).toEqual(stop);
      expect(days.get("monday")).toEqual([stop, stop]);
      expect(legs.get("first")).toEqual({ from: stop, via: [stop] });
      expect(dayjs.isDayjs(stops.get("home")?.at)).toBe(true);
    });

    test("are stored with their defaults, so a filter reads them", async () => {
      const id = await make({ stops: new Map([["office", given]]), days: { friday: [given] } });

      expect(await store.count({ "stops.office.floor": 1 })).toBe(1);
      const row = await storedOf(id);
      expect(row.stops).toEqual({ office: row.stop });
      expect(row.days).toEqual({ friday: [row.stop] });
    });

    test("are answered from the documents, not from the bare rows, which hold no ISO text", async () => {
      const id = await make({ stops: new Map([["wire", given]]) });
      const text = await store.textReader(RouteLight as unknown as Cls)?.({ id }, {});

      expect(text ?? null).toBeNull();
    });

    test("read their defaults where a write named one field of them", async () => {
      const id = await make({});
      await store.updateOneByQuery({ id }, { "stops.gate.at": u.set(at) });
      const doc = await read(id);

      expect(doc.stops.get("gate")).toEqual({ at, seen: [], floor: 1, note: null });
      await doc.save();
      expect((await read(id)).stops.get("gate")).toEqual({ at, seen: [], floor: 1, note: null });
    });

    test("a save fills in what a stored one lacks, but not over what another write does meanwhile", async () => {
      const id = await make({ stops: new Map([["gate", given]]), days: { monday: [given] } });
      const lacking = async () =>
        await store.updateOneByQuery({ id }, { "stop.note": u.unset(), "stops.gate.note": u.unset(), days: u.unset() });
      await lacking();
      saving = async () =>
        await store.updateOneByQuery({ id }, { "stop.floor": 7, "stops.gate.floor": 8, "stops.roof": given });
      const doc = (await read(id)) as unknown as { set: (patch: object) => RouteRecord };
      const saved = (await doc.set({ days: { friday: [given] } }).save()) as RouteRecord;

      const met = await storedOf(id);
      expect([met.stop.floor, met.stops.gate.floor, Object.keys(met.stops).toSorted()]).toEqual([
        7,
        8,
        ["gate", "roof"],
      ]);
      expect(Object.keys(met.days)).toEqual(["friday"]);
      expect([saved.stop.floor, saved.stops.get("gate")?.floor, saved.stops.has("roof")]).toEqual([7, 8, true]);

      await lacking();
      await (await read(id)).save();
      const filled = await storedOf(id);
      expect([filled.stop.note, filled.stops.gate.note]).toEqual([null, null]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("the objects a Map holds")) describeDriver(kind);
