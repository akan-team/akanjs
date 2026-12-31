type Socket = Bun.ServerWebSocket<unknown>;

/** Counts the rooms a socket has looked at again for its new sign-ins, each with its guards and its query. */
export class RoomLooks {
  /** 60 sign-ins of a socket in as many rooms as one may hold. */
  static perMinute = 15_360;
  static readonly #bySocket = new WeakMap<Socket, { since: number; count: number }>();

  static admit(ws: Socket, rooms: number, now = performance.now()): boolean {
    const last = RoomLooks.#bySocket.get(ws);
    const { since, count } = last && now - last.since < 60_000 ? last : { since: now, count: 0 };
    RoomLooks.#bySocket.set(ws, { since, count: count + rooms });
    return count < RoomLooks.perMinute;
  }
}
