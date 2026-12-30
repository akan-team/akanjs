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
}

interface LoadedRows {
  covering: object | null;
  signature: string;
  seed: object;
  /** Whether the load brought the count too, or has none to bring. */
  isCounted: boolean;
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

  get signature(): string | null {
    return this.#room?.signature ?? null;
  }

  /** The room that shows every write a read starting now could miss. */
  get covering(): object | null {
    return this.#room?.live ? this.#room : null;
  }

  open(signature: string, subscribe: LiveRoom["subscribe"]) {
    const room: LiveRoom = {
      signature,
      subscribe,
      dispose: () => undefined,
      live: false,
      vouched: false,
      sent: null,
    };
    this.#room = room;
    room.dispose = subscribe({
      cursors: () => {
        if (this.#room !== room) return undefined;
        room.sent = LiveRoomWatch.#joined(this.#cursors);
        return this.#cursors;
      },
      subscribed: (current) => this.#subscribed(room, current),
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

  /** What a load put on screen, `covering` being what it was as the load began. */
  loaded(answers: unknown[], { covering, signature, seed, isCounted }: LoadedRows) {
    this.#seed = seed;
    this.#loadedFor = signature;
    const room = this.#room?.signature === signature ? this.#room : null;
    const covered = !!room && (room === covering || room.vouched);
    const read = covered ? undefined : LiveReads.of(...answers);
    if (isCounted) this.#counted = read;
    this.#cursors = !covered && !isCounted && this.#counted ? [...this.#counted, ...(read ?? [])] : read;
    if (room?.live) this.verify();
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
    if (this.#loadedFor !== null && this.#loadedFor !== room.signature) return;
    if (current === undefined && this.#cursors && room.sent !== LiveRoomWatch.#joined(this.#cursors)) {
      this.#reopen(room);
      return;
    }
    this.#cursors = undefined;
    this.#counted = undefined;
  }

  //? A second subscribe over the first would leave a room behind on the server when the query is built from the clock.
  #reopen({ signature, subscribe, dispose }: LiveRoom) {
    dispose();
    this.open(signature, subscribe);
  }

  static #joined(cursors: string[] | undefined) {
    return cursors?.join() ?? "";
  }
}
