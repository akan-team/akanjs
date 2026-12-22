import { DocumentQueryEvaluator } from "akanjs/document";
import type { DocumentStore, LiveRegistry } from "akanjs/service";
import { LiveReadCursor } from "../../signal/liveReadCursor";
import type { SliceInfo } from "../../signal/sliceInfo";
import { LiveChangeLog } from "../routing/liveChangeLog";

interface ReadRoom {
  refName: string;
  roomId: string;
  query: unknown;
}

const maxCursors = 4;
const maxCursorLength = 128;

export class LiveReads {
  static readonly #logs = new WeakMap<LiveRegistry, LiveChangeLog>();
  static readonly #tracked = new WeakMap<object, { refName: string; log: LiveChangeLog }>();

  static logOf(live: LiveRegistry): LiveChangeLog {
    const log = LiveReads.#logs.get(live) ?? new LiveChangeLog();
    LiveReads.#logs.set(live, log);
    return log;
  }

  static track(live: LiveRegistry, refName: string, service: object, store: DocumentStore) {
    const log = LiveReads.logOf(live);
    log.track(refName, (text) => DocumentQueryEvaluator.rowViewOf(store.deserialize(text) as Record<string, unknown>));
    LiveReads.#tracked.set(service, { refName, log });
  }

  //? The cursor before the query runs: a write the rows miss then always stands after it, and one they hold at worst
  //? costs a refetch. An endpoint with a `cache` gets none, as a refetch would be answered with the cached rows.
  static async read<T>(
    service: object,
    { liveOption, signalOption }: SliceInfo,
    query: unknown,
    run: () => Promise<T>,
  ) {
    const tracked = liveOption && !signalOption.cache ? LiveReads.#tracked.get(service) : undefined;
    const cursor = tracked?.log.cursor(tracked.refName, query);
    const result = await run();
    if (cursor && result && typeof result === "object") LiveReadCursor.put(result, cursor);
    return result;
  }

  static verdict(live: LiveRegistry, room: ReadRoom | undefined, reads: unknown): { current?: boolean } {
    return room && reads ? { current: LiveReads.areCurrent(live, room, reads) } : {};
  }

  /** `false` too when it cannot be told. */
  static areCurrent(live: LiveRegistry, room: ReadRoom, cursors: unknown) {
    if (!Array.isArray(cursors) || cursors.length > maxCursors) return false;
    if (!cursors.every((cursor) => typeof cursor === "string" && cursor.length <= maxCursorLength)) return false;
    return LiveReads.logOf(live).vouches(room.refName, room.query, cursors as string[], ({ next, previous }) =>
      live.syncHub.touches(room.roomId, next, previous),
    );
  }
}
