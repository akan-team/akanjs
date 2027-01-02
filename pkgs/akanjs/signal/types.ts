import type { DefaultPrimitiveName, UnCls } from "akanjs/base";
import type { McpShelf } from "akanjs/common";
import type { AkanJob, ServiceModel } from "akanjs/service";
import type { RateLimitBudget } from "./endpointRateLimit";
import type { GuardCls } from "./guard";
import type { MiddlewareCls } from "./middleware";
import type { SliceCls } from "./slice";

export type CnstOf<S extends ServiceModel> = NonNullable<S["cnst"]>;
export type DbOf<S extends ServiceModel> = NonNullable<S["db"]>;
export type SrvOf<S extends ServiceModel> = S["srv"];
export type SrvRefName<S extends ServiceModel> = SrvOf<S>["refName"];
export type SrvMap<S extends ServiceModel> = S["srvMap"];

export type CnstRefName<S extends ServiceModel> = CnstOf<S>["refName"];
export type CnstInput<S extends ServiceModel> = CnstOf<S>["_Input"];
export type CnstFull<S extends ServiceModel> = CnstOf<S>["_Full"];
export type CnstLight<S extends ServiceModel> = CnstOf<S>["_Light"];
export type CnstInsight<S extends ServiceModel> = CnstOf<S>["_Insight"];
export type CnstDefault<S extends ServiceModel> = CnstOf<S>["_Default"];
export type CnstDefaultInput<S extends ServiceModel> = CnstOf<S>["_DefaultInput"];
/** @internal */
export type CnstDefaultState<S extends ServiceModel> = CnstOf<S>["_DefaultState"];
/** @internal */
export type CnstStateLight<S extends ServiceModel> = CnstOf<S>["_StateLight"];
/** @internal */
export type CnstStateInsight<S extends ServiceModel> = CnstOf<S>["_StateInsight"];
export type CnstPurifiedInput<S extends ServiceModel> = CnstOf<S>["_PurifiedInput"];
export type CnstCapitalizedRefName<S extends ServiceModel> = CnstOf<S>["_CapitalizedRefName"];

export type DbFilter<S extends ServiceModel> = DbOf<S>["_Filter"];
export type DbDoc<S extends ServiceModel> = DbOf<S>["_Doc"];
/** @internal */
export type DbQuery<S extends ServiceModel> = DbOf<S>["_Query"];
export type DbSort<S extends ServiceModel> = DbOf<S>["_Sort"];

export type SlceSrv<S extends SliceCls> = S["srv"];
export type SlceCnstRefName<S extends SliceCls> = CnstRefName<SlceSrv<S>>;
export type SlceCnstInput<S extends SliceCls> = CnstInput<SlceSrv<S>>;
export type SlceCnstFull<S extends SliceCls> = CnstFull<SlceSrv<S>>;
export type SlceCnstLight<S extends SliceCls> = CnstLight<SlceSrv<S>>;
export type SlceCnstInsight<S extends SliceCls> = CnstInsight<SlceSrv<S>>;
export type SlceCnstDefault<S extends SliceCls> = CnstDefault<SlceSrv<S>>;
export type SlceCnstDefaultInput<S extends SliceCls> = CnstDefaultInput<SlceSrv<S>>;
/** @internal */
export type SlceCnstDefaultState<S extends SliceCls> = CnstDefaultState<SlceSrv<S>>;
export type SlceCnstPurifiedInput<S extends SliceCls> = CnstPurifiedInput<SlceSrv<S>>;
export type SlceCnstCapitalizedRefName<S extends SliceCls> = CnstCapitalizedRefName<SlceSrv<S>>;
/** @internal */
export type SlceCnstStateLight<S extends SliceCls> = CnstStateLight<SlceSrv<S>>;
/** @internal */
export type SlceCnstStateInsight<S extends SliceCls> = CnstStateInsight<SlceSrv<S>>;
export type SlceDbFilter<S extends SliceCls> = DbFilter<SlceSrv<S>>;
/** @internal */
export type SlceDbQuery<S extends SliceCls> = DbQuery<SlceSrv<S>>;
export type SlceDbSort<S extends SliceCls> = DbSort<SlceSrv<S>>;

export const argTypes = ["body", "param", "search", "upload", "msg", "room"] as const;
export type ArgType = (typeof argTypes)[number];

export type InternalEnabled = boolean | (() => boolean);

interface InitOption {
  serverMode?: "federation" | "batch" | "all";
  operationMode?: ("cloud" | "edge" | "local" | (string & {}))[];
  enabled?: InternalEnabled;
  /** Instances booting together take turns and one that waited skips its own run; unset, every instance runs it. */
  once?: boolean;
}

interface TimerOption {
  serverMode?: "federation" | "batch" | "all";
  operationMode?: ("cloud" | "edge" | "local" | (string & {}))[];
  lock?: boolean;
  /**
   * A `cron` under a host that stops its app when idle (`option.hostApps`). Unset, the host starts the app again for
   * the next tick; `false`, the job runs only while the app is up; a function, with `this` the internal, names when
   * the job next has work (`null` for none), and the app is started for the first tick at or after it.
   */
  wake?: false | ((this: any) => Promise<Date | null> | Date | null);
  /** The IANA zone a `cron` runs in (`Asia/Seoul`); unset, the server's. */
  timeZone?: string;
  enabled?: InternalEnabled;
}

export type HttpMutationMethod = "POST" | "PATCH" | "PUT" | "DELETE";

export interface LiveEndpointOption {
  refName: string;
  sliceKey: string;
  sort: string[];
  fallback: "invalidate" | null;
  payload: "light" | "id";
  /** Room arguments that must be empty for the room to exist at all. Enforced here as well as in the client. */
  pauseOn: string[];
}

/** A dictionary error key, `<module>.error.<key>`: what an `Err` carries and the wire's `error` field names. */
export type EndpointErrorKey = `${string}.error.${string}`;
/** The errors an endpoint answers with on purpose, by HTTP status: `{ 409: ["ticket.error.locked"] }`. */
export interface EndpointErrors {
  readonly [status: number]: readonly EndpointErrorKey[];
}

export interface SignalOption<Response = any, Nullable extends boolean = false, _Key = keyof UnCls<Response>>
  extends InitOption, TimerOption {
  nullable?: Nullable;
  name?: string;
  default?: boolean;
  path?: string;
  serverMode?: "federation" | "batch" | "all";
  /**
   * Milliseconds; the server rejects with `base.error.gatewayTimeout` and the client sizes its request budget from
   * it. An internal's run fails with `jobTimeout`: its lease is let go, a queue job spends the attempt, and the next run
   * starts. Neither stops the handler, which runs to completion, beside that next run if need be.
   */
  timeout?: number;
  /** Jobs of a `process` one server runs at once, 1 unless named. Only 1 keeps their order. */
  concurrency?: number;
  /**
   * A `process` job that failed its last attempt, with `this` the internal: the dead letter, called once per job on
   * whichever queue ran it. Throwing from it is logged and changes nothing.
   */
  onFailed?: (this: any, job: AkanJob, error: unknown) => Promise<void> | void;
  partial?: _Key[] | readonly _Key[];
  /**
   * Milliseconds to reuse the answer, keyed by endpoint and arguments; unset caches nothing. Only a `query` with no
   * internal argument may carry one (those answer per caller), and the lookup runs after the guards.
   */
  cache?: number;
  /**
   * Calls per caller per window, refused with 429 `base.error.tooManyRequests`. `by: "ip"` is counted before the body
   * is read, `by: "account"` after the middlewares and before the guards; `false` exempts it from the app's default.
   */
  rateLimit?: RateLimitBudget | false;
  guards?: GuardCls[];
  middlewares?: MiddlewareCls[];
  prefix?: false | string;
  globalPrefix?: false;
  /** HTTP verb of a `mutation`, `POST` unless named. */
  method?: HttpMutationMethod;
  /**
   * Lets another site's page post a form to a `mutation`, also with no origin named, as a payment page's return is. No
   * cookie reaches it, from any caller, so there is no session to ride: what it does must rest on a signature in the
   * call, not on who the browser belongs to or where it calls from. Other endpoint types ignore it.
   */
  crossSite?: true;
  /**
   * Marks the `mutation` a form's file fields upload to. It gets a pick of files in one call; with `"each"` every file
   * comes in a call of its own, three at a time, and what arrived stays in the form when the line drops.
   */
  fileUpload?: boolean | "each";
  /**
   * `false` keeps it out of the MCP catalogue (default `true`), and `"agent"` keeps it off `/mcp` while the in-process
   * agent (`AgentToolsRole`, `agentService.loop`) still lists it; curation, not authorization — HTTP still serves it.
   */
  mcp?: McpShelf;
  /**
   * A `mutation`'s MCP `destructiveHint` where its key misleads: `true` for `archiveOrder`, `false` for a `drop…` that
   * loses nothing. `agentService.loop` refuses a destructive tool unless `approve` allows it.
   */
  destructive?: boolean;
  /**
   * The errors this endpoint throws on purpose, by status. Published as OpenAPI responses and in the MCP tool's
   * description; outside production, throwing a key this leaves out is warned about once.
   */
  errors?: EndpointErrors;
  /**
   * A slow subscriber of a `pubsub(Binary)`: `"coalesce"` (default) keeps only the newest frame per room, `"queue"`
   * delivers every frame and disconnects a subscriber further behind than `AKAN_WS_BACKPRESSURE_LIMIT` (1 MiB).
   */
  backpressure?: "coalesce" | "queue";
  /** Set by the resolver on the pubsub endpoint it generates for a `.live()` slice, never by hand. */
  live?: LiveEndpointOption;

  scheduleType?: "init" | "destroy" | "cron" | "interval" | "timeout";
  scheduleCron?: string;
  scheduleTime?: number;
  lock?: boolean;
  enabled?: InternalEnabled;
}

interface SerializedSignalOption {
  args: SerializedArg[];
  path?: string;
  prefix?: false | string;
  globalPrefix?: false;
  guards?: string[];
  method?: HttpMutationMethod;
  fileUpload?: boolean | "each";
  /** Only ever `false` or `"agent"`, when declared. Resolved here because the API explorer holds guard names, not classes. */
  mcp?: false | "agent";
  /** Only ever `false`, when a guard declares `static agents = false` (a person-only act). */
  agents?: false;
}
export interface SerializedSlice extends SerializedSignalOption {
  /** `sort`: keys a subscriber may place a new row under itself (others refetch); `pauseOn` travels only when set. */
  live?: { sort: string[]; pauseOn?: string[] };
  /** The model filter's sort keys, the values its list's `sort` argument takes. */
  sortKeys?: string[];
}

export interface SerializedReturns {
  refName: Exclude<DefaultPrimitiveName, "Map" | "Upload"> | (string & {});
  modelType?: "input" | "full" | "light" | "insight" | "scalar"; // undefined when primitive
  arrDepth?: number;
  partial?: string[];
  nullable?: boolean;
}
export interface SerializedArg {
  type: ArgType;
  refName: Exclude<DefaultPrimitiveName, "Map"> | (string & {});
  name: string;
  modelType?: "input" | "object" | "insight" | "scalar"; // undefined when primitive
  arrDepth?: number;
  nullable?: boolean;
  example?: string | number | boolean | Date;
  enum?: string;
  oneOf?: (string | number)[];
  /** The most items a list argument takes, where its declaration names one. */
  maxItems?: number;
  /** The model a filter's id argument points at, so a UI can offer a picker. */
  ref?: string;
}
export interface SerializedEndpoint extends SerializedSignalOption {
  type: "query" | "mutation" | "pubsub" | "message";
  returns: SerializedReturns;
  /** Milliseconds; the client sizes its request budget from it. */
  timeout?: number;
  errors?: EndpointErrors;
  destructive?: boolean;
}
export interface SerializedFilter {
  filter: { [key: string]: SerializedArg[] };
  sortKeys: string[];
  /** The field map behind each sort key, which a live subscriber needs to place a new row itself. */
  sorts?: { [key: string]: { [path: string]: 1 | -1 } };
}

export interface SerializedSignal {
  prefix?: string;
  slice?: { [key: string]: SerializedSlice };
  endpoint: { [key: string]: SerializedEndpoint };
  filter?: SerializedFilter;
  getGuards?: string[];
  cruGuards?: string[];
  createGuards?: string[];
  updateGuards?: string[];
  removeGuards?: string[];
  /** Generated CRUD verbs kept off the agent shelf, carried here because `GeneratedEndpoints.crud` synthesizes them. */
  mcp?: SerializedSignalShelf;
  /** Generated CRUD verbs the server does not mount at all, so no client synthesizes them. */
  crud?: SerializedSignalMcp;
  /** Which generated CRUD verbs a person-only guard protects, by the same verb map; only the `false` keys travel. */
  agents?: SerializedSignalMcp;
  /** The app or lib that registered the signal, first registrant first: an app extending a lib module reads `["shared", "shop"]`. */
  origin?: string[];
}

/** The generated CRUD verbs not on `/mcp`, by the same verb map; `"agent"` ones are still listed to the in-process agent. */
export interface SerializedSignalShelf {
  get?: false | "agent";
  create?: false | "agent";
  update?: false | "agent";
  remove?: false | "agent";
}

/** Keyed by generated verb, mirroring the `guards` map `slice()` takes. The root slice's own flag rides on `slice[""]`. */
export interface SerializedSignalMcp {
  get?: false;
  create?: false;
  update?: false;
  remove?: false;
}

export type SignalType = "restapi" | "websocket";

/** @internal Where a client's copy of a room stands: the numbering it came from, and the last frame it took. */
export type WebsocketRoomCursor = { epoch: string; seq: number };
/**
 * `since` asks a resubscribe to send what was published after it, if the server still can. `token` numbers one
 * subscribe and comes back on its error frame, so a refusal is matched to the subscribe it answers.
 * @internal
 */
export type WebsocketReqData = {
  key: string;
  data: unknown[];
  subscribe?: boolean;
  since?: WebsocketRoomCursor;
  /** On a live room's subscribe: the `x-akan-live-read` cursors of the answers the subscriber shows. */
  reads?: string[];
  token?: number;
  /** The room was accepted before, as `since` says too: it is taken past the limit a new one is refused at. */
  rejoin?: boolean;
};
/** @internal */
export type WebsocketMessageData = { type: "msg"; key: string; data: object | object[] };
/**
 * `op` is relative to the room, not the database: a row edited out of a filter is `leave` there and `enter` where it
 * joined, a soft delete is `leave` everywhere, and `invalidate` (no document) means refetch.
 * @internal
 */
export interface LiveEventPayload {
  op: "enter" | "update" | "leave" | "invalidate";
  id: string;
  light?: object | null;
  /** The fields of `light` that each viewer may read another value of: here they hold what a stranger reads. */
  own?: string[];
  /** How many browsers were told at once, given from a hundred on: a list read again for it waits longer for each. */
  viewers?: number;
}

/**
 * `roomId` is the room the server joined, and every frame of the room carries it. `requestRoomId` is the joined label of
 * the arguments the client sent, which two rooms can share, so a client matches an ack by its `token`.
 * @internal
 */
export type WebsocketSubscribeAck = {
  type: "sub";
  roomId: string;
  requestRoomId: string;
  subscribe: boolean;
  /** The room's numbering at the subscribe, when the server numbers its frames. */
  cursor?: WebsocketRoomCursor;
  /** Answering `since`: `true` when every frame after it was sent ahead of this ack, `false` for a gap. */
  replayed?: boolean;
  /** Answering `reads`: `true` when nothing the room shows was written since, `false` when something was or may have been. */
  current?: boolean;
  /** The subscribe frame this answers. */
  token?: number;
};
/** @internal `seq` numbers the frames one server process delivers for a room, one apart. */
export type WebsocketPublishData = { type: "pub"; roomId: string; data: object | object[] | null; seq?: number };
/** @internal `token` is the auth frame's own; a room taken back without one, as after a right was withdrawn, has none. */
export type WebsocketAuthAck = { type: "auth"; revokedRooms: string[]; token?: number };
/**
 * The room may have missed events another server published, while this socket stayed open and numbered no hole. `seq`
 * numbers it among the room's `pub` frames, so a socket that missed it under backpressure sees a hole instead.
 * @internal
 */
export type WebsocketResyncData = { type: "resync"; roomId: string; seq?: number };
/** @internal */
export type WebsocketResData =
  | WebsocketMessageData
  | WebsocketSubscribeAck
  | WebsocketPublishData
  | WebsocketAuthAck
  | WebsocketResyncData;
