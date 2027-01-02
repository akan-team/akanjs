import { DataList } from "akanjs/base";
import { AbortSignals, hasErrKey, isQueryEqual } from "akanjs/common";
import type { BaseObject } from "akanjs/constant";
import type { LiveEventPayload } from "akanjs/signal";
import { askingToken, personOf } from "../client/sessionIdentity";
import { mostOwnRows, ownFieldsKey, ownRowsKey } from "../common/ownFieldsAsk";
import { signedInPeople } from "../common/signedInPeople";
import type { OwnReadPolicy } from "../fetch/client/liveReads";
import { LiveReread } from "./liveReread";
import { ReadOrder } from "./ReadOrder";
import type { SliceListContext } from "./sliceListActions";
import type { SetGet } from "./types";

type Row = BaseObject & Record<string, unknown>;

interface OwnReadsTarget {
  list: SliceListContext;
  self: SetGet;
}

interface ToldRow {
  fields: readonly string[];
  /** The reads of the list that had begun by the event; a later one holds its own fields too. */
  begun: number;
}

//? Where no usual claim says whom a token names, all its claims do, and a device's key, which has none, names itself.
const readerOf = (token: string | undefined) => {
  const person = signedInPeople(token) ?? personOf(token);
  return person === "anon" ? token : person;
};

const limitedSecondsOf = (error: unknown) => {
  if (!hasErrKey(error, ["base.error.tooManyRequests"])) return 0;
  return Math.max(1, (error as { data?: { seconds?: number } }).data?.seconds ?? 60);
};

/** Asks for the viewer's own fields of the rows told of, alone: one request for all that came within the wait. */
export class LiveOwnReads {
  static readonly #pace = { longestMs: 2_000, msPerViewer: 2 };
  static readonly #unservedMs = 600_000;
  static readonly #limitedMs = 600_000;
  static readonly #byRoom = new WeakMap<LiveReread, LiveOwnReads>();

  /** Those of the room that `again` reads the whole list of while it is open. */
  static of(again: LiveReread, target: OwnReadsTarget) {
    const reads = LiveOwnReads.#byRoom.get(again) ?? new LiveOwnReads(again, target);
    LiveOwnReads.#byRoom.set(again, reads);
    return reads;
  }

  readonly #again: LiveReread;
  readonly #target: OwnReadsTarget;
  readonly #told = new Map<string, ToldRow>();
  readonly #order = new ReadOrder();
  readonly #wait: LiveReread;
  /** When a server older than this was asked last, which answers with a page of its list. */
  #unservedAt = Number.NEGATIVE_INFINITY;
  /** The reads of the list that had begun as one of these failed. */
  #failedAfter: number | null = null;
  #viewers = 1;
  /** When a server that counts requests takes the next one of the reader it refused. */
  #limited = { until: Number.NEGATIVE_INFINITY, reader: readerOf(undefined) };
  /** The question on its way, and the reads of the list that had begun before it. */
  #asked: { left: AbortController; begun: number } | null = null;

  private constructor(again: LiveReread, target: OwnReadsTarget) {
    this.#again = again;
    this.#target = target;
    this.#wait = new LiveReread({
      read: () => this.#read(),
      order: this.#order,
      isLoading: () => target.list.requests.isOpen,
      isStill: true,
      heldUntil: () => this.#limitedUntil,
      //? As rarely as a whole list, so that what the server allows lasts for all pages of one address.
      paceOf: () => (performance.now() - this.#limitedUntil < LiveOwnReads.#limitedMs ? null : LiveOwnReads.#pace),
    });
    if (again.signal.aborted) this.#wait.stop();
    again.signal.addEventListener("abort", () => this.#wait.stop(), { once: true });
  }

  //? It may count by account, so whoever signs in meanwhile does not wait for the one before.
  get #limitedUntil() {
    return this.#limited.reader === readerOf(askingToken()) ? this.#limited.until : Number.NEGATIVE_INFINITY;
  }

  /** `begun` reads of the list had begun by the event. */
  ask({ id, own = [], viewers = 1 }: LiveEventPayload, begun: number) {
    const { requests, namesOfSlice } = this.#target.list;
    //? A list that the event found loading is read again whole.
    if (this.#state[namesOfSlice.modelListLoading] && requests.rows.begun === begun) return;
    //? What is loading may hold the row.
    if (!this.#rows.has(id) && !requests.isOpen) return;
    this.#viewers = viewers;
    //? It may wait for a server that was away, and what it brings is dropped once the list has been read.
    if (this.#asked && requests.rows.hasReadSince(this.#asked.begun)) this.#asked.left.abort();
    if (!this.#isAskedAlone) return this.#readWhole();
    this.#tell(id, { fields: own, begun });
  }

  #tell(id: string, { fields, begun }: ToldRow) {
    const since = this.#told.get(id);
    const all = [...new Set([...fields, ...(since?.fields ?? [])])];
    this.#told.set(id, { fields: all, begun: Math.max(begun, since?.begun ?? 0) });
    this.#wait.ask({ viewers: this.#viewers });
  }

  //? A server that did not answer gets what it got before there was this, until the list has been read.
  get #isAskedAlone() {
    if (performance.now() - this.#unservedAt < LiveOwnReads.#unservedMs) return false;
    return this.#failedAfter === null || this.#target.list.requests.rows.hasReadSince(this.#failedAfter);
  }

  get #state() {
    return this.#target.self.get() as { [key: string]: unknown };
  }

  get #rows() {
    return this.#state[this.#target.list.namesOfSlice.modelList] as DataList<Row>;
  }

  #readWhole() {
    const { list, self } = this.#target;
    self.set({ [list.namesOfSlice.modelStaleAt]: new Date() });
    this.#again.ask({ viewers: this.#viewers });
  }

  async #read() {
    const { list, self } = this.#target;
    const { rows: reads } = list.requests;
    const shown = this.#rows;
    const told = [...this.#told].filter(([id, { begun }]) => shown.has(id) && !reads.hasReadSince(begun));
    this.#told.clear();
    this.#order.landed(this.#order.begin());
    if (!told.length) return;
    if (this.#hasChangedHands() || told.length > mostOwnRows) return this.#readWhole();
    const { begun } = reads;
    const queryArgs = list.queryArgsIn(self);
    const answer = await this.#answerOf(told, queryArgs);
    if (this.#wait.signal.aborted || list.queryArgsIn(self) !== queryArgs || reads.hasReadSince(begun)) return;
    //? Asked for again with what is told of until then, and not with the whole list, which the server counts too.
    if (performance.now() < this.#limitedUntil) {
      for (const [id, row] of told) this.#tell(id, row);
      return;
    }
    if (!answer || this.#hasChangedHands() || !this.#take(told, answer, shown)) this.#readWhole();
  }

  /** Every own field on screen is another account's then, and not only those told of. */
  #hasChangedHands() {
    const { list, self } = this.#target;
    return readerOf(list.askerIn(self, this.#again.askedAs)) !== readerOf(askingToken());
  }

  async #answerOf(told: [string, ToldRow][], queryArgs: object[]) {
    const { list, self } = this.#target;
    const ids = told.map(([id]) => id);
    const fields = [...new Set(told.flatMap((row) => row[1].fields))];
    const asked = new URLSearchParams({ [ownFieldsKey]: fields.join(), [ownRowsKey]: ids.join() });
    const left = new AbortController();
    const { signal, dispose } = AbortSignals.join([this.#wait.signal, left.signal]);
    const policy: OwnReadPolicy = { untilAnswered: true, retry: { whenLimited: false }, crystalize: false, signal };
    const { sort } = list.windowsOf(self).shown;
    const reader = readerOf(askingToken());
    this.#asked = { left, begun: list.requests.rows.begun };
    try {
      const rows = await list.fetchList(queryArgs, 0, ids.length, sort, { ...policy, beside: `&${asked}` });
      if (rows.every(({ id }) => ids.includes(id))) return rows as Row[];
      this.#unservedAt = performance.now();
    } catch (error) {
      const seconds = limitedSecondsOf(error);
      //? Every page of one address is told the same moment.
      const spreadMs = Math.random() * LiveOwnReads.#pace.longestMs;
      if (seconds) this.#limited = { until: performance.now() + seconds * 1_000 + spreadMs, reader };
      else if (!left.signal.aborted) this.#failedAfter = list.requests.rows.begun;
    } finally {
      dispose();
      this.#asked = null;
    }
    return null;
  }

  /** Whether the answer has every field of each row that is still there. */
  #take(told: [string, ToldRow][], answer: Row[], before: DataList<Row>) {
    const { list, self } = this.#target;
    const rows = this.#rows;
    const next = new DataList(rows);
    let isWhole = true;
    for (const [id, { fields }] of told) {
      const [held, asked] = [rows.get(id), before.get(id)];
      if (!held) continue;
      //? Told of or set meanwhile, and the answer may be older than that even where the field is back at what it was.
      if (held !== asked) {
        const isToldAgain = this.#told.has(id);
        this.#tell(id, { fields, begun: list.requests.rows.begun });
        if (!isToldAgain) continue;
      }
      const own = answer.find((row) => row.id === id);
      if (!own || !fields.every((field) => field in own)) {
        isWhole &&= this.#told.has(id);
        continue;
      }
      //? One that the app has set meanwhile, as a like pressed just now, is later than the answer.
      const taken = fields.filter((field) => isQueryEqual(held[field], asked?.[field]));
      const row = new list.cnst.light().set(held).set(Object.fromEntries(taken.map((field) => [field, own[field]])));
      next.set(row);
    }
    self.set({ [list.namesOfSlice.modelList]: next.save() });
    return isWhole;
  }
}
