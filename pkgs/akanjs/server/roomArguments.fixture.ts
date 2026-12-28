import { Any, Binary, enumOf, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
import { serve, ServiceModel } from "akanjs/service";
import { endpoint } from "../signal/endpoint";
import type { Guard, GuardScope } from "../signal/guard";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import { serverSignal } from "../signal/serverSignal";
import type { SignalContext } from "../signal/signalContext";
import { DatabaseSignal } from "../signal/signalRegistry";
import { slice } from "../signal/slice";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";

export class RoomArgStage extends enumOf("roomArgStage", ["in-review", "in", "review-in"] as const) {}

class RoomArgSpan extends via((f) => ({ label: f(String), note: f(String).optional() })) {}
ConstantRegistry.buildScalar("roomArgSpan", RoomArgSpan, { RoomArgSpan });

const RoomArgInput = via((f) => ({ title: f(String), at: f(Date), tag: f(String), stage: f(RoomArgStage) }));
const RoomArgObject = via(RoomArgInput, () => ({}));
const RoomArgLight = via(RoomArgObject, ["title", "at", "tag", "stage"] as const, () => ({}));
const RoomArgFull = via(RoomArgObject, RoomArgLight, () => ({}));
const RoomArgInsight = via(RoomArgFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) }));
export const roomArgConstant = ConstantRegistry.buildModel(
  "roomArg",
  RoomArgInput,
  RoomArgObject,
  RoomArgFull,
  RoomArgLight,
  RoomArgInsight,
  { RoomArgInput, RoomArgObject, RoomArgFull, RoomArgLight, RoomArgInsight },
);

class RoomArgFilter extends from(RoomArgFull, (filter) => ({
  query: {
    onDay: filter()
      .arg("at", Date)
      .query((at) => ({ at })),
    inTags: filter()
      .arg("tags", [String])
      .query((tags, q) => ({ tag: q.oneOf(tags) })),
    inStage: filter()
      .arg("stage", RoomArgStage)
      .query((stage) => ({ stage })),
  },
  sort: {},
})) {}
class RoomArgDoc extends by(RoomArgFull) {}
class RoomArgModel extends into(RoomArgDoc, RoomArgFilter, roomArgConstant, () => ({})) {}
const roomArgDatabase = DatabaseRegistry.buildModel(
  "roomArg",
  RoomArgInput as unknown as DatabaseCls<InstanceType<typeof RoomArgInput>>,
  RoomArgDoc,
  RoomArgModel,
  RoomArgObject,
  RoomArgInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  RoomArgFilter,
);

class RoomArgService extends serve(roomArgDatabase, () => ({})) {}
const roomArgServiceModel = ServiceModel.fromModel(RoomArgService, roomArgConstant, roomArgDatabase);

export class RoomArgHeld implements Guard {
  static name = "RoomArgHeld";
  static scope: GuardScope = "resource";
  static readonly withdrawn = new Set<string>();
  static isAway = false;
  canPass(context: SignalContext) {
    if (RoomArgHeld.isAway) throw new Error("the database is away");
    return !RoomArgHeld.withdrawn.has(JSON.stringify(context.args[0]));
  }
}

class RoomArgInternal extends internal(roomArgServiceModel, () => ({})) {}
class RoomArgEndpoint extends endpoint(roomArgServiceModel, (builder) => ({
  roomAt: builder.pubsub(String, { guards: [Public] }).room("at", Date),
  roomIn: builder.pubsub(String, { guards: [Public] }).room("tags", [String]),
  roomOf: builder.pubsub(String, { guards: [RoomArgHeld] }).room("shape", Any),
  roomStage: builder
    .pubsub(String, { guards: [Public] })
    .room("stage", RoomArgStage)
    .room("next", RoomArgStage),
  roomPair: builder
    .pubsub(String, { guards: [Public] })
    .room("left", String)
    .room("right", String),
  roomSpan: builder.pubsub(String, { guards: [Public] }).room("span", RoomArgSpan),
  roomKey: builder.pubsub(String, { guards: [Public] }).room("device", Binary),
  roomBytes: builder.pubsub(Binary, { guards: [Public] }).room("at", Date),
})) {}
interface RoomArgQueries {
  roomArgService: Record<"queryOnDay" | "queryInTags" | "queryInStage", (arg: unknown) => never>;
}
class RoomArgSlice extends slice(
  roomArgServiceModel,
  { guards: { root: Public, get: Public, cru: Public } },
  (init) => ({
    onDay: init({ guards: [Public] })
      .param("at", Date)
      .live()
      .exec(function (at) {
        return (this as unknown as RoomArgQueries).roomArgService.queryOnDay(at);
      }),
    inTags: init({ guards: [Public] })
      .search("tags", [String])
      .search("since", Date)
      .live()
      .exec(function (tags) {
        return (this as unknown as RoomArgQueries).roomArgService.queryInTags(tags);
      }),
    inStage: init({ guards: [Public] })
      .param("stage", RoomArgStage)
      .live()
      .exec(function (stage) {
        return (this as unknown as RoomArgQueries).roomArgService.queryInStage(stage);
      }),
    matching: init({ guards: [RoomArgHeld] })
      .search("shape", Any)
      .live()
      .exec(function (shape) {
        return (this as unknown as RoomArgQueries).roomArgService.queryInTags([(shape as { tag: string }).tag]);
      }),
  }),
) {}
class RoomArgServerSignal extends serverSignal(RoomArgEndpoint, RoomArgInternal) {}

export const roomArgSignal = new DatabaseSignal(RoomArgInternal, RoomArgEndpoint, RoomArgSlice, RoomArgServerSignal);

export const createRoomArgLib = () =>
  new AkanLib("roomArguments", {
    databases: [
      { constant: roomArgConstant, database: roomArgDatabase, service: roomArgServiceModel, signal: roomArgSignal },
    ],
    services: [],
    scalars: [],
    option: new AkanOption(),
  });
