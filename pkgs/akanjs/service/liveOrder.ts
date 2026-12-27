import type { LiveRoomTarget, LiveSyncHub } from "./liveSyncHub";

type Row = Record<string, unknown>;
type Send = (row: Row, targets: LiveRoomTarget[]) => Promise<void>;

export interface LiveOrderOptions {
  hub: LiveSyncHub;
  refName: string;
  /** The document as it is stored now, a removed one too. */
  read: (id: string) => Promise<Row | null>;
}

interface ToldRoom {
  target: LiveRoomTarget;
  /** By its last `enter` or `leave`; `null` after an `update` alone, which a list without the row ignores. */
  isHolding: boolean | null;
  /** The row of its last `update`; `null` after an `enter`, which a list opened meanwhile ignores. */
  text: string | null;
}

interface HeardDocument {
  since: number;
  /** The row as the write heard last left it, where the next one began; as text, as a document may change. */
  last: { text: string; at: number } | null;
  latest: number;
  /** From the end of a write to that of a later one heard before it: more than one row may have a time in between. */
  blurred: { from: number; until: number } | null;
  /** The row the first write heard of began from: what a list held that was told nothing yet. */
  base: Row | undefined;
  told: Map<string, ToldRoom>;
  settling: Promise<void> | null;
  isOwed: boolean;
}

/**
 * Tells the rooms of a model what is written. Two writes of one document that overlap are heard in either order, each
 * with the row it began from, so where a write does not go on from the one heard before it, the document is read again
 * and its rooms are told what is stored.
 */
export class LiveOrder {
  static readonly #keepMs = 30_000;
  static readonly #maxDocuments = 2_000;
  readonly #hub: LiveSyncHub;
  readonly #refName: string;
  readonly #read: LiveOrderOptions["read"];
  readonly #heard = new Map<string, HeardDocument>();

  constructor({ hub, refName, read }: LiveOrderOptions) {
    this.#hub = hub;
    this.#refName = refName;
    this.#read = read;
  }

  async hear(next: Row, previous: Row | undefined, send: Send): Promise<void> {
    if (!this.#hub.roomCountOf(this.#refName)) return;
    const id = String(next.id);
    const heard = this.#heardOf(id, previous);
    const goesOn = LiveOrder.#goesOn(heard, next, previous);
    const telling = this.#tell(heard, next, this.#hub.route(this.#refName, next, previous), send);
    //? One heard while the document is read may be newer than what that read brings.
    if (goesOn && !heard.settling) return await telling;
    heard.isOwed = true;
    heard.settling ??= this.#settle(id, heard, next, send);
    await Promise.all([telling, heard.settling]);
  }

  async #settle(id: string, heard: HeardDocument, last: Row, send: Send) {
    try {
      while (heard.isOwed) {
        heard.isOwed = false;
        const row = (await this.#read(id)) ?? { ...last, removedAt: new Date() };
        if (heard.isOwed) continue;
        await this.#tell(heard, row, this.#settledTargets(heard, row), send);
      }
    } catch (error) {
      const touched = this.#touchedBy(heard, this.#hub.route(this.#refName, last, heard.base));
      if (touched.length)
        await send(
          last,
          touched.map((target) => ({ ...target, invalidate: true })),
        );
      throw error;
    } finally {
      heard.settling = null;
    }
  }

  async #tell(heard: HeardDocument, row: Row, targets: LiveRoomTarget[], send: Send) {
    const { text } = (heard.last = LiveOrder.#lastOf(row));
    const saying = targets.map((target): LiveRoomTarget => {
      if (target.invalidate) return target;
      const isHolding = heard.told.get(target.roomId)?.isHolding ?? null;
      const op = target.op === "leave" || isHolding === null ? target.op : isHolding ? "update" : "enter";
      heard.told.set(target.roomId, {
        target,
        isHolding: op === "update" ? isHolding : op === "enter",
        text: op === "update" ? text : null,
      });
      return { ...target, op };
    });
    if (saying.length) await send(row, saying);
  }

  #settledTargets(heard: HeardDocument, row: Row): LiveRoomTarget[] {
    const { base, told, last } = heard;
    const isSaid = !!last && LiveOrder.#isSame(last.text, row);
    return this.#touchedBy(heard, this.#hub.route(this.#refName, row, base)).flatMap((target): LiveRoomTarget[] => {
      if (target.op === "leave") return [{ ...target, payload: "id" }];
      const before = told.get(target.roomId);
      const isShown = isSaid && before?.text === last.text && (before.isHolding ?? target.op === "update");
      return isShown ? [] : [target];
    });
  }

  /** Those with the row by `routed`, and `leave` for every other that may hold it. */
  #touchedBy({ told }: HeardDocument, routed: LiveRoomTarget[]): LiveRoomTarget[] {
    const known = new Set(routed.map(({ roomId }) => roomId));
    const others = [...told.values()].filter(
      ({ target, isHolding }) => isHolding !== false && !known.has(target.roomId),
    );
    return [
      ...routed.filter(({ invalidate }) => !invalidate),
      ...others.map(({ target }) => ({ ...target, op: "leave" as const })),
    ];
  }

  //? Begun anew after a while: a row that is written all day would collect every room that ever held it.
  #heardOf(id: string, previous: Row | undefined): HeardDocument {
    const now = performance.now();
    const known = this.#heard.get(id);
    if (known && (known.settling || now - known.since < LiveOrder.#keepMs)) return known;
    const heard: HeardDocument = {
      since: now,
      last: known?.last ?? null,
      latest: Number.NEGATIVE_INFINITY,
      blurred: null,
      base: previous,
      told: new Map(),
      settling: null,
      isOwed: false,
    };
    this.#heard.delete(id);
    this.#heard.set(id, heard);
    for (const [oldest, { since }] of this.#heard) {
      if (this.#heard.size <= LiveOrder.#maxDocuments && now - since < 2 * LiveOrder.#keepMs) break;
      this.#heard.delete(oldest);
    }
    return heard;
  }

  static #goesOn(heard: HeardDocument, next: Row, previous: Row | undefined) {
    const [beganAt, endedAt] = [LiveOrder.#writtenAt(previous), LiveOrder.#writtenAt(next)];
    const latest = Math.max(beganAt, heard.latest);
    if (endedAt <= latest) heard.blurred = { from: Math.min(endedAt, heard.blurred?.from ?? endedAt), until: latest };
    heard.latest = Math.max(endedAt, latest);
    if (!heard.last) return true;
    if (heard.last.at !== beganAt) return false;
    return !LiveOrder.#isBlurred(heard, previous) || LiveOrder.#isSame(heard.last.text, previous);
  }

  static #lastOf(row: Row) {
    return { text: LiveOrder.#textOf(row), at: LiveOrder.#writtenAt(row) };
  }

  static #isSame(text: string, row: Row | undefined) {
    return Bun.deepEquals(JSON.parse(text), JSON.parse(LiveOrder.#textOf(row)));
  }

  //? A field without a value is `null` in one document and missing in another of the same row.
  static #textOf(row: Row | undefined) {
    return JSON.stringify(row ?? null, (_, value) => value ?? undefined) ?? "null";
  }

  static #isBlurred({ blurred }: HeardDocument, row: Row | undefined) {
    const at = LiveOrder.#writtenAt(row);
    return !!blurred && at >= blurred.from && at <= blurred.until;
  }

  static #writtenAt(row: Row | undefined): number {
    const at = Number(row?.updatedAt ?? Number.NaN);
    return Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at;
  }
}
