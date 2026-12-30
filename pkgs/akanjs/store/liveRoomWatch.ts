import { LiveReads, type LiveRoomReads } from "../fetch/client/liveReads";

interface LiveRoom {
  signature: string;
  subscribe: (reads: LiveRoomReads) => () => void;
  dispose: () => void;
  /** Acked: what is written from then on arrives as an event. */
  live: boolean;
  /** The server found nothing written since the rows it was asked about, nor so since any read after them. */
  vouched: boolean;
  /** The cursors of its last subscribe frame, joined; `null` until one is sent. */
  sent: string | null;
  /** Rows of its very arguments were on screen. Dates made at each call never write the same arguments twice. */
  hasMatched: boolean;
}

interface LoadedRows {
  covering: object | null;
  signature: string;
  seed: object;
  /** Whether the load brought the count too, or has none to bring. */
  isCounted: boolean;
  begunAt: number;
}

/**
 * A slice's one live room, and the cursors of the rows on screen until the server has answered for what was written
 * between that read and the room going live.
 */
export class LiveRoomWatch {
  #room: LiveRoom | null = null;
  #cursors: string[] | undefined;
  /** Those the count was read with, which rows read later without it do not bring up to date. */
  #counted: string[] | undefined;
  /** The query of the rows a load brought, which is on screen before the room moves to it. */
  #loadedFor: string | null = null;
  #seed: unknown;
  /** When the last read that was taken for covered began. */
  #coveredAt = Number.NEGATIVE_INFINITY;

  get signature(): string | null {
    return this.#room?.signature ?? null;
  }

  /** The room that shows every write a read starting now could miss. */
  get covering(): object | null {
    return this.#room?.live ? this.#room : null;
  }

  /** Whether rows of these arguments are what the room tells of. */
  isOf(signature: string) {
    if (!this.#room) return false;
    this.#room.hasMatched ||= signature === this.#room.signature;
    return !this.#room.hasMatched || signature === this.#room.signature;
  }

  open(signature: string, subscribe: LiveRoom["subscribe"], shown = signature) {
    const room: LiveRoom = {
      signature,
      subscribe,
      dispose: () => undefined,
      live: false,
      vouched: false,
      sent: null,
      hasMatched: shown === signature,
    };
    this.#room = room;
    room.dispose = subscribe({
      cursors: () => {
        if (this.#room !== room) return undefined;
        room.sent = LiveRoomWatch.#joined(this.#cursors);
        return this.#cursors;
      },
      subscribed: (current) => this.#subscribed(room, current),
      hasReadSince: (at) => this.#room === room && this.#coveredAt > at,
    });
  }

  close() {
    this.#room?.dispose();
    this.#room = null;
  }

  /** The room was refused, so there is nothing to leave. */
  drop() {
    this.#room = null;
  }

  /** Rows a page put on screen itself: read before it rendered, whatever the room was doing. */
  seeded(list: object) {
    if (list === this.#seed) return;
    this.#seed = list;
    this.#counted = LiveReads.of(list);
    this.#cursors = this.#counted;
    this.#loadedFor = null;
  }

  /** What a load put on screen, `covering` being what it was as the load began; whether the room tells what follows it. */
  loaded(answers: unknown[], { covering, signature, seed, isCounted, begunAt }: LoadedRows) {
    this.#seed = seed;
    this.#loadedFor = signature;
    this.isOf(signature);
    const room = this.#room?.signature === signature ? this.#room : null;
    const covered = !!room && (room === covering || room.vouched);
    if (covered) this.#coveredAt = begunAt;
    const read = covered ? undefined : LiveReads.of(...answers);
    if (isCounted) this.#counted = read;
    this.#cursors = !covered && !isCounted && this.#counted ? [...this.#counted, ...(read ?? [])] : read;
    if (room?.live) this.verify();
    return covered;
  }

  verify() {
    const room = this.#room;
    if (!room || !this.#cursors || room.sent === null) return;
    if (!room.live && room.sent === LiveRoomWatch.#joined(this.#cursors)) return;
    this.#reopen(room);
  }

  #subscribed(room: LiveRoom, current: boolean | undefined) {
    if (this.#room !== room) return;
    room.live = true;
    room.vouched = current === true;
    if (this.#loadedFor !== null && !this.isOf(this.#loadedFor)) return;
    if (current === undefined && this.#cursors && room.sent !== LiveRoomWatch.#joined(this.#cursors)) {
      this.#reopen(room);
      return;
    }
    this.#cursors = undefined;
    this.#counted = undefined;
  }

  //? A second subscribe over the first would leave a room behind on the server when the query is built from the clock.
  #reopen({ signature, subscribe, dispose, hasMatched }: LiveRoom) {
    dispose();
    this.open(signature, subscribe, hasMatched ? signature : "");
  }

  static #joined(cursors: string[] | undefined) {
    return cursors?.join() ?? "";
  }
}
