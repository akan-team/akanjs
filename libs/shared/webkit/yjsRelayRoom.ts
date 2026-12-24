/** How the page's own endpoints reach the relay. Kept as props so this hook belongs to no one model. */
export interface YjsRelayTransport {
  join: (id: string) => Promise<{ state: string; seed: boolean }>;
  push: (id: string, frame: Uint8Array) => void;
  /** `events` is what the room's own pubsub handle takes as its last argument. */
  subscribe: (id: string, onFrame: (frame: Uint8Array) => void, events: YjsRelayEvents) => () => void;
}

export interface YjsRelayEvents {
  onJoined: () => void;
  onResync: () => void;
}

export class YjsRelayRoom {
  readonly #id: string;
  readonly #transport: YjsRelayTransport;
  #queue: Uint8Array[] = [];
  #onFrame: ((frame: Uint8Array) => void) | null = null;
  #onMissed: (() => void) | null = null;
  #unsubscribe: (() => void) | null = null;
  #isAnswered = false;
  #hasMissed = false;

  constructor(id: string, transport: YjsRelayTransport) {
    this.#id = id;
    this.#transport = transport;
  }

  async join() {
    this.#open();
    const answer = await this.#transport.join(this.#id);
    this.#isAnswered = true;
    return answer;
  }

  attach(onFrame: (frame: Uint8Array) => void, onMissed?: () => void) {
    this.#open();
    this.#onFrame = onFrame;
    this.#onMissed = onMissed ?? null;
    for (const frame of this.#queue.splice(0)) onFrame(frame);
    if (this.#hasMissed) this.#miss();
  }

  close() {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#onFrame = null;
    this.#onMissed = null;
    this.#hasMissed = false;
    this.#queue = [];
  }

  #open() {
    if (this.#unsubscribe) return;
    this.#unsubscribe = this.#transport.subscribe(
      this.#id,
      (frame) => {
        if (this.#onFrame) this.#onFrame(frame);
        else this.#queue.push(frame);
      },
      {
        //? A socket still connecting takes the room after the join was answered, and nothing replays what fell between.
        onJoined: () => {
          if (this.#isAnswered) this.#miss();
        },
        onResync: () => {
          this.#miss();
        },
      },
    );
  }

  #miss() {
    this.#hasMissed = !this.#onMissed;
    this.#onMissed?.();
  }
}
