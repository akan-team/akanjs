import { DocumentQueryEvaluator, type DocumentRowView } from "akanjs/document";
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
  /** The opening of the room that was told; its next one shows the row as it is read then. */
  opening: number | undefined;
  /** By its last `enter` or `leave`; `null` after an `update` alone, which a list without the row ignores. */
  isHolding: boolean | null;
  /** The row of its last `update`; `null` after an `enter`, which a list opened meanwhile ignores. */
  text: string | null;
}

interface HeardRow {
  /** The row as it is stored, as text, as a document may change. */
  text: string;
  at: number;
}

interface HeardDocument {
  since: number;
  /** The row every list went on from, and those heard since that did not: a list opened meanwhile may show any. */
  rows: HeardRow[];
  /** How many rooms were opened by then; one opened since shows the last of `rows`, whatever the next began from. */
  openings: number;
  latest: number;
  /** From the end of a write to that of a later one heard before it: more than one row may have a time in between. */
  blurred: { from: number; until: number } | null;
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
  static readonly #maxCharacters = 16_000_000;
  readonly #hub: LiveSyncHub;
  readonly #refName: string;
  readonly #read: LiveOrderOptions["read"];
  readonly #heard = new Map<string, HeardDocument>();
  /** What the texts in `#heard` hold together. */
  #characters = 0;

  constructor({ hub, refName, read }: LiveOrderOptions) {
    this.#hub = hub;
    this.#refName = refName;
    this.#read = read;
  }

  async hear(next: Row, previous: Row | undefined, send: Send): Promise<void> {
    if (!this.#hub.roomCountOf(this.#refName)) return;
    const id = String(next.id);
    const heard = this.#heardOf(id);
    //? One heard while the document is read may be newer than what that read brings.
    const isNext = this.#goesOn(heard, next, previous) && !heard.settling;
    this.#remember(heard, next, isNext);
    const telling = this.#tell(heard, next, this.#hub.route(this.#refName, next, previous), send);
    if (isNext) return await telling;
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
        const targets = this.#settledTargets(heard, row);
        this.#remember(heard, row, true);
        await this.#tell(heard, row, targets, send);
      }
    } catch (error) {
      const touched = this.#touchedBy(
        heard,
        heard.rows.map(({ text }) => this.#roomsWith(text)),
      );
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
    const text = heard.rows.at(-1)?.text ?? null;
    const saying = targets.map((target): LiveRoomTarget => {
      if (target.invalidate) return target;
      const isHolding = this.#toldIn(heard, target.roomId)?.isHolding ?? null;
      const op = target.op === "leave" || isHolding === null ? target.op : isHolding ? "update" : "enter";
      heard.told.set(target.roomId, {
        target,
        opening: this.#hub.openingOf(target.roomId),
        isHolding: op === "update" ? isHolding : op === "enter",
        text: op === "update" ? text : null,
      });
      return { ...target, op };
    });
    if (saying.length) await send(row, saying);
  }

  #settledTargets(heard: HeardDocument, row: Row): LiveRoomTarget[] {
    const { text } = LiveOrder.#rowOf(row);
    const settled = this.#roomsWith(text);
    const byRow = heard.rows.map((held) => this.#roomsWith(held.text));
    return this.#touchedBy(heard, [...byRow, settled]).flatMap((target): LiveRoomTarget[] => {
      const { roomId } = target;
      const told = this.#toldIn(heard, roomId);
      const times = byRow.filter((rooms) => rooms.has(roomId)).length;
      const isHolding = told?.isHolding ?? (times === byRow.length || (times ? null : false));
      if (!settled.has(roomId)) return isHolding === false ? [] : [{ ...target, op: "leave", payload: "id" }];
      if (isHolding === null) return [{ ...target, invalidate: true }];
      if (isHolding && told?.text && LiveOrder.#isSame(told.text, text)) return [];
      return [{ ...target, op: isHolding ? "update" : "enter" }];
    });
  }

  #touchedBy(heard: HeardDocument, byRow: Map<string, LiveRoomTarget>[]) {
    const told = [...heard.told].flatMap(([roomId, { target }]) => (this.#toldIn(heard, roomId) ? [target] : []));
    return [...new Map([...LiveOrder.#byRoom(told), ...byRow.flatMap((rooms) => [...rooms])]).values()];
  }

  #roomsWith(text: string) {
    return LiveOrder.#byRoom(this.#hub.roomsWith(this.#refName, LiveOrder.#viewOf(text)));
  }

  static #byRoom(targets: LiveRoomTarget[]) {
    return new Map(targets.map((target) => [target.roomId, target]));
  }

  #toldIn({ told }: HeardDocument, roomId: string): ToldRoom | undefined {
    const room = told.get(roomId);
    return room?.opening === this.#hub.openingOf(roomId) ? room : undefined;
  }

  //? Begun anew after a while: a row that is written all day would collect every room that ever held it.
  #heardOf(id: string): HeardDocument {
    const now = performance.now();
    const known = this.#heard.get(id);
    if (known && (known.settling || now - known.since < LiveOrder.#keepMs)) return known;
    const heard: HeardDocument = {
      since: now,
      rows: known?.rows ?? [],
      openings: known?.openings ?? 0,
      latest: Number.NEGATIVE_INFINITY,
      blurred: null,
      told: new Map(),
      settling: null,
      isOwed: false,
    };
    this.#heard.delete(id);
    this.#heard.set(id, heard);
    for (const [oldest, { since, rows }] of this.#heard) {
      const isMuch = this.#heard.size > LiveOrder.#maxDocuments || this.#characters > LiveOrder.#maxCharacters;
      if (oldest === id || (!isMuch && now - since < 2 * LiveOrder.#keepMs)) break;
      this.#heard.delete(oldest);
      this.#characters -= LiveOrder.#lengthOf(rows);
    }
    return heard;
  }

  #remember(heard: HeardDocument, row: Row, isNext: boolean) {
    const rows = [...(isNext ? [] : heard.rows), LiveOrder.#rowOf(row)];
    //? One forgotten while it is read again is counted no more.
    if (this.#heard.get(String(row.id)) === heard)
      this.#characters += LiveOrder.#lengthOf(rows) - LiveOrder.#lengthOf(heard.rows);
    heard.rows = rows;
    heard.openings = this.#hub.openings;
  }

  static #lengthOf(rows: HeardRow[]) {
    return rows.reduce((length, { text }) => length + text.length, 0);
  }

  #goesOn(heard: HeardDocument, next: Row, previous: Row | undefined) {
    const [beganAt, endedAt] = [LiveOrder.#writtenAt(previous), LiveOrder.#writtenAt(next)];
    const latest = Math.max(beganAt, heard.latest);
    if (endedAt <= latest) heard.blurred = { from: Math.min(endedAt, heard.blurred?.from ?? endedAt), until: latest };
    heard.latest = Math.max(endedAt, latest);
    const last = heard.rows.at(-1);
    if (!last) return true;
    if (last.at !== beganAt) return false;
    const isKnown = heard.openings === this.#hub.openings && !LiveOrder.#isBlurred(heard, previous);
    return isKnown || LiveOrder.#isSame(last.text, LiveOrder.#textOf(previous));
  }

  static #rowOf(row: Row): HeardRow {
    return { text: LiveOrder.#textOf(row), at: LiveOrder.#writtenAt(row) };
  }

  static #isSame(text: string, other: string) {
    return text === other || Bun.deepEquals(JSON.parse(text), JSON.parse(other));
  }

  //? A field without a value is `null` in one document and missing in another of the same row.
  static #textOf(row: Row | undefined) {
    const held = (_: string, value: unknown) => value ?? undefined;
    return JSON.stringify(row ? DocumentQueryEvaluator.rowViewOf(row) : null, held) ?? "null";
  }

  static #viewOf(text: string) {
    return JSON.parse(text) as DocumentRowView;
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
