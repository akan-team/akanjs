import { Float, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
import { serve, ServiceModel } from "akanjs/service";
import { endpoint } from "../../signal/endpoint";
import { Public } from "../../signal/guards";
import { internal } from "../../signal/internal";
import { middleware, type MiddlewareCls } from "../../signal/middleware";
import { serverSignal } from "../../signal/serverSignal";
import type { SignalContext } from "../../signal/signalContext";
import { SignalRegistry } from "../../signal/signalRegistry";
import { slice } from "../../signal/slice";
import type { DatabaseModule } from "../akanLib";

class RowGeo extends via((f) => ({
  type: f(String, { default: "Point" }),
  lat: f(Float, { default: 0 }),
  lng: f(Float, { default: 0 }),
})) {}
ConstantRegistry.buildScalar("rowGeo", RowGeo, { RowGeo });
class RowItemInput extends via((f) => ({
  title: f(String),
  summary: f(String),
  status: f(String, { default: "active" }),
  price: f(Int, { default: 0 }),
  tags: f([String]),
  location: f(RowGeo),
  publishedAt: f(Date),
  authorId: f(String),
  likes: f(Int, { default: 0 }),
  open: f(Boolean, { default: true }),
})) {}
class RowItemObject extends via(RowItemInput, (f) => ({ token: f.secret(String) })) {}
class LightRowItem extends via(
  RowItemObject,
  [
    "title",
    "summary",
    "status",
    "price",
    "tags",
    "location",
    "publishedAt",
    "authorId",
    "likes",
    "open",
    "token",
  ] as const,
  () => ({}),
) {}
class RowItem extends via(RowItemObject, LightRowItem, () => ({})) {}
class RowItemInsight extends via(RowItem, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel(
  "rowItem",
  RowItemInput,
  RowItemObject,
  RowItem,
  LightRowItem,
  RowItemInsight,
  { RowItemInput, RowItemObject, RowItem, LightRowItem, RowItemInsight },
);
class RowItemFilter extends from(RowItem, (filter) => ({
  query: {
    byStatus: filter()
      .arg("status", String)
      .query((status) => ({ status })),
  },
  sort: {},
})) {}
class RowItemDoc extends by(RowItem) {}
class RowItemModel extends into(RowItemDoc, RowItemFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "rowItem",
  RowItemInput as unknown as DatabaseCls<InstanceType<typeof RowItemInput>>,
  RowItemDoc,
  RowItemModel,
  RowItemObject,
  RowItemInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  RowItemFilter,
);
class RowItemService extends serve(database, () => ({})) {}

/** Reads the list a handler returned, which a class without `passesAnswer` may. */
export class ReadsAnswer extends middleware("readsAnswer") {
  static seen: unknown[] = [];
  override async use() {
    return async (_context: SignalContext, next: () => Promise<unknown>) => {
      const answer = await next();
      ReadsAnswer.seen.push(answer);
      return answer;
    };
  }
}
const read: { middlewares: MiddlewareCls[] } = { middlewares: [ReadsAnswer] };

export const rowItemModuleOf = (Service: typeof RowItemService = RowItemService): DatabaseModule => {
  const srv = ServiceModel.fromModel(Service, constant, database);
  class RowItemSlice extends slice(srv, { guards: { root: Public, get: Public, cru: Public } }, (init) => ({
    inPublic: init({ guards: [Public] })
      .search("status", String)
      .exec(function (status) {
        return this.rowItemService.queryByStatus(status ?? "active");
      }),
    inRead: init({ guards: [Public], ...read }).exec(function () {
      return this.rowItemService.queryByStatus("active");
    }),
    inLive: init({ guards: [Public] })
      .live()
      .exec(function () {
        return this.rowItemService.queryByStatus("active");
      }),
    inCache: init({ guards: [Public], cache: 60_000 }).exec(function () {
      return this.rowItemService.queryByStatus("active");
    }),
  })) {}
  class RowItemEndpoint extends endpoint(srv, () => ({})) {}
  class RowItemInternal extends internal(srv, () => ({})) {}
  const signal = SignalRegistry.registerDatabase(
    "rowItem",
    RowItemInternal,
    RowItemEndpoint,
    RowItemSlice,
    serverSignal(RowItemEndpoint, RowItemInternal),
    "testRowItem",
  );
  return { constant, database, service: srv, signal };
};
export { RowItemService };

export const rowItemOf = (idx: number) => ({
  title: `Item number ${idx}`,
  summary: "A short text of about sixty characters, as list cards hold.",
  status: "active",
  price: idx,
  tags: ["news", "seoul"],
  location: { type: "Point", lat: 37.5, lng: 127 + idx / 1e5 },
  publishedAt: new Date(1.7e12 + idx * 1000),
  authorId: `author-${idx % 50}`,
  likes: idx % 100,
  open: true,
  token: "TOP-SECRET",
});
