import { AkanError } from "akanjs/base";
import { Logger } from "akanjs/common";
import type { FieldObject } from "akanjs/constant";
import {
  type DocumentQuery,
  DocumentQueryEvaluator,
  documentQueryHelper,
  type DocumentRowView,
  type EqualityConjunct,
} from "akanjs/document";
import { canonicalJson } from "../common/websocketContract";
import { ModelPath, type ModelPathRef } from "../document/modelPath";
import { LiveRoomLimit } from "./liveRoomLimit";
import { LiveRoomLimitError } from "./liveRoomLimitError";

/** What happened to one document from one room's point of view — never the CRUD verb that caused it. */
export type LiveOp = "enter" | "update" | "leave";

/** @internal */
export interface LiveEvent {
  op: LiveOp;
  id: string;
}

export interface LiveRoomTarget {
  roomId: string;
  op: LiveOp;
  /** An invalidation-only room says nothing about which document moved, so its subscribers refetch. */
  invalidate: boolean;
  payload: "light" | "id";
}

export interface LiveRoomRegistration {
  refName: string;
  roomId: string;
  query: DocumentQuery | undefined;
  fallback: "invalidate" | null;
  payload?: "light" | "id";
  fields?: FieldObject;
}

interface LiveRoom {
  refName: string;
  roomId: string;
  queryKey: string;
  routed: DocumentQuery;
  invalidate: boolean;
  evaluator: DocumentQueryEvaluator;
  payload: "light" | "id";
  subscribers: number;
  joinedAt: number;
  /** Its condition in the model's index; an evaluated room without one is scanned on every write. */
  filed: FiledCondition | null;
}

interface FiledCondition extends EqualityConjunct {
  at: ModelPathRef;
}

interface ModelRooms {
  rooms: Set<LiveRoom>;
  invalidating: Set<LiveRoom>;
  scanned: Set<LiveRoom>;
  /** path → `keyAt` key → the rooms a document holding that key there may belong to. */
  index: Map<string, FiledRooms>;
}

interface FiledRooms {
  at: ModelPathRef;
  byKey: Map<string, Set<LiveRoom>>;
}

/**
 * Evaluates each room's query before and after a write: appearing is `enter`, disappearing `leave`, staying `update`.
 * `removedAt` is wrapped in here as the store does on every read, or a soft delete would route as an update.
 */
export class LiveSyncHub {
  static readonly #logger = new Logger("LiveSyncHub");
  static readonly #ceilingWarnEveryMs = 60_000;
  readonly #rooms = new Map<string, LiveRoom>();
  readonly #models = new Map<string, ModelRooms>();
  readonly #ceilingWarnedAt = new Map<string, number>();
  #joins = 0;
  #onModels: ((models: string[]) => void) | null = null;

  get roomCount() {
    return this.#rooms.size;
  }

  roomCountOf(refName: string) {
    return this.#models.get(refName)?.rooms.size ?? 0;
  }

  /** How many rooms were opened so far. */
  get openings() {
    return this.#joins;
  }

  /** Tells a room that was closed and opened again from the one it was. */
  openingOf(roomId: string) {
    return this.#rooms.get(roomId)?.joinedAt;
  }

  /** How many subscriptions the rooms hold on this server; a socket in two of them counts twice. */
  viewersIn(roomIds: Iterable<string>) {
    let viewers = 0;
    for (const roomId of roomIds) viewers += this.#rooms.get(roomId)?.subscribers ?? 0;
    return viewers;
  }

  models(): string[] {
    return [...this.#models.keys()];
  }

  onModelsChange(listener: (models: string[]) => void) {
    this.#onModels = listener;
  }

  /** Idempotent: a second socket subscribing to the same room shares the one evaluation. */
  join({ refName, roomId, query, fallback, payload = "light", fields }: LiveRoomRegistration): LiveRoom {
    const queryKey = canonicalJson(query ?? null);
    const existing = this.#rooms.get(roomId);
    if (existing) {
      //? A room is routed by the query it was created with, so a subscriber holding another one would read its matches.
      if (existing.queryKey !== queryKey)
        throw new AkanError("liveRoomTaken", `Live room "${roomId}" is already held for another query`);
      existing.subscribers += 1;
      return existing;
    }
    const invalidate = fallback === "invalidate";
    if (!invalidate) {
      const reason = DocumentQueryEvaluator.unevaluableReason(query);
      if (reason)
        throw new AkanError(
          "unroutableLiveQuery",
          `Live slice "${roomId}" resolved to a query that cannot be routed in memory (${reason}). ` +
            `Declare .live({ fallback: "invalidate" }) on the slice to fall back to refetching.`,
        );
    }
    const known = this.#models.get(refName);
    const model = known ?? {
      rooms: new Set<LiveRoom>(),
      invalidating: new Set<LiveRoom>(),
      scanned: new Set<LiveRoom>(),
      index: new Map<string, FiledRooms>(),
    };
    const evaluator = new DocumentQueryEvaluator(fields ?? {});
    const least = invalidate ? null : LiveSyncHub.#leastCrowded(model, evaluator.equalityConjuncts(query));
    const filed = least && { ...least, at: ModelPath.read(fields ?? {}, least.path).at };
    const ceiling = LiveRoomLimit.roomsPerModel;
    if (!filed && ceiling !== null && model.scanned.size + model.invalidating.size >= ceiling)
      this.#refuseOverCeiling(refName, ceiling);
    this.#models.set(refName, model);
    const room: LiveRoom = {
      refName,
      roomId,
      queryKey,
      routed: documentQueryHelper.all(documentQueryHelper.empty("removedAt"), query ?? {}),
      invalidate,
      evaluator,
      payload,
      subscribers: 1,
      joinedAt: this.#joins++,
      filed,
    };
    this.#rooms.set(roomId, room);
    model.rooms.add(room);
    if (invalidate) model.invalidating.add(room);
    else if (!room.filed) model.scanned.add(room);
    else {
      const { path, at, keys } = room.filed;
      const { byKey } = model.index.get(path) ?? { byKey: new Map<string, Set<LiveRoom>>() };
      model.index.set(path, { at, byKey });
      for (const key of keys) byKey.set(key, (byKey.get(key) ?? new Set<LiveRoom>()).add(room));
    }
    if (!known) this.#onModels?.(this.models());
    return room;
  }

  #refuseOverCeiling(refName: string, ceiling: number): never {
    const now = performance.now();
    const warnedAt = this.#ceilingWarnedAt.get(refName);
    if (warnedAt === undefined || now - warnedAt >= LiveSyncHub.#ceilingWarnEveryMs) {
      this.#ceilingWarnedAt.set(refName, now);
      LiveSyncHub.#logger.warn(
        `"${refName}" holds ${ceiling} live rooms on this server that every write evaluates, its ceiling, so new ones are refused (logged once a minute). Raise it with option.setLiveRoomLimit({ roomsPerModel }) or AKAN_LIVE_ROOMS_PER_MODEL.`,
      );
    }
    throw new LiveRoomLimitError("model", ceiling);
  }

  roomIds(): string[] {
    return [...this.#rooms.keys()];
  }

  leave(roomId: string) {
    const room = this.#rooms.get(roomId);
    if (!room) return;
    room.subscribers -= 1;
    if (room.subscribers > 0) return;
    this.#rooms.delete(roomId);
    const model = this.#models.get(room.refName);
    if (!model) return;
    model.rooms.delete(room);
    model.invalidating.delete(room);
    model.scanned.delete(room);
    const byKey = room.filed ? model.index.get(room.filed.path)?.byKey : undefined;
    for (const key of byKey ? (room.filed?.keys ?? []) : []) {
      const filed = byKey?.get(key);
      filed?.delete(room);
      if (!filed?.size) byKey?.delete(key);
    }
    if (room.filed && !byKey?.size) model.index.delete(room.filed.path);
    if (model.rooms.size) return;
    this.#models.delete(room.refName);
    this.#onModels?.(this.models());
  }

  /** `previous` is absent on a create — no room held the document before. */
  route(refName: string, next: Record<string, unknown>, previous?: Record<string, unknown>): LiveRoomTarget[] {
    if (!this.#models.has(refName)) return [];
    const previousRow = previous ? DocumentQueryEvaluator.rowViewOf(previous) : null;
    return this.#route(refName, DocumentQueryEvaluator.rowViewOf(next), previousRow);
  }

  /** The rooms a document is in by a row it had; one that only invalidates is in none. */
  roomsWith(refName: string, row: DocumentRowView): LiveRoomTarget[] {
    return this.#route(refName, row, null).filter(({ invalidate }) => !invalidate);
  }

  #route(refName: string, nextRow: DocumentRowView, previousRow: DocumentRowView | null): LiveRoomTarget[] {
    const model = this.#models.get(refName);
    if (!model) return [];
    const matched: { room: LiveRoom; op: LiveOp }[] = [];
    const visit = (room: LiveRoom) => {
      const inNext = room.evaluator.evaluate(room.routed, nextRow);
      const inPrevious = previousRow ? room.evaluator.evaluate(room.routed, previousRow) : false;
      if (inNext || inPrevious) matched.push({ room, op: inNext ? (inPrevious ? "update" : "enter") : "leave" });
    };
    for (const room of model.invalidating) matched.push({ room, op: "update" });
    for (const room of model.scanned) visit(room);
    for (const { at, byKey } of model.index.values()) {
      const nextKey = DocumentQueryEvaluator.keyAt(at, nextRow);
      const previousKey = previousRow ? DocumentQueryEvaluator.keyAt(at, previousRow) : null;
      const nextRooms = nextKey === null ? undefined : byKey.get(nextKey);
      for (const room of nextRooms ?? []) visit(room);
      if (previousKey === null || previousKey === nextKey) continue;
      for (const room of byKey.get(previousKey) ?? []) if (!nextRooms?.has(room)) visit(room);
    }
    return matched
      .sort((a, b) => a.room.joinedAt - b.room.joinedAt)
      .map(({ room, op }) => ({ roomId: room.roomId, op, invalidate: room.invalidate, payload: room.payload }));
  }

  /** Whether a write moved a document into, out of or within the room; any write did, for one that only invalidates. */
  touches(roomId: string, next: DocumentRowView, previous: DocumentRowView | null): boolean {
    const room = this.#rooms.get(roomId);
    if (!room || room.invalidate) return true;
    const isIn = (row: DocumentRowView) => {
      const key = room.filed && DocumentQueryEvaluator.keyAt(room.filed.at, row);
      return (!room.filed || room.filed.keys.some((held) => held === key)) && room.evaluator.evaluate(room.routed, row);
    };
    return isIn(next) || (!!previous && isIn(previous));
  }

  //? Greedy: the condition whose buckets hold the fewest rooms now, so one unselective path does not collect them all.
  static #leastCrowded(model: ModelRooms, conjuncts: EqualityConjunct[]): EqualityConjunct | null {
    let best: { conjunct: EqualityConjunct; crowd: number } | null = null;
    for (const conjunct of conjuncts) {
      const byKey = model.index.get(conjunct.path)?.byKey;
      const crowd = conjunct.keys.reduce((sum, key) => sum + (byKey?.get(key)?.size ?? 0) + 1, byKey ? 0 : 1);
      if (!best || crowd < best.crowd) best = { conjunct, crowd };
    }
    return best?.conjunct ?? null;
  }
}
