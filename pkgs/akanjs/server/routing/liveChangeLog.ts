import { randomBytes } from "node:crypto";
import type { DocumentRowView } from "akanjs/document";
import type { LiveChange, LiveChangeFeed } from "akanjs/service";
import { canonicalJson } from "../../common/websocketContract";
import { RoomKey } from "../../signal/roomKey";

export interface ChangedRows {
  next: DocumentRowView;
  previous: DocumentRowView | null;
}

interface LoggedChange {
  /** Absent for a change an older server published. */
  id?: string;
  at: number;
  bytes: number;
  /** Absent for a mark, and once parsed into `rows`. */
  change?: LiveChange;
  rows?: ChangedRows;
}

interface ModelLog {
  parse: (text: string) => DocumentRowView;
  entries: LoggedChange[];
  bytes: number;
  /** The id just before the oldest entry kept, `null` when a change without one stood there. */
  base: string | null;
  /** The last id heard; `null` until one is, and after the order was lost. */
  head: string | null;
  /** This server's own changes that have no place in the order yet. */
  pending: Map<string, LoggedChange>;
  /** When the newest entry dropped for the byte budget, or for their number, was logged. */
  cutAt: number;
}

const markBytes = 128;

//* What each model with a live slice was written, in the one order every server of the app hears it. A list read takes
//* a cursor on the last change heard; the server its page then subscribes to finds that change here, whichever server
//* answered the read, and tests what came after against the room.
//? Security: a cursor holds no id, no count and no time of a write, only a digest salted per read. Two cursors cannot
//? be compared, and one is refused by its own age whether or not the model was written, so an anonymous caller learns
//? of no write but one its own room would have shown.
export class LiveChangeLog implements LiveChangeFeed {
  static readonly #keepMs = 6 * 60_000;
  static readonly #trimEveryMs = 10_000;
  //? The ages accepted while the budget holds less than the first: in steps, as the exact age would give a write rate.
  static readonly #acceptMs = [5 * 60_000, 60_000, 10_000];
  static readonly #maxProbes = 1_024;
  /** Of one model: a room asks each of them that came after its page was read. */
  static readonly maxEntries = 4_096;
  readonly #models = new Map<string, ModelLog>();
  readonly #maxBytes: number;
  #bytes = 0;

  constructor({ maxBytes = 32 * 1024 * 1024 }: { maxBytes?: number } = {}) {
    this.#maxBytes = maxBytes;
  }

  get models() {
    return [...this.#models.keys()];
  }

  track(refName: string, parse: (text: string) => DocumentRowView) {
    const known = this.#models.get(refName);
    if (known) known.parse = parse;
    else
      this.#models.set(refName, {
        parse,
        entries: [],
        bytes: 0,
        base: null,
        head: null,
        pending: new Map(),
        cutAt: Number.NEGATIVE_INFINITY,
      });
  }

  wrote(id: string, change: LiveChange) {
    const model = this.#models.get(change.refName);
    if (!model) return;
    const entry = LiveChangeLog.#entryOf(change, id);
    model.pending.set(id, entry);
    this.#count(model, entry.bytes);
    this.#fit();
  }

  placed(refName: string, id: string) {
    const model = this.#models.get(refName);
    if (!model) return;
    const own = model.pending.get(id);
    if (own) {
      model.pending.delete(id);
      this.#count(model, -own.bytes);
    }
    this.#append(model, { ...(own ?? { id, bytes: markBytes }), at: Date.now() });
  }

  heard(change: LiveChange, id?: string) {
    const model = this.#models.get(change.refName);
    if (model) this.#append(model, LiveChangeLog.#entryOf(change, id));
  }

  lost() {
    for (const model of this.#models.values()) {
      this.#drop(model, model.entries.length);
      model.base = null;
      model.head = null;
    }
  }

  cursor(refName: string, query: unknown): string | undefined {
    const model = this.#models.get(refName);
    if (!model) return undefined;
    const stamp = `${Date.now().toString(36)}.${randomBytes(9).toString("base64url")}`;
    //? With no order to stand in, a digest no server can match: the page then refetches once.
    const id = model.head ?? crypto.randomUUID();
    return `${stamp}.${RoomKey.digest(LiveChangeLog.#seedOf(stamp, refName, query) + id)}`;
  }

  /** Whether every cursor is known here and nothing since the oldest of them is a change `touches` answers for. */
  vouches(refName: string, query: unknown, cursors: string[], touches: (rows: ChangedRows) => boolean): boolean {
    const model = this.#models.get(refName);
    if (!model) return false;
    const starts: number[] = [];
    for (const cursor of cursors) {
      const start = LiveChangeLog.#startOf(model, refName, query, cursor);
      if (start === null) return false;
      starts.push(start);
    }
    if (!starts.length) return false;
    const since = [...model.entries.slice(Math.min(...starts)), ...model.pending.values()];
    return !since.some((entry) => {
      const rows = this.#rowsOf(model, entry);
      return !!rows && touches(rows);
    });
  }

  static #entryOf(change: LiveChange, id?: string): LoggedChange {
    return {
      ...(id ? { id } : {}),
      at: Date.now(),
      bytes: markBytes + 2 * (change.next.length + (change.previous?.length ?? 0)),
      change,
    };
  }

  //? A query built from the clock (`createdAt: { gte: … }`) differs at every call, so a date counts as any other date.
  static #seedOf(stamp: string, refName: string, query: unknown) {
    const shape = canonicalJson(query ?? null).replace(/"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"/g, "%date");
    return RoomKey.digest(`${stamp}\0${refName}\0${shape}`);
  }

  static #startOf(model: ModelLog, refName: string, query: unknown, cursor: string): number | null {
    const [taken, salt, digest] = cursor.split(".");
    const at = Number.parseInt(taken ?? "", 36);
    const now = Date.now();
    const accepted = LiveChangeLog.#acceptMs.find((ms) => ms <= now - model.cutAt) ?? 0;
    if (!digest || !(now - at <= accepted)) return null;
    const seed = LiveChangeLog.#seedOf(`${taken}.${salt}`, refName, query);
    const { entries, base } = model;
    const isAt = (idx: number) => {
      const id = idx < 0 ? base : entries[idx]?.id;
      return !!id && RoomKey.digest(seed + id) === digest;
    };
    const near = entries.findLastIndex((entry) => entry.at <= at);
    for (let off = 0; off < LiveChangeLog.#maxProbes; off += 1) {
      const [before, after] = [near - off, near + off];
      if (before < -1 && after >= entries.length) return null;
      if (before >= -1 && isAt(before)) return before + 1;
      if (off && after < entries.length && isAt(after)) return after + 1;
    }
    return null;
  }

  //? Parsed once and kept, as every page opened within the window tests the same changes.
  #rowsOf(model: ModelLog, entry: LoggedChange): ChangedRows | null {
    if (entry.rows || !entry.change) return entry.rows ?? null;
    const { next, previous } = entry.change;
    entry.rows = { next: model.parse(next), previous: previous === undefined ? null : model.parse(previous) };
    entry.change = undefined;
    this.#count(model, entry.bytes);
    entry.bytes *= 2;
    return entry.rows;
  }

  #count(model: ModelLog, bytes: number) {
    model.bytes += bytes;
    this.#bytes += bytes;
  }

  #append(model: ModelLog, entry: LoggedChange) {
    model.entries.push(entry);
    this.#count(model, entry.bytes);
    if (entry.id) model.head = entry.id;
    const expired = Date.now() - LiveChangeLog.#keepMs;
    if (model.entries[0].at < expired - LiveChangeLog.#trimEveryMs) {
      const kept = model.entries.findIndex(({ at }) => at >= expired);
      this.#drop(model, kept < 0 ? model.entries.length : kept);
      for (const [id, { at, bytes }] of model.pending)
        if (at < expired && model.pending.delete(id)) this.#count(model, -bytes);
    }
    if (model.entries.length > LiveChangeLog.maxEntries) this.#cut(model, LiveChangeLog.maxEntries / 8);
    this.#fit();
  }

  #cut(model: ModelLog, count: number) {
    model.cutAt = model.entries[count - 1].at;
    this.#drop(model, count);
  }

  #drop(model: ModelLog, count: number) {
    const dropped = model.entries.splice(0, count);
    if (!dropped.length) return;
    this.#count(model, -dropped.reduce((bytes, entry) => bytes + entry.bytes, 0));
    model.base = dropped.at(-1)?.id ?? null;
    model.head = model.entries.findLast(({ id }) => id)?.id ?? model.base;
  }

  #fit() {
    while (this.#bytes > this.#maxBytes) {
      const [largest] = [...this.#models.values()].sort((a, b) => b.bytes - a.bytes);
      if (!largest.entries.length) {
        for (const { bytes } of largest.pending.values()) this.#count(largest, -bytes);
        largest.pending.clear();
        largest.base = null;
        largest.head = null;
        continue;
      }
      const target = largest.bytes - this.#maxBytes / 8;
      let left = largest.bytes;
      let count = 0;
      while (count < largest.entries.length && left > target) left -= largest.entries[count++].bytes;
      this.#cut(largest, count);
    }
  }
}
