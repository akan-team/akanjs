import { Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, type DocumentQuery, from, into } from "akanjs/document";
import { LiveSyncHub, serve, ServiceModel } from "akanjs/service";
import type { SignalContext } from "akanjs/signal";
import { bearerTokenOf } from "../../common/bearerTokenOf";
import { documentQueryHelper } from "../../document/documentQuery";
import { endpoint } from "../../signal/endpoint";
import { Public } from "../../signal/guards";
import { internal } from "../../signal/internal";
import type { InternalArg } from "../../signal/internalArg";
import { serverSignal } from "../../signal/serverSignal";
import { DatabaseSignal } from "../../signal/signalRegistry";
import { slice } from "../../signal/slice";
import { AkanLib } from "../akanLib";
import { AkanOption } from "../akanOption";
import { AppWsData } from "../routing/appWsData";
import type { PlanModel } from "./livePlan.fixture";

type Queries = Record<string, (...args: unknown[]) => DocumentQuery>;

/** The hubs rooms were opened in, which no endpoint can reach. */
const hubs = new Set<LiveSyncHub>();
const { join } = LiveSyncHub.prototype;
LiveSyncHub.prototype.join = function (this: LiveSyncHub, room) {
  hubs.add(this);
  return join.call(this, room);
};

const claimOf = (token: string | null | undefined) => {
  const claims = token?.split(".")[1];
  return claims ? (JSON.parse(Buffer.from(claims, "base64url").toString()) as { name: string }).name : null;
};

class CallerName implements InternalArg<string | null> {
  getArg(context: SignalContext) {
    if (context.transport === "websocket")
      return claimOf(AppWsData.of(context.getWebSocketContext().ws as Bun.ServerWebSocket<unknown>).credentialToken());
    return claimOf(bearerTokenOf(context.getHttpContext().req.headers.get("authorization")));
  }
}

const moduleOf = (refName: PlanModel, countsDone: boolean) => {
  const Model = refName.replace(/^./, (letter) => letter.toUpperCase());
  const Input = via((f) => ({
    space: f(String),
    shelf: f(String),
    title: f(String, { text: "title" }),
    score: f(Int, { default: 0 }),
    owner: f(String, { default: "nobody" }),
  }));
  const Obj = via(Input, () => ({}));
  const Light = via(Obj, ["space", "shelf", "title", "score", "owner"] as const, () => ({}));
  const Full = via(Obj, Light, () => ({}));
  const Insight = via(Full, (f) => ({
    count: f(Int, { default: 0, accumulate: {} }),
    ...(countsDone ? { doneCount: f(Int, { default: 0, accumulate: { shelf: "done" } }) } : {}),
  }));
  const constant = ConstantRegistry.buildModel(refName, Input, Obj, Full, Light, Insight, {
    [`${Model}Input`]: Input,
    [`${Model}Object`]: Obj,
    [Model]: Full,
    [`Light${Model}`]: Light,
    [`${Model}Insight`]: Insight,
  });
  class Filter extends from(Full, (filter) => ({
    query: {
      inSpace: filter()
        .arg("space", String)
        .query((space) => ({ space })),
      onShelf: filter()
        .arg("space", String)
        .opt("shelf", String)
        .query((space, shelf) => (shelf ? { space, shelf } : { space })),
      scoring: filter()
        .arg("space", String)
        .arg("least", Int)
        .query((space, least) => ({ space, score: documentQueryHelper.gte(least) })),
      ownedBy: filter()
        .arg("space", String)
        .arg("owner", String)
        .query((space, owner) => ({ space, owner })),
      titled: filter()
        .arg("space", String)
        .opt("text", String)
        .query((space, text, q) => (text ? q.all({ space }, q.search(text, { prefix: true })) : { space })),
    },
    sort: { byScore: { score: -1 }, byTitle: { title: 1 } },
  })) {}
  class Doc extends by(Full) {}
  class Model_ extends into(Doc, Filter, constant, () => ({})) {}
  const database = DatabaseRegistry.buildModel(
    refName,
    Input as unknown as DatabaseCls<InstanceType<typeof Input>>,
    Doc,
    Model_,
    Obj,
    Insight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
    Filter,
  );
  class Service extends serve(database, () => ({})) {}
  const service = ServiceModel.fromModel(Service, constant, database);
  const queriesOf = (self: unknown) => (self as Record<string, unknown>)[`${refName}Service`] as Queries;
  class Internal extends internal(service, () => ({})) {}
  class Endpoint extends endpoint(service, ({ query }) => ({
    [`${refName}Rooms`]: query([String], { guards: [Public] })
      .param("space", String)
      .exec((space) =>
        [...hubs].flatMap((hub) =>
          hub
            .roomIds()
            .filter((roomId) => roomId.includes(space))
            .flatMap((roomId) => Array<string>(hub.viewersIn([roomId])).fill(roomId)),
        ),
      ),
  })) {}
  const guards = { root: Public, get: Public, cru: Public };
  const open = { guards: [Public] };
  const sorts = ["latest", "byScore"];
  class Slice extends slice(service, { guards }, (init) => ({
    inSpace: init(open)
      .param("space", String)
      .live({ sort: sorts })
      .exec(function (space) {
        return queriesOf(this).queryInSpace(space) as never;
      }),
    onShelf: init(open)
      .param("space", String)
      .search("shelf", String)
      .live({ sort: sorts })
      .exec(function (space, shelf) {
        return queriesOf(this).queryOnShelf(space, shelf) as never;
      }),
    scoring: init(open)
      .param("space", String)
      .param("least", Int)
      .live({ sort: sorts, payload: "id" })
      .exec(function (space, least) {
        return queriesOf(this).queryScoring(space, least) as never;
      }),
    ofMine: init(open)
      .param("space", String)
      .with(CallerName, { nullable: true })
      .live()
      .exec(function (space, name) {
        return queriesOf(this).queryOwnedBy(space, name ?? "nobody") as never;
      }),
    found: init(open)
      .param("space", String)
      .search("text", String)
      .live({ fallback: "invalidate" })
      .exec(function (space, text) {
        return queriesOf(this).queryTitled(space, text) as never;
      }),
    typed: init(open)
      .param("space", String)
      .search("text", String)
      .live({ pauseOn: ["text"] })
      .exec(function (space, text) {
        return queriesOf(this).queryTitled(space, text) as never;
      }),
  })) {}
  class Server extends serverSignal(Endpoint, Internal) {}
  return { constant, database, service, signal: new DatabaseSignal(Internal, Endpoint, Slice, Server) };
};

export const planModules = { planTask: moduleOf("planTask", true), planNote: moduleOf("planNote", false) };

export const createPlanLib = () =>
  new AkanLib("livePlans", {
    databases: Object.values(planModules),
    services: [],
    scalars: [],
    option: new AkanOption(),
  });
