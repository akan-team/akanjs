import { AkanError, Any, type BackendEnv, Binary, FIELD_META, INTERNAL_META, SLICE_META } from "akanjs/base";
import { sliceNames } from "akanjs/common";
import { serialize } from "akanjs/constant";
import type {
  AkanJobOptions,
  DocumentStore,
  InjectRegistry,
  LiveChange,
  LiveRegistry,
  LiveRoomTarget,
  WebsocketAdaptor,
} from "akanjs/service";
import { LiveOrder } from "../../service/liveOrder";
import type { Endpoint, EndpointCls } from "../../signal/endpoint";
import { EndpointInfo } from "../../signal/endpointInfo";
import type { Internal, InternalCls } from "../../signal/internal";
import type { InternalInfo } from "../../signal/internalInfo";
import type { MiddlewareCls } from "../../signal/middleware";
import { ReturnResolver } from "../../signal/returnResolver";
import { RoomKey } from "../../signal/roomKey";
import type { ServerSignal, ServerSignalCls } from "../../signal/serverSignal";
import { type RoomLook, SignalContext } from "../../signal/signalContext";
import type { SliceCls } from "../../signal/slice";
import type { SliceInfo } from "../../signal/sliceInfo";
import type { LiveEventPayload, WebsocketMessageData } from "../../signal/types";
import type { WebSocketExecutionContext } from "../../signal/webSocketExecutionContext";
import { endpointRequests } from "../metrics/requestMetrics";
import type { HttpRoutes, LocalPublish, SignalRoutes, WebsocketRoutes } from "../routeTypes";
import type { RoomReplay } from "../routing/roomReplay";
import { EndpointChecks } from "./endpointChecks";
import { httpEndpointHandler } from "./httpEndpointHandler";
import { invalidSignal as invalid } from "./invalidSignal";
import { JobArgs } from "./jobArgs";
import { JobTrace } from "./jobTrace";
import { LiveReads } from "./liveReads";
import { LiveRooms } from "./liveRooms";
import { ScheduleResolver, type ServerMode } from "./scheduleResolver";
import { SendOrder } from "./sendOrder";
import { signalResolverLogger } from "./signalResolverLogger";
import { SliceResolver } from "./sliceResolver";
import { websocketOf } from "./websocketOf";

type LiveChangeListener = (doc: unknown, type: unknown, previous?: unknown) => void;
type LiveRoute = (
  next: Record<string, unknown>,
  previous?: Record<string, unknown>,
  tellOthers?: (roomId: string, payload: LiveEventPayload) => void,
) => Promise<void>;
type HttpMethodRoutes = Record<string, (req: Bun.BunRequest) => Response | Promise<Response | undefined> | undefined>;

export class SignalResolver {
  static logger = signalResolverLogger;

  static #localPublish: LocalPublish = () => {
    SignalResolver.logger.verbose(`Local publish is not initialized yet`);
  };
  static #replay: RoomReplay | null = null;
  static readonly #coalescingRooms = new Set<string>();
  static readonly #liveRoutes = new Map<string, { store: DocumentStore; route: LiveRoute }>();

  static coalescesRoom(roomId: string): boolean {
    const separator = roomId.indexOf("-");
    return SignalResolver.#coalescingRooms.has(separator >= 0 ? roomId.slice(0, separator) : roomId);
  }
  static setLocalPublish(
    localPublish: LocalPublish,
    websocket: WebsocketAdaptor,
    live?: LiveRegistry,
    roomReplay: RoomReplay | null = null,
    resync?: (roomId: string) => void,
  ) {
    SignalResolver.#localPublish = localPublish;
    SignalResolver.#replay = roomReplay;
    LiveRooms.setReplay(roomReplay);
    websocket.setEventHandler((roomId, data) => localPublish(roomId, data as object | object[] | Uint8Array | null));
    // A room that missed events cannot tell which ones: a live room is invalidated and refetches, any other is told to.
    websocket.onRecovered?.((rooms) => {
      const liveRooms = new Set(live?.syncHub.roomIds());
      const crowd = live ? SignalResolver.#crowdIn(live, rooms) : {};
      for (const roomId of rooms)
        if (liveRooms.has(roomId))
          localPublish(roomId, { op: "invalidate", id: "", ...crowd } satisfies LiveEventPayload);
        else resync?.(roomId);
    });
    websocket.onChange?.((change) => {
      void SignalResolver.#routeChange(change, live).catch((error: unknown) =>
        SignalResolver.logger.warn(`Live routing failed for ${change.refName}: ${String(error)}`),
      );
    });
    if (!live) return;
    const changes = LiveReads.logOf(live);
    if (changes.models.length) websocket.followChanges?.(changes.models, changes);
    if (!websocket.reportLiveModels) return;
    live.syncHub.onModelsChange((models) => websocket.reportLiveModels?.(models));
    websocket.reportLiveModels(live.syncHub.models());
  }
  static #crowdIn(live: LiveRegistry, roomIds: string[]): Pick<LiveEventPayload, "viewers"> {
    const viewers = live.syncHub.viewersIn(roomIds);
    return viewers >= 100 ? { viewers } : {};
  }
  static async #routeChange({ refName, next, previous }: LiveChange, live?: LiveRegistry) {
    const target = SignalResolver.#liveRoutes.get(refName);
    if (!target || !live?.syncHub.roomCountOf(refName)) return;
    await target.route(
      target.store.deserialize(next) as Record<string, unknown>,
      previous ? (target.store.deserialize(previous) as Record<string, unknown>) : undefined,
    );
  }
  static resolveServerSignal(
    serverSignalCls: ServerSignalCls,
    { registry, live }: { registry: InjectRegistry; live: LiveRegistry },
  ): ServerSignalCls {
    const endpointMeta = EndpointInfo.metaOf(serverSignalCls);
    const internalMeta = serverSignalCls[INTERNAL_META] as { [key: string]: InternalInfo };
    const websocket = websocketOf(registry);
    const order = new SendOrder();
    Object.entries(endpointMeta).forEach(([key, endpointInfo]) => {
      if (endpointInfo.type !== "pubsub") throw invalid(`Endpoint ${key} is not a pubsub endpoint`);
      const isBinaryFrame = endpointInfo.returns.returnRef === Binary && !endpointInfo.returns.arrDepth;
      if (isBinaryFrame && endpointInfo.signalOption.backpressure !== "queue") SignalResolver.#coalescingRooms.add(key);
      let warnedRawBytes = false;
      const serializeFn = (data: unknown) =>
        serialize(endpointInfo.returns.returnRef, endpointInfo.returns.arrDepth, data, "object", {
          nullable: endpointInfo.returns.nullable,
        });
      Object.assign(serverSignalCls.prototype, {
        [key]: async function (this: ServerSignal, ...args: any) {
          const roomArgs = args.slice(0, -1);
          const roomId = RoomKey.idOfPublished(key, endpointInfo.args, roomArgs);
          const published: unknown = args.at(-1);
          //? A null goes on, to be refused where the return does not allow it.
          if (published != null && SignalResolver.#replay?.reaches(roomId) === false) return;
          const resolving = ReturnResolver.resolveReturn(published, {
            returnRef: endpointInfo.returns.returnRef,
            arrDepth: endpointInfo.returns.arrDepth,
            registry,
            live,
          });
          await order.send(roomId, resolving, (resolvedData) => {
            if (isBinaryFrame) {
              const bytes = Binary._parse(resolvedData as Uint8Array) as Uint8Array;
              websocket.publish(roomId, bytes, { coalesce: SignalResolver.coalescesRoom(roomId) });
              SignalResolver.#localPublish(roomId, bytes);
              return;
            }
            if (resolvedData === null || resolvedData === undefined) {
              if (!endpointInfo.returns.nullable && endpointInfo.returns.returnRef !== Any)
                throw invalid(
                  `pubsub ${key} published ${resolvedData}, but its return is not nullable: publish a value, or declare { nullable: true } and publish null`,
                );
              websocket.publish(roomId, null);
              SignalResolver.#localPublish(roomId, null);
              return;
            }
            const serializedData = serializeFn(resolvedData) as object | object[] | null;
            if (serializedData === null || serializedData === undefined) {
              this.logger.warn(`Failed to serialize data for ${key}`);
              return;
            }
            if (!warnedRawBytes && ArrayBuffer.isView(serializedData)) {
              warnedRawBytes = true;
              this.logger.warn(`${key} publishes bytes but does not return Binary; declare pubsub(Binary) instead.`);
            }
            websocket.publish(roomId, serializedData);
            SignalResolver.#localPublish(roomId, serializedData);
          });
        },
      });
    });
    Object.entries(internalMeta).forEach(([key, internalInfo]) => {
      if (internalInfo.type !== "process") throw invalid(`Internal ${key} is not a process internal`);
      const argLength = internalInfo.args.length;
      Object.assign(serverSignalCls.prototype, {
        [key]: async function (this: ServerSignal, ...args: [...args: any, jobOptions?: AkanJobOptions]) {
          const jobArgs = JobArgs.queued(key, internalInfo.args, args.slice(0, argLength));
          const jobOptions = args.at(argLength) as AkanJobOptions | undefined;
          return await this.queue.registerProcessQueue(key, jobArgs, JobTrace.linked(jobOptions));
        },
      });
    });
    return serverSignalCls;
  }
  // Query-level writes (update<Filter>, updateById, …) fire no document hooks, so they never reach a live room.
  // Each server routes its own rooms; publishChange ships whole docs (secret fields too) over the app's own channel.
  static registerLiveSync(
    sliceCls: SliceCls,
    { registry, live }: { registry: InjectRegistry; live: LiveRegistry },
  ): string[] {
    const sliceMeta = sliceCls[SLICE_META] as { [key: string]: SliceInfo };
    const cnst = sliceCls.srv.cnst;
    if (!cnst) return [];
    const refName = cnst.refName;
    const liveKeys = Object.entries(sliceMeta)
      .filter(([, sliceInfo]) => sliceInfo.liveOption && sliceInfo.execFn)
      .map(([key]) => sliceNames(refName, key).endpoint.live);
    if (!liveKeys.length) return [];
    const service = live.service.get(refName) as
      | {
          listenPost: (type: "create" | "update" | "remove", listener: LiveChangeListener) => unknown;
          __databaseModel: { __store: DocumentStore };
        }
      | undefined;
    if (!service) throw new AkanError("notRegistered", `Live slice on "${refName}" has no service to listen to`);
    const store = service.__databaseModel.__store;
    LiveReads.track(live, refName, service, store);
    const websocket = websocketOf(registry);
    const order = new SendOrder();
    //? By name, or a list whose query asks for a secret field would lose the row: a read leaves those out.
    const select = Object.fromEntries(Object.keys(sliceCls.srv.db?.doc[FIELD_META] ?? {}).map((key) => [key, true]));
    const read = async (id: string) => await store.findOne({ id }, { withRemoved: true, select });
    const writes = new LiveOrder({ hub: live.syncHub, refName, read });
    let ownFields: ReturnType<typeof ReturnResolver.ownFieldsOf> | null = null;
    const send = async (
      row: Record<string, unknown>,
      targets: LiveRoomTarget[],
      tellOthers?: Parameters<LiveRoute>[2],
    ) => {
      const id = String(row.id);
      const crowd = SignalResolver.#crowdIn(
        live,
        targets.map(({ roomId }) => roomId),
      );
      //? A list drops a row by its id, and the row as it is now belongs to the lists it is in.
      const showsRow = ({ invalidate, op, payload }: LiveRoomTarget) =>
        !invalidate && op !== "leave" && payload === "light";
      const needsLight = targets.some(showsRow);
      // `resolveReturn`, not `mask`: a page renders this, and `mask` would also drop `visual` fields.
      const resolving = needsLight
        ? ReturnResolver.resolveReturn(row, { returnRef: cnst.light, arrDepth: 0, registry, live })
        : Promise.resolve(null);
      const tell = (payloadOf: (target: LiveRoomTarget) => LiveEventPayload) => {
        for (const target of targets) {
          const payload = payloadOf(target);
          SignalResolver.#localPublish(target.roomId, payload);
          tellOthers?.(target.roomId, payload);
        }
      };
      const tellToRead = (why: string) => {
        SignalResolver.logger.warn(
          `The light ${refName} ${id} ${why}, so the lists that show it are read again instead.`,
        );
        tell(({ invalidate }) => ({ op: "invalidate", id: invalidate ? "" : id, ...crowd }));
      };
      const tellRow = (light: unknown) => {
        const lightData = light ? (serialize(cnst.light, 0, light, "object", {}) as object | null) : null;
        if (needsLight) ownFields ??= ReturnResolver.ownFieldsOf(cnst.light, live);
        const own = needsLight ? ownFields?.filter(({ isIn }) => isIn(row)).map(({ key }) => key) : null;
        const told = { light: lightData, ...(own?.length ? { own } : {}) };
        tell((target) =>
          target.invalidate
            ? { op: "invalidate", id: "", ...crowd }
            : { op: target.op, id, ...(showsRow(target) ? told : { light: null }), ...crowd },
        );
      };
      try {
        await order.send(id, resolving, tellRow, () =>
          tellToRead("has been resolving for ten seconds with later writes of it waiting"),
        );
      } catch (error) {
        //? Made for nobody: a field that takes somebody for granted throws here, and has an answer for each reader.
        tellToRead(`cannot be made for a whole room (${String(error)})`);
      }
    };
    const route: LiveRoute = async (next, previous, tellOthers) =>
      await writes.hear(next, previous, async (row, targets) => await send(row, targets, tellOthers));
    SignalResolver.#liveRoutes.set(refName, { store, route });
    const publish = async (next: Record<string, unknown>, previous?: Record<string, unknown>) => {
      websocket.publishChange?.({
        refName,
        next: store.serialize(next),
        previous: previous ? store.serialize(previous) : undefined,
      });
      // Without publishChange, per-room events reach another server only for rooms this server also holds.
      const tellOthers = websocket.publishChange
        ? undefined
        : (roomId: string, payload: LiveEventPayload) => websocket.publish(roomId, payload);
      await route(next, previous, tellOthers);
    };
    // Fire and forget: the write has already committed, and an unreachable subscriber must not fail it.
    const listener: LiveChangeListener = (doc, _type, previous) => {
      void publish(doc as Record<string, unknown>, previous as Record<string, unknown> | undefined).catch(
        (error: unknown) => SignalResolver.logger.warn(`Live publish failed for ${refName}: ${String(error)}`),
      );
    };
    service.listenPost("create", listener);
    service.listenPost("update", listener);
    service.listenPost("remove", listener);
    return liveKeys;
  }
  static resolveSchedule(internalCls: InternalCls, internal: Internal, serverMode: ServerMode) {
    ScheduleResolver.resolve(internalCls, internal, serverMode);
  }
  static getScheduleSkipReason(internalInfo: InternalInfo, serverMode: ServerMode) {
    return ScheduleResolver.skipReason(internalInfo, serverMode);
  }
  static resolveSlice(sliceCls: SliceCls): EndpointCls {
    return SliceResolver.resolve(sliceCls);
  }
  // Methods on one path merge; the same method twice fails boot, as the silently shadowed one may be the guarded one.
  static #mountHttpRoute(routes: HttpRoutes, path: string, handlers: HttpMethodRoutes, owner?: string) {
    const table = routes as Record<string, HttpMethodRoutes | undefined>;
    const existing = table[path];
    const conflict = Object.keys(handlers).find((method) => !!existing?.[method]);
    if (conflict)
      throw new AkanError(
        "routeConflict",
        `Route conflict: ${conflict} ${path} is declared more than once${owner ? ` (by "${owner}")` : ""}.`,
      );
    table[path] = { ...existing, ...handlers };
  }

  static mergeHttpRoutes(target: HttpRoutes, source: HttpRoutes) {
    for (const [path, handlers] of Object.entries((source ?? {}) as Record<string, HttpMethodRoutes>))
      SignalResolver.#mountHttpRoute(target, path, handlers);
  }

  static resolveEndpoint(
    endpointCls: EndpointCls,
    endpoint: Endpoint,
    {
      registry,
      env,
      live,
      middleware,
    }: { registry: InjectRegistry; env: BackendEnv; live: LiveRegistry; middleware: Map<string, MiddlewareCls> },
  ): SignalRoutes {
    const endpointMeta = EndpointInfo.metaOf(endpointCls);
    const routes: HttpRoutes = {};
    const routeOptions: NonNullable<SignalRoutes["routeOptions"]> = {};
    const wsRoutes: WebsocketRoutes = {};
    const defaultPrefix = endpointCls.srv.cnst?.refName;
    EndpointChecks.check(endpointMeta);
    Object.entries(endpointMeta).forEach(([key, endpointInfo]) => {
      const path = endpointInfo.getRoutePath(key, defaultPrefix);
      if (endpointInfo.signalOption.globalPrefix !== undefined) {
        routeOptions[path] = { globalPrefix: endpointInfo.signalOption.globalPrefix };
      }
      const calls = endpointRequests.of(`${endpointInfo.type}:${key}`);
      const normalHttpHandler = httpEndpointHandler(calls, key, endpointInfo, endpoint, {
        registry,
        env,
        live,
        middleware,
      });
      if (endpointInfo.signalOption.method && endpointInfo.type !== "mutation")
        SignalResolver.logger.warn(
          `"${key}" declares method ${endpointInfo.signalOption.method} on a ${endpointInfo.type}, which is ignored.`,
        );
      switch (endpointInfo.type) {
        case "query":
          SignalResolver.#mountHttpRoute(routes, path, { GET: normalHttpHandler }, key);
          break;
        case "mutation":
          SignalResolver.#mountHttpRoute(
            routes,
            path,
            { [endpointInfo.signalOption.method ?? "POST"]: normalHttpHandler },
            key,
          );
          break;
        case "pubsub":
          wsRoutes[key] = calls.tracked(
            LiveRooms.routeOf({ key, endpoint, endpointInfo, registry, env, live, middleware }),
          );
          break;
        case "message":
          wsRoutes[key] = calls.tracked(
            async (ws, message) =>
              await SignalContext.run(endpoint, endpointInfo, key, "websocket", async () => {
                const context = await new SignalContext(
                  key,
                  { ws, data: message, eventType: "message" },
                  { endpointInfo, adaptor: endpoint, registry, env, live, middleware },
                ).init();
                const result = (await context.exec()) as object | object[];
                await LiveRooms.keepCleanups(ws, context as SignalContext<WebSocketExecutionContext>);
                const messageData: WebsocketMessageData = { type: "msg", key, data: result };
                return messageData;
              }),
          );
          break;
        default:
          throw invalid(`Endpoint ${key} is not a valid endpoint type`);
      }
      SignalResolver.logger.verbose(`Resolved endpoint ${endpointInfo.type} ${path} for ${key}`);
    });
    return { routes, wsRoutes, routeOptions };
  }

  static revalidateWsRooms(
    ws: Bun.ServerWebSocket<any>,
    registry: InjectRegistry,
    live?: LiveRegistry,
    option: RoomLook = {},
  ): Promise<string[]> {
    return LiveRooms.revalidate(ws, registry, live, option);
  }

  static admitsWsSignIn(ws: Bun.ServerWebSocket<any>) {
    return LiveRooms.admitsSignIn(ws);
  }

  static async handleWsOpen(ws: Bun.ServerWebSocket<any>, registry: InjectRegistry) {
    await websocketOf(registry).registerSocket(ws);
  }

  static handleWsClose(ws: Bun.ServerWebSocket<any>, registry: InjectRegistry, live?: LiveRegistry) {
    return LiveRooms.close(ws, registry, live);
  }
}
