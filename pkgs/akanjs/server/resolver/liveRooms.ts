import { type BackendEnv, Binary } from "akanjs/base";
import type { InjectRegistry, LiveRegistry, WebsocketAdaptor } from "akanjs/service";
import { websocketRoomContract } from "../../common/websocketContract";
import type { Endpoint } from "../../signal/endpoint";
import type { EndpointInfo } from "../../signal/endpointInfo";
import { Exception } from "../../signal/exception";
import type { MiddlewareCls } from "../../signal/middleware";
import { type RoomLook, SignalContext } from "../../signal/signalContext";
import type { WebsocketSubscribeAck } from "../../signal/types";
import type { WebSocketExecutionContext } from "../../signal/webSocketExecutionContext";
import { type WsCleanup, type WsCleanupEvent, WsCleanups } from "../../signal/wsCleanups";
import type { WebsocketRoute } from "../routeTypes";
import type { RoomReplay } from "../routing/roomReplay";
import { LiveReads } from "./liveReads";
import { PendingSubscribes } from "./PendingSubscribes";
import { RoomAdmission } from "./roomAdmission";
import { RoomLooks } from "./roomLooks";
import { signalResolverLogger as logger } from "./signalResolverLogger";
import { websocketOf } from "./websocketOf";

type Socket = Bun.ServerWebSocket<unknown>;
type RoomContext = SignalContext<WebSocketExecutionContext>;

interface RoomEndpoint {
  key: string;
  endpoint: Endpoint;
  endpointInfo: EndpointInfo;
  registry: InjectRegistry;
  env: BackendEnv;
  live: LiveRegistry;
  middleware: Map<string, MiddlewareCls>;
}

interface RoomCall {
  data: unknown[];
  eventType: NonNullable<Parameters<WebsocketRoute>[2]>;
  request: Parameters<WebsocketRoute>[3];
  arrival: number;
  /** The rechecks of the socket's rooms that had been when the call arrived. */
  rechecks: number;
}

/** Which rooms each socket is in: who joins one, who may stay, and what runs when a socket leaves. */
export class LiveRooms {
  static readonly #lookMs = 10_000;
  static readonly #looksAtOnce = 8;
  static readonly #tokensKept = 8;
  static #replay: RoomReplay | null = null;
  //? A call still running when its socket closes finishes after `close`, which ran every cleanup it knew of.
  static readonly #closed = new WeakSet<Socket>();
  static readonly #pending = new PendingSubscribes();
  //? The last subscribes a held room answered, by the number their client gave them; none from a client before 4.0.1.
  static readonly #tokens = new WeakMap<RoomContext, number[]>();
  /** Rooms still being joined, by the label their client asked with. */
  static readonly #unacked = new WeakMap<RoomContext, string>();
  static readonly #held = new WeakMap<Socket, Map<string, RoomContext>>();
  //? The handlers alone, as the rest of a message's context would wait for the close with them.
  static readonly #messageCleanups = new WeakMap<Socket, WsCleanups>();

  static setReplay(replay: RoomReplay | null) {
    LiveRooms.#replay = replay;
  }

  static routeOf(room: RoomEndpoint) {
    const { key, endpoint, endpointInfo } = room;
    return async (...[ws, data, event, request]: Parameters<WebsocketRoute>) => {
      const subscribe = event === "subscribe";
      const arrival = LiveRooms.#pending.arrive(ws, subscribe);
      const rechecks = LiveRooms.#pending.rechecksOf(ws);
      const call = { data, eventType: event ?? "unsubscribe", request, arrival, rechecks };
      try {
        //? Handed on, not awaited: a turn more before the ack lets what is published meanwhile go out ahead of it.
        return await SignalContext.run(endpoint, endpointInfo, key, "websocket", () =>
          subscribe ? LiveRooms.#subscribe(ws, call, room) : LiveRooms.#unsubscribe(ws, call, room),
        );
      } finally {
        if (subscribe) LiveRooms.#pending.settle(ws);
      }
    };
  }

  static admitsSignIn(ws: Socket) {
    return LiveRooms.#admitsLooks(ws, LiveRooms.#held.get(ws)?.size ?? 0);
  }

  static #admitsLooks(ws: Socket, rooms: number) {
    if (RoomLooks.admit(ws, rooms)) return true;
    LiveRooms.#closed.add(ws);
    ws.close(1013, "too many sign-in frames");
    return false;
  }

  static #contextOf(
    ws: Socket,
    { data, eventType }: RoomCall,
    { key, endpoint, endpointInfo, registry, env, live, middleware }: RoomEndpoint,
  ) {
    return new SignalContext<WebSocketExecutionContext>(
      key,
      //? An argument the endpoint does not declare is read by nothing, and a room keeps its arguments while it is held.
      { ws, data: data.slice(0, endpointInfo.args.length), eventType },
      { endpointInfo, adaptor: endpoint, registry, env, live, middleware },
    ).init();
  }

  static async #subscribe(ws: Socket, call: RoomCall, room: RoomEndpoint): Promise<WebsocketSubscribeAck> {
    const { key, endpointInfo, live } = room;
    const { request, arrival } = call;
    const websocket = websocketOf(room.registry);
    const context = await LiveRooms.#contextOf(ws, call, room);
    const liveOption = endpointInfo.signalOption.live;
    //? Before the room id, which parses the arguments: a subscribe its guards refuse never reaches a parser.
    const query = await context.exec();
    //? The client's own label, which two argument lists can share; rooms and matches use the escaped id.
    const requestRoomId = websocketRoomContract.idOf(key, call.data);
    const baseRoomId = context.getRoomId(key);
    const isMoved = await LiveRooms.#hasMoved(ws, context, call);
    const isClosed = LiveRooms.#closed.has(ws);
    const token = request?.token === undefined ? {} : { token: request.token };
    //? The request id, as no room was joined: a live room's id would drop the alias a resubscribe set.
    const unsubscribed = { type: "sub", roomId: requestRoomId, requestRoomId, subscribe: false, ...token } as const;
    //? The close or the unsubscribe already left what it found, so a room joined now would stay joined.
    if (isMoved || isClosed || LiveRooms.#pending.isLeft(ws, baseRoomId, arrival)) {
      await LiveRooms.#runCleanups([context], isClosed ? ["unsubscribe", "disconnect"] : ["unsubscribe"]);
      return unsubscribed;
    }
    const roomId = liveOption ? context.getLiveRoomId(key, query) : baseRoomId;
    const held = LiveRooms.#held.get(ws) ?? new Map<string, RoomContext>();
    const before = held.get(roomId);
    const { rejoin = false, frameLength = 0 } = request ?? {};
    RoomAdmission.admit(ws, held, roomId, context, { live, query, rejoin, frameLength });
    if (request?.token !== undefined) {
      const answered = [...((before && LiveRooms.#tokens.get(before)) ?? []), request.token];
      LiveRooms.#tokens.set(context, answered.slice(-LiveRooms.#tokensKept));
    }
    LiveRooms.#held.set(ws, held);
    LiveRooms.#limitCleanups(ws, context);
    //? A binary frame goes out unnumbered, so a binary room acks no cursor and its resubscribe resyncs.
    const isBinaryRoom = endpointInfo.returns.returnRef === Binary && !endpointInfo.returns.arrDepth;
    const replay = isBinaryRoom ? null : LiveRooms.#replay;
    LiveRooms.#unacked.set(context, requestRoomId);
    const joined = await LiveRooms.#awaitJoin(ws, roomId, context, websocket, replay, live);
    if (!joined) return unsubscribed;
    ws.subscribe(roomId);
    //? In the same turn as the subscribe: a frame published after it is queued behind these, never ahead.
    const missed = request?.since && replay ? replay.since(roomId, request.since) : null;
    for (const frame of missed ?? []) ws.send(frame);
    logger.verbose(`WebSocket subscribed to room ${roomId}`);
    return {
      type: "sub",
      roomId,
      requestRoomId,
      subscribe: true,
      ...(joined.cursor ? { cursor: joined.cursor } : {}),
      ...(request?.since ? { replayed: !!missed } : {}),
      ...LiveReads.verdict(live, liveOption && { ...liveOption, roomId, query }, request?.reads),
      //? Asked for again by a client that was in the room, and nobody can tell what went out while it was not.
      ...(request?.rejoin && !request.since ? { current: false } : {}),
      ...token,
    };
  }

  static async #unsubscribe(ws: Socket, call: RoomCall, room: RoomEndpoint): Promise<WebsocketSubscribeAck> {
    const { key, endpointInfo, live } = room;
    const websocket = websocketOf(room.registry);
    const context = await LiveRooms.#contextOf(ws, call, room);
    const requestRoomId = websocketRoomContract.idOf(key, call.data);
    const baseRoomId = context.getRoomId(key);
    LiveRooms.#pending.leave(ws, baseRoomId, call.arrival);
    const left = await LiveRooms.#leaveRoomsOf(ws, baseRoomId, websocket, endpointInfo.signalOption.live && live);
    return { type: "sub", roomId: left[0] ?? requestRoomId, requestRoomId, subscribe: false };
  }

  static async #leaveRoomsOf(ws: Socket, baseRoomId: string, websocket: WebsocketAdaptor, live?: LiveRegistry) {
    //? By the id the subscribe was matched with: a live room's id derived again now can differ (`.with(Ws)`).
    const heldRooms = [...(LiveRooms.#held.get(ws) ?? [])].filter(([roomId]) =>
      websocketRoomContract.isOfBase(roomId, baseRoomId),
    );
    for (const [roomId, roomCtx] of heldRooms) {
      LiveRooms.#leave(ws, roomId, roomCtx, websocket, live);
      logger.verbose(`WebSocket unsubscribed from room ${roomId}`);
    }
    await LiveRooms.#runCleanups(
      heldRooms.map(([, roomCtx]) => roomCtx),
      ["unsubscribe"],
    );
    return heldRooms.map(([roomId]) => roomId);
  }

  //? No await after the last look, so a recheck that comes later finds the room already held.
  static async #hasMoved(ws: Socket, context: RoomContext, { rechecks, request }: RoomCall) {
    let isMoved = false;
    for (let checked = rechecks; checked !== LiveRooms.#pending.rechecksOf(ws);) {
      checked = LiveRooms.#pending.rechecksOf(ws);
      if (!LiveRooms.#admitsLooks(ws, 1)) return true;
      const standing = await context.standing({ rebuild: LiveRooms.#pending.isRebuiltAfter(ws, rechecks) });
      isMoved = standing === "moved";
      //? A client before 4.0.1 numbers no subscribe, so it cannot be told to ask again and is refused.
      if (standing === "held" || (isMoved && request?.token !== undefined)) continue;
      await LiveRooms.#runCleanups([context], ["unsubscribe"]);
      throw new Exception.Forbidden(`Access denied: "${context.key}" was withdrawn while it was subscribed to`);
    }
    return isMoved;
  }

  //? The ack vouches for what other servers publish after it, so the socket subscribes after the join: the client keys
  //? a live room's frames by the ack. Numbering starts first, so a frame sent meanwhile leaves a gap that resyncs.
  static async #awaitJoin(
    ws: Socket,
    roomId: string,
    context: RoomContext,
    websocket: WebsocketAdaptor,
    replay: RoomReplay | null,
    live: LiveRegistry,
  ) {
    replay?.watch(roomId);
    const cursor = replay?.cursor(roomId);
    try {
      await websocket.joinRoom(ws, roomId, { live: context.endpointInfo.signalOption.live?.refName });
    } catch (error) {
      if (LiveRooms.#leave(ws, roomId, context, websocket, live))
        await LiveRooms.#runCleanups([context], ["unsubscribe"]);
      throw error;
    } finally {
      LiveRooms.#unacked.delete(context);
    }
    return LiveRooms.#held.get(ws)?.get(roomId) === context ? { cursor } : null;
  }

  // Rooms are authorized once at subscribe; without this re-check a signed-out socket would keep its old rooms.
  static async revalidate(
    ws: Socket,
    registry: InjectRegistry,
    live?: LiveRegistry,
    option: RoomLook = {},
  ): Promise<string[]> {
    LiveRooms.#pending.recheck(ws, option);
    const held = LiveRooms.#held.get(ws);
    if (!held?.size) return [];
    const websocket = websocketOf(registry);
    const revokedRooms: (string | null)[] = [];
    const cleaning: Promise<void>[] = [];
    const rooms = [...held].entries();
    const lookInTurn = async () => {
      for (const [idx, [roomId, roomCtx]] of rooms) {
        const standing = await LiveRooms.#standingInTime(roomCtx, option);
        if (standing === "held") LiveRooms.#limitCleanups(ws, roomCtx);
        if (standing === "held" || !LiveRooms.#leave(ws, roomId, roomCtx, websocket, live)) continue;
        revokedRooms[idx] = LiveRooms.#takeBack(ws, roomId, roomCtx, standing === "moved");
        cleaning.push(LiveRooms.#runCleanups([roomCtx], ["unsubscribe"]));
      }
    };
    await Promise.all(Array.from({ length: LiveRooms.#looksAtOnce }, lookInTurn));
    await Promise.all(cleaning);
    return revokedRooms.filter((roomId) => roomId !== null);
  }

  //? One that never answers would hold the rooms after it, and the answer to a new token.
  static async #standingInTime(context: RoomContext, option: RoomLook) {
    const late = Promise.withResolvers<"held" | "moved">();
    const timer = setTimeout(() => late.resolve(option.failOpen ? "held" : "moved"), LiveRooms.#lookMs);
    return await Promise.race([context.standing(option), late.promise]).finally(() => clearTimeout(timer));
  }

  static #takeBack(ws: Socket, roomId: string, context: RoomContext, isMoved: boolean) {
    const requestRoomId = context.getRequestRoomId(context.key);
    logger.verbose(`WebSocket ${isMoved ? "left" : "lost access to"} room ${roomId}; unsubscribed`);
    const tokens = (isMoved && LiveRooms.#tokens.get(context)) || [];
    //? A subscribe answered with `subscribe: false` is sent again by its client, now with a query of its own caller.
    for (const token of tokens)
      ws.send(JSON.stringify({ type: "sub", roomId: requestRoomId, requestRoomId, subscribe: false, token }));
    if (tokens.length) return null;
    //? Not acked yet, so the client has no alias for a live room's id and knows the room only by its own label.
    return LiveRooms.#unacked.get(context) ?? roomId;
  }

  static async close(ws: Socket, registry: InjectRegistry, live?: LiveRegistry) {
    LiveRooms.#closed.add(ws);
    const held = LiveRooms.#held.get(ws);
    const rooms = [...(held?.values() ?? [])];
    const kept = LiveRooms.#messageCleanups.get(ws);
    //? Before the cleanup is awaited, so an unsubscribe or an auth recheck still running finds no room left to leave.
    LiveRooms.#held.delete(ws);
    RoomAdmission.release(ws, held?.keys() ?? []);
    LiveRooms.#messageCleanups.delete(ws);
    await LiveRooms.#runCleanups(rooms, ["unsubscribe", "disconnect"], kept);
    // The routing table must hear about a close too: a room nobody is in still costs an evaluation on every write.
    for (const roomId of held?.keys() ?? []) LiveRooms.#forget(roomId, live);

    await websocketOf(registry).unregisterSocket(ws);
    logger.verbose(`WebSocket disconnected from all rooms`);
  }

  //? Only while this subscribe still holds it, and before any await: leaving twice drops a live room others share.
  static #leave(ws: Socket, roomId: string, roomCtx: RoomContext, websocket: WebsocketAdaptor, live?: LiveRegistry) {
    const held = LiveRooms.#held.get(ws);
    if (!held || held.get(roomId) !== roomCtx) return false;
    held.delete(roomId);
    RoomAdmission.release(ws, [roomId]);
    if (held.size === 0) LiveRooms.#held.delete(ws);
    ws.unsubscribe(roomId);
    LiveRooms.#forget(roomId, live);
    websocket.leaveRoom(ws, roomId);
    return true;
  }

  // A live room nobody here is in is routed no change, so what it numbered no longer vouches for what followed.
  static #forget(roomId: string, live?: LiveRegistry) {
    const liveRooms = live?.syncHub.roomCount ?? 0;
    live?.syncHub.leave(roomId);
    if ((live?.syncHub.roomCount ?? 0) < liveRooms) LiveRooms.#replay?.forget(roomId);
    else LiveRooms.#replay?.left(roomId);
  }

  static async keepCleanups(ws: Socket, context: RoomContext) {
    const wsCtx = context.getWebSocketContext();
    if (!wsCtx.cleanups.size) return;
    if (LiveRooms.#closed.has(ws)) return await LiveRooms.#runCleanups([context], ["unsubscribe", "disconnect"]);
    const kept = LiveRooms.#messageCleanups.get(ws) ?? new WsCleanups();
    wsCtx.cleanups = kept.adopt(wsCtx.cleanups);
    LiveRooms.#messageCleanups.set(ws, kept);
    LiveRooms.#limitCleanups(ws, context);
  }

  //? Closed rather than refused: every cleanup held runs, and the client comes back on a socket that holds none.
  static #limitCleanups(ws: Socket, context: RoomContext) {
    if (context.getWebSocketContext().cleanups.size <= WsCleanups.max) return;
    logger.warn(
      `"${context.key}" left more than ${WsCleanups.max} cleanups on one socket, so it was closed and they run now. Name a key, ws.on(event, handler, key), for one that replaces the one before it.`,
    );
    ws.close(1013, "too many cleanups");
  }

  // allSettled: a throwing app handler must not skip `unregisterSocket`, which would leak Redis room membership.
  // A Set, so a handler registered for both unsubscribe and disconnect runs once on close.
  static async #runCleanups(contexts: RoomContext[], events: WsCleanupEvent[], kept?: WsCleanups) {
    const handlers = new Set<WsCleanup>();
    for (const event of events) {
      for (const context of contexts)
        for (const handler of context.getWebSocketContext().cleanups[event]) handlers.add(handler);
      for (const handler of kept?.[event] ?? []) handlers.add(handler);
    }
    if (!handlers.size) return;
    const results = await Promise.allSettled([...handlers].map(async (handler) => await handler()));
    for (const result of results)
      if (result.status === "rejected") logger.error(`WebSocket cleanup handler failed: ${result.reason}`);
  }
}
