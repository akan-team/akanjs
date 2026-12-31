import { FIELD_META } from "akanjs/base";
import type { FieldObject } from "akanjs/constant";
import { type LiveRegistry, LiveRoomLimit, LiveRoomLimitError } from "akanjs/service";
import { EndpointRateLimit } from "../../signal/endpointRateLimit";
import type { SignalContext } from "../../signal/signalContext";

interface CountedRoom {
  //? The caller it was counted for, so a socket whose account changed later still releases the right count.
  caller: string | null;
  places: number;
}

export class RoomAdmission {
  static readonly #placesOfCaller = new Map<string, number>();
  static readonly #roomsOf = new WeakMap<object, Map<string, CountedRoom>>();

  //? One server of n that ends leaves the others at most n/(n-1) of what they had, so twice covers any number of them.
  static readonly #rejoinRoom = 2;
  //? A room keeps the arguments it was asked with: a list of 2,000 ids still counts as one room, and no page is near it.
  static readonly #lengthOfPlace = 65_536;

  static admit(
    ws: object,
    held: Map<string, SignalContext>,
    roomId: string,
    context: SignalContext,
    { live, query, rejoin, frameLength }: { live: LiveRegistry; query: unknown; rejoin: boolean; frameLength: number },
  ) {
    const places = Math.max(1, Math.ceil(frameLength / RoomAdmission.#lengthOfPlace));
    const counted = RoomAdmission.#roomsOf.get(ws)?.get(roomId);
    if (!counted || places > counted.places) {
      const caller = EndpointRateLimit.callerOf(context);
      RoomAdmission.#assertRoom(ws, caller, counted, rejoin);
      if (!held.has(roomId)) RoomAdmission.#join(roomId, context, live, query);
      RoomAdmission.release(ws, [roomId]);
      RoomAdmission.#count(ws, roomId, { caller, places });
    }
    //? Not run now: a handler that lets go by the socket's id would undo what this subscribe has just taken.
    const before = held.get(roomId);
    if (before && before !== context) context.getWebSocketContext().succeed(before.getWebSocketContext());
    held.set(roomId, context);
  }

  static release(ws: object, roomIds: Iterable<string>) {
    const rooms = RoomAdmission.#roomsOf.get(ws);
    if (!rooms) return;
    for (const roomId of roomIds) {
      const room = rooms.get(roomId);
      if (!room) continue;
      rooms.delete(roomId);
      if (room.caller === null) continue;
      const left = (RoomAdmission.#placesOfCaller.get(room.caller) ?? room.places) - room.places;
      if (left > 0) RoomAdmission.#placesOfCaller.set(room.caller, left);
      else RoomAdmission.#placesOfCaller.delete(room.caller);
    }
    if (!rooms.size) RoomAdmission.#roomsOf.delete(ws);
  }

  static #assertRoom(ws: object, caller: string | null, counted: CountedRoom | undefined, rejoin: boolean) {
    const perSocket = LiveRoomLimit.roomsPerSocket;
    if (perSocket !== null) {
      let taken = -(counted?.places ?? 0);
      for (const room of RoomAdmission.#roomsOf.get(ws)?.values() ?? []) taken += room.places;
      if (taken >= perSocket) throw new LiveRoomLimitError("socket", perSocket);
    }
    const perCaller = LiveRoomLimit.roomsPerCaller;
    if (!caller || perCaller === null) return;
    const allowed = perCaller * (rejoin ? RoomAdmission.#rejoinRoom : 1);
    const own = counted?.caller === caller ? counted.places : 0;
    if ((RoomAdmission.#placesOfCaller.get(caller) ?? 0) - own >= allowed)
      throw new LiveRoomLimitError("caller", perCaller);
  }

  static #join(roomId: string, context: SignalContext, live: LiveRegistry, query: unknown) {
    const liveOption = context.endpointInfo.signalOption.live;
    if (!liveOption) return;
    live.syncHub.join({
      refName: liveOption.refName,
      roomId,
      query: query as never,
      fallback: liveOption.fallback ?? null,
      payload: liveOption.payload,
      fields: RoomAdmission.#queryFieldsOf(live, liveOption.refName),
    });
  }

  static #count(ws: object, roomId: string, room: CountedRoom) {
    const rooms = RoomAdmission.#roomsOf.get(ws) ?? new Map<string, CountedRoom>();
    rooms.set(roomId, room);
    RoomAdmission.#roomsOf.set(ws, rooms);
    if (room.caller !== null)
      RoomAdmission.#placesOfCaller.set(
        room.caller,
        (RoomAdmission.#placesOfCaller.get(room.caller) ?? 0) + room.places,
      );
  }

  // Routing reads it only for array paths: a bare value on an array field means membership, not equality.
  static #queryFieldsOf(live: LiveRegistry, refName: string): FieldObject {
    const sliceCls = live.sliceCls.get(refName);
    const doc = sliceCls?.srv.db?.doc as { [FIELD_META]?: FieldObject } | undefined;
    return doc?.[FIELD_META] ?? {};
  }
}
