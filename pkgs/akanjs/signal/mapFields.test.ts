import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { getApiPrefix, Int, type PrimitiveScalar } from "akanjs/base";
import { ConstantRegistry, makePurify, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
import type { DatabaseModule } from "akanjs/server";
import { type DatabaseAdaptor, serve, type Service, ServiceModel } from "akanjs/service";
import { endpoint, internal, Public, serverSignal, SignalRegistry, slice } from "akanjs/signal";
import { liveServiceOf } from "../test/testServer";
import { RoomKey } from "./roomKey";
import { type WireClient, wireServerOf } from "./wireServer.fixture";

class MapStat extends via((f) => ({ label: f(String, { default: "" }), byDay: f(Map, { of: Int }) })) {}
ConstantRegistry.buildScalar("mapStat", MapStat, { MapStat });
class MapRegion extends via((f) => ({ byCity: f(Map, { of: MapStat as unknown as typeof PrimitiveScalar }) })) {}
ConstantRegistry.buildScalar("mapRegion", MapRegion, { MapRegion });

class MapShopInput extends via((f) => ({
  name: f(String),
  prices: f(Map, { of: Int }),
  hours: f(Map, { of: [Int] }),
  opened: f(Map, { of: Date }),
})) {}
class MapShopObject extends via(MapShopInput, () => ({})) {}
class LightMapShop extends via(MapShopObject, ["name", "prices", "hours", "opened"] as const, () => ({})) {}
class MapShop extends via(MapShopObject, LightMapShop, () => ({})) {}
class MapShopInsight extends via(MapShop, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}

class MapOrderInput extends via((f) => ({ title: f(String), shop: f(LightMapShop), stat: f(MapStat) })) {}
class MapOrderObject extends via(MapOrderInput, () => ({})) {}
class LightMapOrder extends via(MapOrderObject, ["title", "shop", "stat"] as const, () => ({})) {}
class MapOrder extends via(MapOrderObject, LightMapOrder, () => ({})) {}
class MapOrderInsight extends via(MapOrder, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}

const shopConstant = ConstantRegistry.buildModel(
  "mapShop",
  MapShopInput,
  MapShopObject,
  MapShop,
  LightMapShop,
  MapShopInsight,
  { MapShopInput, MapShopObject, MapShop, LightMapShop, MapShopInsight },
);
const orderConstant = ConstantRegistry.buildModel(
  "mapOrder",
  MapOrderInput,
  MapOrderObject,
  MapOrder,
  LightMapOrder,
  MapOrderInsight,
  { MapOrderInput, MapOrderObject, MapOrder, LightMapOrder, MapOrderInsight },
);

const access = { guards: { root: Public, get: Public, cru: Public } };
type InsightOf = Parameters<typeof DatabaseRegistry.buildModel>[5];

class MapShopFilter extends from(MapShop, () => ({ query: {}, sort: {} })) {}
class MapShopDoc extends by(MapShop) {}
class MapShopModel extends into(MapShopDoc, MapShopFilter, shopConstant, () => ({})) {}
const shopDatabase = DatabaseRegistry.buildModel(
  "mapShop",
  MapShopInput as unknown as DatabaseCls<InstanceType<typeof MapShopInput>>,
  MapShopDoc,
  MapShopModel,
  MapShopObject,
  MapShopInsight as unknown as InsightOf,
  MapShopFilter,
);
class MapShopService extends serve(shopDatabase, () => ({})) {}
const shopSrv = ServiceModel.fromModel(MapShopService, shopConstant, shopDatabase);
class MapShopInternal extends internal(shopSrv, () => ({})) {}
class MapShopSlice extends slice(shopSrv, access, () => ({})) {}
class MapShopEndpoint extends endpoint(shopSrv, (builder) => ({
  readMonday: builder
    .mutation(String, { guards: [Public] })
    .body("stat", MapStat)
    .exec((stat) => `${stat.byDay instanceof Map} ${stat.byDay.get("mon")}`),
  echoStat: builder
    .mutation(MapStat, { guards: [Public] })
    .body("stat", MapStat)
    .exec((stat) => stat as never),
  echoRegion: builder
    .mutation(MapRegion, { guards: [Public] })
    .body("region", MapRegion)
    .exec((region) => region as never),
})) {}

class MapOrderFilter extends from(MapOrder, () => ({ query: {}, sort: {} })) {}
class MapOrderDoc extends by(MapOrder) {}
class MapOrderModel extends into(MapOrderDoc, MapOrderFilter, orderConstant, () => ({})) {}
const orderDatabase = DatabaseRegistry.buildModel(
  "mapOrder",
  MapOrderInput as unknown as DatabaseCls<InstanceType<typeof MapOrderInput>>,
  MapOrderDoc,
  MapOrderModel,
  MapOrderObject,
  MapOrderInsight as unknown as InsightOf,
  MapOrderFilter,
);
class MapOrderService extends serve(orderDatabase, () => ({})) {}
const orderSrv = ServiceModel.fromModel(MapOrderService, orderConstant, orderDatabase);
class MapOrderInternal extends internal(orderSrv, () => ({})) {}
class MapOrderSlice extends slice(orderSrv, access, () => ({})) {}
class MapOrderEndpoint extends endpoint(orderSrv, () => ({})) {}

const shopModule = {
  constant: shopConstant,
  database: shopDatabase,
  service: shopSrv,
  signal: SignalRegistry.registerDatabase(
    "mapShop",
    MapShopInternal,
    MapShopEndpoint,
    MapShopSlice,
    serverSignal(MapShopEndpoint, MapShopInternal),
    "testMapFields",
  ),
} as unknown as DatabaseModule;
const orderModule = {
  constant: orderConstant,
  database: orderDatabase,
  service: orderSrv,
  signal: SignalRegistry.registerDatabase(
    "mapOrder",
    MapOrderInternal,
    MapOrderEndpoint,
    MapOrderSlice,
    serverSignal(MapOrderEndpoint, MapOrderInternal),
    "testMapFields",
  ),
} as unknown as DatabaseModule;

interface Shop {
  id: string;
  name: string;
  prices: Map<string, number>;
  hours: Map<string, number[]>;
  opened: Map<string, { toISOString(): string }>;
}
interface Order {
  id: string;
  title: string;
  shop: Shop;
  stat: { byDay: Map<string, number> };
}

const day = "2026-01-02T03:04:05.678Z";
const shopOf = (name: string) => ({
  name,
  prices: new Map([
    ["tea", 3],
    ["a.b", 0],
  ]),
  hours: new Map([["mon", [9, 18]]]),
  opened: new Map([["seoul", new Date(day)]]),
});
const statOf = (byDay: Map<string, number>) => ({ label: "s", byDay });

const { server, open } = wireServerOf("testMapFields", { databases: [shopModule, orderModule] });
let client: WireClient;
let shop: Shop;

beforeAll(async () => {
  await server.init();
  client = open();
});
afterAll(async () => {
  await server.terminate();
});
beforeEach(async () => {
  shop = (await client.createMapShop?.(shopOf("kept"))) as Shop;
});

const expectWhole = (answer: Shop, name: string) => {
  expect(answer.name).toBe(name);
  expect(answer.prices).toEqual(shopOf(name).prices);
  expect(answer.hours).toEqual(shopOf(name).hours);
  expect(answer.opened.get("seoul")?.toISOString()).toBe(day);
};
const readOf = async <Row>(key: string, id: string) => (await client[key]?.(id)) as Row;
const listOf = async (key: string) => (await client[key]?.("any", {}, 0, 100, "latest")) as unknown[];

describe("a model with a Map field", () => {
  test("is saved from what a form purifies to, as `st.do.create` sends it", async () => {
    const sent = makePurify(MapShopInput)(new MapShopInput(shopOf("from a form") as never) as never);
    expect((sent as { prices: unknown } | null)?.prices).toEqual({ tea: 3, "a.b": 0 });
    expectWhole((await client.createMapShop?.(sent)) as Shop, "from a form");
  });

  test("answers the row it stored, once", async () => {
    const before = (await listOf("mapShopList")).length;
    expectWhole((await client.createMapShop?.(shopOf("made"))) as Shop, "made");
    expect(await listOf("mapShopList")).toHaveLength(before + 1);
  });

  test("answers its update", async () => {
    const changed = await client.updateMapShop?.(shop.id, { ...shopOf("changed"), prices: new Map([["milk", 7]]) });
    expect((changed as Shop).prices).toEqual(new Map([["milk", 7]]));
    expect((await readOf<Shop>("mapShop", shop.id)).prices).toEqual(new Map([["milk", 7]]));
  });

  test("is read through a record that points at it, alone and in a list", async () => {
    const data = { title: "o", shop: shop.id, stat: statOf(new Map([["mon", 1]])) };
    const order = (await client.createMapOrder?.(data)) as Order;
    expectWhole(order.shop, "kept");
    expect(order.stat.byDay).toEqual(new Map([["mon", 1]]));
    expectWhole((await readOf<Order>("mapOrder", order.id)).shop, "kept");
    const listed = (await listOf("mapOrderList")) as Order[];
    expectWhole((listed.find(({ id }) => id === order.id) as Order).shop, "kept");
  });

  test("is stored and sent as before: a plain object, read by a page of any age", async () => {
    const wire = { name: "wire", prices: { tea: 3 }, hours: { mon: [9] }, opened: { seoul: day } };
    const response = await fetch(`http://127.0.0.1:${process.env.PORT}${getApiPrefix()}/mapShop/createMapShop`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: wire }),
    });
    expect(response.status).toBe(200);
    const answer = (await response.json()) as { id: string };
    expect(answer).toMatchObject(wire);
    const service = liveServiceOf<Service & { __databaseModel: { __database: DatabaseAdaptor } }>(server, "mapShop");
    const row = await service.__databaseModel.__database
      .getConnection()
      .prepare(`SELECT "_doc" FROM "mapShop" WHERE "id" = ?`)
      .get<{ _doc: string }>(answer.id);
    expect(JSON.parse(row?._doc ?? "{}")).toMatchObject({
      prices: { tea: 3 },
      hours: { mon: [9] },
      opened: { seoul: Date.parse(day) },
    });
  });
});

describe("a scalar with a Map field, as an argument", () => {
  test("reaches the handler as a Map", async () => {
    expect(await client.readMonday?.(statOf(new Map([["mon", 5]])))).toBe("true 5");
  });

  test("goes back as it came", async () => {
    const byDay = new Map([
      ["tue", 2],
      ["mon", 1],
    ]);
    expect(await client.echoStat?.(statOf(byDay))).toMatchObject({ byDay });
  });

  test("goes back as it came when its Map holds scalars with a Map of their own", async () => {
    const byCity = new Map([["seoul", statOf(new Map([["mon", 1]]))]]);
    const answer = (await client.echoRegion?.({ byCity })) as { byCity: Map<string, { byDay: unknown }> };
    expect(answer.byCity.get("seoul")?.byDay).toEqual(new Map([["mon", 1]]));
    const built = (await client.echoRegion?.(new MapRegion({ byCity } as never))) as typeof answer;
    expect(built.byCity.get("seoul")?.byDay).toEqual(new Map([["mon", 1]]));
  });

  test("names one room whatever the order of its entries, the room an earlier server names", () => {
    const args = [{ type: "room", name: "stat", argRef: MapStat, arrDepth: 0 }] as Parameters<typeof RoomKey.idOf>[1];
    const days: [string, number][] = [
      ["tue", 2],
      ["mon", 1],
    ];
    const earlier = RoomKey.idOf("statAdded", args, [{ label: "s", byDay: { mon: 1, tue: 2 } }]);
    const roomOf = (entries: [string, number][]) =>
      RoomKey.idOfPublished("statAdded", args, [statOf(new Map(entries))]);
    expect(roomOf(days)).toBe(earlier);
    expect(roomOf(days.toReversed())).toBe(earlier);
  });
});
