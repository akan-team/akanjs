import { FIELD_META } from "akanjs/base";
import type { FieldObject } from "akanjs/constant";
import { type LiveRegistry, LiveRoomLimit, LiveRoomLimitError } from "akanjs/service";
import { EndpointRateLimit } from "../../signal/endpointRateLimit";
import type { SignalContext } from "../../signal/signalContext";

export class RoomAdmission {
  static readonly #roomsOfCaller = new Map<string, number>();
  //? The caller each room was counted for, so a socket whose account changed later still releases the right count.
  static readonly #callerOfRoom = new WeakMap<object, Map<string, string>>();

  //? One server of n that ends leaves the others at most n/(n-1) of what they had, so twice covers any number of them.
  static readonly #rejoinRoom = 2;

  static admit(
    ws: object,
    held: Map<string, SignalContext>,
    roomId: string,
    context: SignalContext,
    { live, query, rejoin }: { live: LiveRegistry; query: unknown; rejoin: boolean },
  ) {
    if (!held.has(roomId)) {
      const perSocket = LiveRoomLimit.roomsPerSocket;
      if (perSocket !== null && held.size >= perSocket) throw new LiveRoomLimitError("socket", perSocket);
      const caller = EndpointRateLimit.callerOf(context);
      const perCaller = LiveRoomLimit.roomsPerCaller;
      const allowed = (perCaller ?? Number.POSITIVE_INFINITY) * (rejoin ? RoomAdmission.#rejoinRoom : 1);
      if (caller && perCaller !== null && (RoomAdmission.#roomsOfCaller.get(caller) ?? 0) >= allowed)
        throw new LiveRoomLimitError("caller", perCaller);
      const liveOption = context.endpointInfo.signalOption.live;
      if (liveOption)
        live.syncHub.join({
          refName: liveOption.refName,
          roomId,
          query: query as never,
          fallback: liveOption.fallback ?? null,
          payload: liveOption.payload,
          fields: RoomAdmission.#queryFieldsOf(live, liveOption.refName),
        });
      if (caller) RoomAdmission.#count(ws, roomId, caller);
    }
    //? Not run now: a handler that lets go by the socket's id would undo what this subscribe has just taken.
    const before = held.get(roomId);
    if (before && before !== context) context.getWebSocketContext().succeed(before.getWebSocketContext());
    held.set(roomId, context);
  }

  static release(ws: object, roomIds: Iterable<string>) {
    const callers = RoomAdmission.#callerOfRoom.get(ws);
    if (!callers) return;
    for (const roomId of roomIds) {
      const caller = callers.get(roomId);
      if (caller === undefined) continue;
      callers.delete(roomId);
      const left = (RoomAdmission.#roomsOfCaller.get(caller) ?? 1) - 1;
      if (left > 0) RoomAdmission.#roomsOfCaller.set(caller, left);
      else RoomAdmission.#roomsOfCaller.delete(caller);
    }
    if (!callers.size) RoomAdmission.#callerOfRoom.delete(ws);
  }

  static #count(ws: object, roomId: string, caller: string) {
    const callers = RoomAdmission.#callerOfRoom.get(ws) ?? new Map<string, string>();
    callers.set(roomId, caller);
    RoomAdmission.#callerOfRoom.set(ws, callers);
    RoomAdmission.#roomsOfCaller.set(caller, (RoomAdmission.#roomsOfCaller.get(caller) ?? 0) + 1);
  }

  // Routing reads it only for array paths: a bare value on an array field means membership, not equality.
  static #queryFieldsOf(live: LiveRegistry, refName: string): FieldObject {
    const sliceCls = live.sliceCls.get(refName);
    const doc = sliceCls?.srv.db?.doc as { [FIELD_META]?: FieldObject } | undefined;
    return doc?.[FIELD_META] ?? {};
  }
}
