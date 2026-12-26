import { AkanError, Any, type BackendEnv, Binary, INTERNAL_META, SLICE_META } from "akanjs/base";
import { sliceNames } from "akanjs/common";
import { serialize } from "akanjs/constant";
import { DictionaryRegistry } from "akanjs/dictionary";
import type {
  AkanJobOptions,
  DocumentStore,
  InjectRegistry,
  LiveChange,
  LiveRegistry,
  LiveRoomTarget,
  WebsocketAdaptor,
} from "akanjs/service";
import type { Endpoint, EndpointCls } from "../../signal/endpoint";
import { EndpointErrorContract } from "../../signal/endpointErrorContract";
import { EndpointInfo } from "../../signal/endpointInfo";
import { Exception } from "../../signal/exception";
import type { Internal, InternalCls } from "../../signal/internal";
import { Machine } from "../../signal/internalArg";
import type { InternalInfo } from "../../signal/internalInfo";
import type { MiddlewareCls } from "../../signal/middleware";
import { ReturnResolver } from "../../signal/returnResolver";
import { RoomKey } from "../../signal/roomKey";
import type { ServerSignal, ServerSignalCls } from "../../signal/serverSignal";
import { SignalContext } from "../../signal/signalContext";
import { SignalDeclarationError } from "../../signal/signalDeclarationError";
import type { SliceCls } from "../../signal/slice";
import type { SliceInfo } from "../../signal/sliceInfo";
import type { LiveEventPayload, WebsocketMessageData, WebsocketSubscribeAck } from "../../signal/types";
import type { WebSocketExecutionContext } from "../../signal/webSocketExecutionContext";
import { type WsCleanup, type WsCleanupEvent, WsCleanups } from "../../signal/wsCleanups";
import { MachineToken } from "../machine/machineToken";
import { endpointRequests } from "../metrics/requestMetrics";
import type { HttpRoutes, LocalPublish, SignalRoutes, WebsocketRoutes } from "../routeTypes";
import type { RoomReplay } from "../routing/roomReplay";
import { httpEndpointHandler } from "./httpEndpointHandler";
import { invalidSignal as invalid } from "./invalidSignal";
import { JobArgs } from "./jobArgs";
import { JobTrace } from "./jobTrace";
import { LiveReads } from "./liveReads";
import { PendingSubscribes } from "./PendingSubscribes";
import { RoomAdmission } from "./roomAdmission";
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
  static readonly #coalescingRooms = new Set<string>();
  static readonly #liveRoutes = new Map<string, { store: DocumentStore; route: LiveRoute }>();

  static coalescesRoom(roomId: string): boolean {
    const separator = roomId.indexOf("-");
    return SignalResolver.#coalescingRooms.has(separator >= 0 ? roomId.slice(0, separator) : roomId);
  }
  static #roomReplay: RoomReplay | null = null;
  static setLocalPublish(
    localPublish: LocalPublish,
    websocket: WebsocketAdaptor,
    live?: LiveRegistry,
    roomReplay: RoomReplay | null = null,
    resync?: (roomId: string) => void,
  ) {
    SignalResolver.#localPublish = localPublish;
    SignalResolver.#roomReplay = roomReplay;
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
          const resolving = ReturnResolver.resolveReturn(args.at(-1), {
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
    const route: LiveRoute = async (next, previous, tellOthers) => {
      const targets = live.syncHub.route(refName, next, previous);
      if (!targets.length) return;
      const id = String(next.id);
      const crowd = SignalResolver.#crowdIn(
        live,
        targets.map(({ roomId }) => roomId),
      );
      const needsLight = targets.some((target) => !target.invalidate && target.payload === "light");
      // `resolveReturn`, not `mask`: a page renders this, and `mask` would also drop `visual` fields.
      const resolving = needsLight
        ? ReturnResolver.resolveReturn(next, { returnRef: cnst.light, arrDepth: 0, registry, live })
        : Promise.resolve(null);
      const tell = (payloadOf: (target: LiveRoomTarget) => LiveEventPayload) => {
        for (const target of targets) {
          const payload = payloadOf(target);
          SignalResolver.#localPublish(target.roomId, payload);
          tellOthers?.(target.roomId, payload);
        }
      };
      await order.send(
        id,
        resolving,
        (light) => {
          const lightData = light ? (serialize(cnst.light, 0, light, "object", {}) as object | null) : null;
          tell(({ invalidate, op, payload }) =>
            invalidate
              ? { op: "invalidate", id, ...crowd }
              : { op, id, light: payload === "light" ? lightData : null, ...crowd },
          );
        },
        () => {
          SignalResolver.logger.warn(
            `The light ${refName} ${id} has been resolving for ten seconds with later writes of it waiting, so the lists that show it are read again instead.`,
          );
          tell(() => ({ op: "invalidate", id, ...crowd }));
        },
      );
    };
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
  //? A call still running when its socket closes finishes after `handleWsClose`, which ran every cleanup it knew of.
  static #closedWs = new WeakSet<Bun.ServerWebSocket<unknown>>();
  static #pendingSubscribes = new PendingSubscribes();
  static #unacked = new WeakSet<object>();
  static #liveWsPubsubRoomCtx = new WeakMap<
    Bun.ServerWebSocket<unknown>,
    Map<string, SignalContext<WebSocketExecutionContext>>
  >();
  //? The handlers alone, as the rest of a message's context would wait for the close with them.
  static #messageCleanups = new WeakMap<Bun.ServerWebSocket<unknown>, WsCleanups>();
  static async #keepCleanups(ws: Bun.ServerWebSocket<unknown>, context: SignalContext<WebSocketExecutionContext>) {
    const wsCtx = context.getWebSocketContext();
    if (!wsCtx.cleanups.size) return;
    if (SignalResolver.#closedWs.has(ws))
      return await SignalResolver.#runLifecycleHandlers([context], ["unsubscribe", "disconnect"]);
    const kept = SignalResolver.#messageCleanups.get(ws) ?? new WsCleanups();
    wsCtx.cleanups = kept.adopt(wsCtx.cleanups);
    SignalResolver.#messageCleanups.set(ws, kept);
    SignalResolver.#limitCleanups(ws, context);
  }
  //? Closed rather than refused: every cleanup held runs, and the client comes back on a socket that holds none.
  static #limitCleanups(ws: Bun.ServerWebSocket<unknown>, context: SignalContext<WebSocketExecutionContext>) {
    if (context.getWebSocketContext().cleanups.size <= WsCleanups.max) return;
    SignalResolver.logger.warn(
      `"${context.key}" left more than ${WsCleanups.max} cleanups on one socket, so it was closed and they run now. Name a key, ws.on(event, handler, key), for one that replaces the one before it.`,
    );
    ws.close(1013, "too many cleanups");
  }
  // allSettled: a throwing app handler must not skip `unregisterSocket`, which would leak Redis room membership.
  // A Set, so a handler registered for both unsubscribe and disconnect runs once on close.
  static async #runLifecycleHandlers(
    contexts: SignalContext<WebSocketExecutionContext>[],
    events: WsCleanupEvent[],
    kept?: WsCleanups,
  ) {
    const handlers = new Set<WsCleanup>();
    for (const event of events) {
      for (const context of contexts)
        for (const handler of context.getWebSocketContext().cleanups[event]) handlers.add(handler);
      for (const handler of kept?.[event] ?? []) handlers.add(handler);
    }
    if (!handlers.size) return;
    const results = await Promise.allSettled([...handlers].map(async (handler) => await handler()));
    for (const result of results)
      if (result.status === "rejected")
        SignalResolver.logger.error(`WebSocket cleanup handler failed: ${result.reason}`);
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
    SignalResolver.#checkDeclarations(endpointMeta);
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
          wsRoutes[key] = calls.tracked(async (ws, message, event, request) => {
            const subscribe = event === "subscribe";
            const arrival = SignalResolver.#pendingSubscribes.arrive(ws, subscribe);
            const rechecks = SignalResolver.#pendingSubscribes.rechecksOf(ws);
            try {
              return await SignalContext.run(endpoint, endpointInfo, key, "websocket", async () => {
                const websocket = websocketOf(registry);
                const context = await new SignalContext(
                  key,
                  { ws, data: message, eventType: event ?? "unsubscribe" },
                  { endpointInfo, adaptor: endpoint, registry, env, live, middleware },
                ).init();
                const liveOption = endpointInfo.signalOption.live;
                //? Before the room id, which parses the arguments: a subscribe its guards refuse never reaches a parser.
                const query = subscribe ? await context.exec() : null;
                //? The client's own label, which two argument lists can share; rooms and matches use the escaped id.
                const requestRoomId = context.getRequestRoomId(key);
                const baseRoomId = context.getRoomId(key);
                if (subscribe) {
                  await SignalResolver.#assertStillAllowed(ws, context, rechecks);
                  const isClosed = SignalResolver.#closedWs.has(ws);
                  //? The request id, as no room was joined: a live room's id would drop the alias a resubscribe set.
                  const unsubscribed: WebsocketSubscribeAck = {
                    type: "sub",
                    roomId: requestRoomId,
                    requestRoomId,
                    subscribe: false,
                    ...(request?.token === undefined ? {} : { token: request.token }),
                  };
                  //? The close or the unsubscribe already left what it found, so a room joined now would stay joined.
                  if (isClosed || SignalResolver.#pendingSubscribes.isLeft(ws, baseRoomId, arrival)) {
                    await SignalResolver.#runLifecycleHandlers(
                      [context as SignalContext<WebSocketExecutionContext>],
                      isClosed ? ["unsubscribe", "disconnect"] : ["unsubscribe"],
                    );
                    return unsubscribed;
                  }
                  const roomId = liveOption ? context.getLiveRoomId(key, query) : baseRoomId;
                  const roomCtxMap = SignalResolver.#liveWsPubsubRoomCtx.get(ws) ?? new Map();
                  RoomAdmission.admit(ws, roomCtxMap, roomId, context, { live, query, rejoin: !!request?.rejoin });
                  SignalResolver.#liveWsPubsubRoomCtx.set(ws, roomCtxMap);
                  SignalResolver.#limitCleanups(ws, context as SignalContext<WebSocketExecutionContext>);
                  //? A binary frame goes out unnumbered, so a binary room acks no cursor and its resubscribe resyncs.
                  const isBinaryRoom = endpointInfo.returns.returnRef === Binary && !endpointInfo.returns.arrDepth;
                  const replay = isBinaryRoom ? null : SignalResolver.#roomReplay;
                  const joined = await SignalResolver.#awaitJoin(ws, roomId, context, websocket, replay, live);
                  if (!joined) return unsubscribed;
                  ws.subscribe(roomId);
                  //? In the same turn as the subscribe: a frame published after it is queued behind these, never ahead.
                  const missed = request?.since && replay ? replay.since(roomId, request.since) : null;
                  for (const frame of missed ?? []) ws.send(frame);
                  SignalResolver.logger.verbose(`WebSocket subscribed to room ${roomId}`);
                  const ack: WebsocketSubscribeAck = {
                    type: "sub",
                    roomId,
                    requestRoomId,
                    subscribe,
                    ...(joined.cursor ? { cursor: joined.cursor } : {}),
                    ...(request?.since ? { replayed: !!missed } : {}),
                    ...LiveReads.verdict(live, liveOption && { ...liveOption, roomId, query }, request?.reads),
                    ...(request?.token === undefined ? {} : { token: request.token }),
                  };
                  return ack;
                }
                SignalResolver.#pendingSubscribes.leave(ws, baseRoomId, arrival);
                const left = await SignalResolver.#leaveRoomsOf(ws, baseRoomId, websocket, liveOption && live);
                const roomId = left[0] ?? requestRoomId;
                const ack: WebsocketSubscribeAck = { type: "sub", roomId, requestRoomId, subscribe };
                return ack;
              });
            } finally {
              if (subscribe) SignalResolver.#pendingSubscribes.settle(ws);
            }
          });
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
                await SignalResolver.#keepCleanups(ws, context as SignalContext<WebSocketExecutionContext>);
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

  static async #leaveRoomsOf(
    ws: Bun.ServerWebSocket<unknown>,
    baseRoomId: string,
    websocket: WebsocketAdaptor,
    live?: LiveRegistry,
  ) {
    //? By the id the subscribe was matched with: a live room's id derived again now can differ (`.with(Ws)`).
    const heldRooms = [...(SignalResolver.#liveWsPubsubRoomCtx.get(ws) ?? [])].filter(
      ([, roomCtx]) => roomCtx.getRoomId(roomCtx.key) === baseRoomId,
    );
    for (const [roomId, roomCtx] of heldRooms) {
      SignalResolver.#leaveWsRoom(ws, roomId, roomCtx, websocket, live);
      SignalResolver.logger.verbose(`WebSocket unsubscribed from room ${roomId}`);
    }
    await SignalResolver.#runLifecycleHandlers(
      heldRooms.map(([, roomCtx]) => roomCtx),
      ["unsubscribe"],
    );
    return heldRooms.map(([roomId]) => roomId);
  }

  static #checkDeclarations(endpointMeta: { [key: string]: EndpointInfo }) {
    SignalResolver.#checkUnguarded(endpointMeta);
    SignalResolver.#warnMachineKeyless(endpointMeta);
    SignalResolver.#warnUndefinedErrors(endpointMeta);
    SignalResolver.#refuseMissingExec(endpointMeta);
  }
  // Security: an unguarded endpoint is refused at runtime; outside local operation the boot stops, failing the deploy.
  static #checkUnguarded(endpointMeta: { [key: string]: EndpointInfo }) {
    const unguarded = Object.entries(endpointMeta)
      .filter(([, endpointInfo]) => !endpointInfo.signalOption.guards?.length)
      .map(([key]) => key);
    if (!unguarded.length) return;
    const names = `${unguarded.join(", ")} declare${unguarded.length === 1 ? "s" : ""} no guards`;
    const fix = "Name the guards, or `guards: [Public]` to open one on purpose.";
    if (SignalResolver.#isLocalOperation()) {
      SignalResolver.logger.warn(`${names}, so every call to them is refused. ${fix}`);
      return;
    }
    throw new AkanError("unguardedEndpoint", `${names}, so every call to them would be refused. ${fix}`);
  }
  //? Read from the environment, not `getEnv()`: a test boots signals without the public env `getEnv()` requires.
  static #isLocalOperation() {
    if (process.env.NODE_ENV === "test") return true;
    const environment = process.env.AKAN_PUBLIC_ENV ?? "debug";
    return (process.env.AKAN_PUBLIC_OPERATION_MODE ?? (environment === "local" ? "local" : "cloud")) === "local";
  }
  // A declared key no dictionary defines is published to OpenAPI and MCP as an error nobody can translate. Skipped when
  // no dictionary is registered at all, as in a test that boots signals alone.
  static #warnUndefinedErrors(endpointMeta: { [key: string]: EndpointInfo }) {
    const declared = Object.entries(endpointMeta).flatMap(([key, endpointInfo]) =>
      EndpointErrorContract.keysOf(endpointInfo.signalOption.errors).map((errorKey) => `${key} → ${errorKey}`),
    );
    if (!declared.length || !DictionaryRegistry.getLanguages().length) return;
    const undefinedKeys = declared.filter((entry) => !DictionaryRegistry.hasKey(entry.split(" → ")[1] ?? ""));
    if (!undefinedKeys.length) return;
    SignalResolver.logger.warn(
      `${undefinedKeys.join(", ")}: declared in \`errors\`, defined in no dictionary's \`.error({})\`. Add the key, or drop it from the declaration.`,
    );
  }
  static #refuseMissingExec(endpointMeta: { [key: string]: EndpointInfo }) {
    const missing = Object.entries(endpointMeta)
      .filter(([, endpointInfo]) => endpointInfo.lacksExec)
      .map(([key]) => key);
    if (!missing.length) return;
    throw new SignalDeclarationError(
      "missingHandler",
      `${missing.join(", ")}: declared with no .exec(), so the server does not start. Add the handler; only a pubsub may go without one.`,
    );
  }
  static #warnMachineKeyless(endpointMeta: { [key: string]: EndpointInfo }) {
    if (MachineToken.canVerify()) return;
    const machineOnly = Object.entries(endpointMeta)
      .filter(([, endpointInfo]) => endpointInfo.internalArgs.some((arg) => arg.argRef === Machine))
      .map(([key]) => key);
    if (!machineOnly.length) return;
    SignalResolver.logger.error(
      `${machineOnly.join(", ")} take${machineOnly.length === 1 ? "s" : ""} .with(Machine), and this server has neither AKAN_MACHINE_PUBLIC_KEY nor AKAN_MACHINE_PRIVATE_KEY to verify a machine token: every machine call to ${machineOnly.length === 1 ? "it" : "them"} is refused.`,
    );
  }
  //? The ack vouches for what other servers publish after it, so the socket subscribes after the join: the client keys
  //? a live room's frames by the ack. Numbering starts first, so a frame sent meanwhile leaves a gap that resyncs.
  static async #awaitJoin(
    ws: Bun.ServerWebSocket<unknown>,
    roomId: string,
    context: SignalContext,
    websocket: WebsocketAdaptor,
    replay: RoomReplay | null,
    live: LiveRegistry,
  ) {
    replay?.watch(roomId);
    const cursor = replay?.cursor(roomId);
    SignalResolver.#unacked.add(context);
    try {
      await websocket.joinRoom(ws, roomId, { live: context.endpointInfo.signalOption.live?.refName });
    } catch (error) {
      const roomCtx = context as SignalContext<WebSocketExecutionContext>;
      if (SignalResolver.#leaveWsRoom(ws, roomId, roomCtx, websocket, live))
        await SignalResolver.#runLifecycleHandlers([roomCtx], ["unsubscribe"]);
      throw error;
    } finally {
      SignalResolver.#unacked.delete(context);
    }
    return SignalResolver.#liveWsPubsubRoomCtx.get(ws)?.get(roomId) === context ? { cursor } : null;
  }

  //? No await after the last look, so a recheck that comes later finds the room already held.
  static async #assertStillAllowed(ws: Bun.ServerWebSocket<unknown>, context: SignalContext, rechecks: number) {
    for (let checked = rechecks; checked !== SignalResolver.#pendingSubscribes.rechecksOf(ws);) {
      checked = SignalResolver.#pendingSubscribes.rechecksOf(ws);
      if (await context.authorize()) continue;
      await SignalResolver.#runLifecycleHandlers(
        [context as SignalContext<WebSocketExecutionContext>],
        ["unsubscribe"],
      );
      throw new Exception.Forbidden(`Access denied: "${context.key}" was withdrawn while it was subscribed to`);
    }
  }

  // Rooms are authorized once at subscribe; without this re-check a signed-out socket would keep its old rooms.
  static async revalidateWsRooms(
    ws: Bun.ServerWebSocket<any>,
    registry: InjectRegistry,
    live?: LiveRegistry,
    option: { failOpen?: boolean } = {},
  ): Promise<string[]> {
    SignalResolver.#pendingSubscribes.recheck(ws);
    const roomCtxMap = SignalResolver.#liveWsPubsubRoomCtx.get(ws);
    if (!roomCtxMap?.size) return [];
    const websocket = websocketOf(registry);
    const revokedRooms: string[] = [];
    for (const [roomId, roomCtx] of [...roomCtxMap]) {
      if (await roomCtx.authorize(option)) continue;
      if (!SignalResolver.#leaveWsRoom(ws, roomId, roomCtx, websocket, live)) continue;
      //? Not acked yet, so the client has no alias for a live room's id and knows the room only by its own label.
      revokedRooms.push(SignalResolver.#unacked.has(roomCtx) ? roomCtx.getRequestRoomId(roomCtx.key) : roomId);
      SignalResolver.logger.verbose(`WebSocket lost access to room ${roomId}; unsubscribed`);
      await SignalResolver.#runLifecycleHandlers([roomCtx], ["unsubscribe"]);
    }
    return revokedRooms;
  }
  //? Only while this subscribe still holds it, and before any await: leaving twice drops a live room others share.
  static #leaveWsRoom(
    ws: Bun.ServerWebSocket<unknown>,
    roomId: string,
    roomCtx: SignalContext<WebSocketExecutionContext>,
    websocket: WebsocketAdaptor,
    live?: LiveRegistry,
  ) {
    const roomCtxMap = SignalResolver.#liveWsPubsubRoomCtx.get(ws);
    if (!roomCtxMap || roomCtxMap.get(roomId) !== roomCtx) return false;
    roomCtxMap.delete(roomId);
    RoomAdmission.release(ws, [roomId]);
    if (roomCtxMap.size === 0) SignalResolver.#liveWsPubsubRoomCtx.delete(ws);
    ws.unsubscribe(roomId);
    SignalResolver.#leaveRoom(roomId, live);
    websocket.leaveRoom(ws, roomId);
    return true;
  }

  static async handleWsOpen(ws: Bun.ServerWebSocket<any>, registry: InjectRegistry) {
    await websocketOf(registry).registerSocket(ws);
  }

  static async handleWsClose(ws: Bun.ServerWebSocket<any>, registry: InjectRegistry, live?: LiveRegistry) {
    SignalResolver.#closedWs.add(ws);
    const roomCtxMap = SignalResolver.#liveWsPubsubRoomCtx.get(ws);
    const rooms = [...(roomCtxMap?.values() ?? [])];
    const kept = SignalResolver.#messageCleanups.get(ws);
    //? Before the cleanup is awaited, so an unsubscribe or an auth recheck still running finds no room left to leave.
    SignalResolver.#liveWsPubsubRoomCtx.delete(ws);
    RoomAdmission.release(ws, roomCtxMap?.keys() ?? []);
    SignalResolver.#messageCleanups.delete(ws);
    await SignalResolver.#runLifecycleHandlers(rooms, ["unsubscribe", "disconnect"], kept);
    // The routing table must hear about a close too: a room nobody is in still costs an evaluation on every write.
    for (const roomId of roomCtxMap?.keys() ?? []) SignalResolver.#leaveRoom(roomId, live);

    await websocketOf(registry).unregisterSocket(ws);
    SignalResolver.logger.verbose(`WebSocket disconnected from all rooms`);
  }
  // A live room nobody here is in is routed no change, so what it numbered no longer vouches for what followed.
  static #leaveRoom(roomId: string, live?: LiveRegistry) {
    const liveRooms = live?.syncHub.roomCount ?? 0;
    live?.syncHub.leave(roomId);
    if ((live?.syncHub.roomCount ?? 0) < liveRooms) SignalResolver.#roomReplay?.forget(roomId);
    else SignalResolver.#roomReplay?.left(roomId);
  }
}
