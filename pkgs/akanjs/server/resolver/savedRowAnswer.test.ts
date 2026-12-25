import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { enumOf, getApiPrefix, ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
import { type DatabaseAdaptor, serve, ServiceModel } from "akanjs/service";
import { endpoint, internal, Public, serverSignal, SignalRegistry, slice } from "akanjs/signal";
import { liveServiceOf, TestServer } from "../../test/testServer";
import { AkanLib } from "../akanLib";
import { AkanOption } from "../akanOption";

class ParcelSize extends enumOf("parcelSize", ["small", "large"] as const) {}
class ParcelInput extends via((f) => ({
  title: f(String),
  size: f(ParcelSize),
  street: f(String, { validate: (street) => String(street).length > 0 }),
  weight: f(Int, { default: 1 }),
})) {}
class ParcelObject extends via(ParcelInput, () => ({})) {}
class LightParcel extends via(ParcelObject, ["title", "size"] as const, () => ({})) {}
class Parcel extends via(ParcelObject, LightParcel, () => ({})) {}
class ParcelInsight extends via(Parcel, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel("parcel", ParcelInput, ParcelObject, Parcel, LightParcel, ParcelInsight, {
  ParcelInput,
  ParcelObject,
  Parcel,
  LightParcel,
  ParcelInsight,
});
class ParcelFilter extends from(Parcel, () => ({ query: {}, sort: {} })) {}
class ParcelDoc extends by(Parcel) {}
class ParcelModel extends into(ParcelDoc, ParcelFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "parcel",
  ParcelInput as unknown as DatabaseCls<InstanceType<typeof ParcelInput>>,
  ParcelDoc,
  ParcelModel,
  ParcelObject,
  ParcelInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  ParcelFilter,
);
class ParcelService extends serve(database, () => ({})) {
  async weighParcel(parcelId: string) {
    const parcel = await (await this.parcelModel.getParcel(parcelId)).set({ weight: 2 }).save();
    return await parcel.set({ weight: parcel.weight + 1 }).save();
  }
}
const srv = ServiceModel.fromModel(ParcelService, constant, database);
class ParcelInternal extends internal(srv, () => ({})) {}
class ParcelEndpoint extends endpoint(srv, (builder) => ({
  weighParcel: builder
    .mutation(Parcel, { guards: [Public] })
    .param("parcelId", ID)
    .exec(function (parcelId) {
      return this.parcelService.weighParcel(parcelId);
    }),
})) {}
class ParcelSlice extends slice(srv, { guards: { root: Public, get: Public, cru: Public } }, () => ({})) {}
const signal = SignalRegistry.registerDatabase(
  "parcel",
  ParcelInternal,
  ParcelEndpoint,
  ParcelSlice,
  serverSignal(ParcelEndpoint, ParcelInternal),
  "testSavedRow",
);

const server = new TestServer(
  {
    repoName: "akan",
    serveDomain: "example.com",
    appName: "testSavedRow",
    environment: "testing",
    operationMode: "local",
  },
  new AkanLib("testSavedRow", {
    databases: [{ constant, database, service: srv, signal }],
    services: [],
    scalars: [],
    option: new AkanOption(),
  }),
);
beforeAll(async () => await server.init());
afterAll(async () => await server.terminate());

const connection = () =>
  liveServiceOf<{ parcelModel: { __database: DatabaseAdaptor } }>(
    server,
    "parcel",
  ).parcelModel.__database.getConnection();
const call = async (path: string, body?: object) => {
  const answer = await fetch(`http://127.0.0.1:${process.env.PORT}${getApiPrefix()}/parcel/${path}`, {
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    headers: { "content-type": "application/json" },
  });
  return { status: answer.status, body: (await answer.json()) as Record<string, unknown> };
};

describe("a row from before a required enum and a checked field existed", () => {
  const id = "a".repeat(24);
  const storedOf = async () => {
    const row = await connection().prepare(`SELECT "_doc" FROM "parcel" WHERE "id" = ?`).get<{ _doc: unknown }>(id);
    return (typeof row?._doc === "string" ? JSON.parse(row._doc) : row?._doc) as Record<string, unknown>;
  };

  test("is answered as it reads once another field of it is saved, and saved again from there", async () => {
    const doc = JSON.stringify({ title: "old", weight: 1 });
    await connection().execute(
      `INSERT INTO "parcel" ("id", "createdAt", "updatedAt", "_doc") VALUES ('${id}', 1, 1, '${doc}')`,
    );
    expect(await call(`parcel/${id}`)).toMatchObject({ status: 200, body: { title: "old", size: "", street: "" } });

    const weighed = await call(`weighParcel/${id}`, {});
    expect(weighed).toMatchObject({ status: 200, body: { title: "old", size: "", street: "", weight: 3 } });
    expect(await storedOf()).toEqual({ title: "old", weight: 3 });

    const updated = await call(`updateParcel/${id}`, { data: { title: "new", size: "small" } });
    expect(updated).toMatchObject({ status: 200, body: { title: "new", size: "small", street: "", weight: 3 } });
    expect(await storedOf()).toEqual({ title: "new", weight: 3, size: "small" });
  });
});
