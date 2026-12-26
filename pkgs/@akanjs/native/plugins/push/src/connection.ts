// The one WebSocket a desktop app keeps to its server for push, held by the background part and not by a page. The frames
// are akanjs's own socket protocol (pkgs/akanjs/common/websocketContract.ts) and the three endpoints are libs/shared's
// (lib/_desktopPush), which `akanjs/native` cannot import.

const LIVE = "desktopMessages";
const WAITING = "waitingDesktopMessages";
const CONFIRM = "confirmDesktopMessages";
const ENDPOINTS: readonly unknown[] = [LIVE, WAITING, CONFIRM];
const PING = "__ping";
/** The close code of a credential the server took back (websocketCredentialContract). */
const CREDENTIAL_ENDED = 4401;
/** What one confirmation may name (DesktopInbox.maxWaiting). */
const CONFIRMED_AT_ONCE = 20;

export interface Timing {
  /** The longest first wait after a connection ended; each further one doubles it, up to `longestWaitMs`. */
  firstWaitMs: number;
  longestWaitMs: number;
  /** A connection that stood this long starts the waits over. */
  stableMs: number;
  /** How often the connection is looked at. */
  tickMs: number;
  /** Silent for so long, the server is asked whether it is there: under the 60 s most proxies close an idle socket at. */
  pingMs: number;
  /** An answer that takes longer ends the connection. */
  answerMs: number;
}

export const TIMING: Timing = {
  firstWaitMs: 10_000,
  longestWaitMs: 300_000,
  stableMs: 60_000,
  tickMs: 15_000,
  pingMs: 45_000,
  answerMs: 12_000,
};

export interface PushAddress {
  /** The server's WebSocket address, e.g. wss://example.com/api/ws. */
  url: string;
  userId: string;
}

export interface PushConnectionOptions extends PushAddress {
  key: string;
  token: string;
  onMessages(messages: unknown[]): void;
  /** Shown here and not yet confirmed there, the oldest first. */
  unconfirmed(): string[];
  onConfirmed(messageIds: string[]): void;
  /** The server knows this token no more: nothing is tried again. */
  onEnded(): void;
  timing?: Timing;
  random?: () => number;
  now?: () => number;
  dial?: Dial;
}

export type Dial = (url: string, headers: Record<string, string>) => WebSocket;

type BunSocket = new (url: string, options: Bun.WebSocketOptions) => WebSocket;

export const dialServer: Dial = (url, headers) => new (WebSocket as unknown as BunSocket)(url, { headers });

interface Frame {
  type?: unknown;
  key?: unknown;
  subscribe?: unknown;
  data?: unknown;
  error?: unknown;
  statusCode?: unknown;
  revokedRooms?: unknown;
}

const frameOf = (text: unknown): Frame | null => {
  if (typeof text !== "string") return null;
  try {
    const frame: unknown = JSON.parse(text);
    return frame && typeof frame === "object" && !Array.isArray(frame) ? frame : null;
  } catch {
    return null;
  }
};

const secondsOf = ({ data }: Frame) => {
  const seconds = data && typeof data === "object" ? (data as { seconds?: unknown }).seconds : undefined;
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
};

export class PushConnection {
  readonly #options: PushConnectionOptions;
  readonly #timing: Timing;
  readonly #random: () => number;
  readonly #now: () => number;
  readonly #dial: Dial;
  #socket: WebSocket | null = null;
  #ticking: ReturnType<typeof setInterval> | undefined;
  #waiting: ReturnType<typeof setTimeout> | undefined;
  #attempts = 0;
  #joinedAt: number | null = null;
  #heardAt = 0;
  #tickedAt = 0;
  /** What the server has yet to answer, and since when. */
  readonly #asked = new Map<string, number>();
  #confirming: string[] = [];
  #isStopped = false;
  #isLost = false;

  constructor(options: PushConnectionOptions) {
    this.#options = options;
    this.#timing = options.timing ?? TIMING;
    this.#random = options.random ?? Math.random;
    this.#now = options.now ?? Date.now;
    this.#dial = options.dial ?? dialServer;
  }

  get isJoined() {
    return this.#joinedAt !== null;
  }

  start() {
    this.#tickedAt = this.#now();
    this.#ticking = setInterval(() => this.#tick(), this.#timing.tickMs);
    this.#open();
  }

  stop() {
    this.#isStopped = true;
    clearInterval(this.#ticking);
    clearTimeout(this.#waiting);
    this.#leave();
  }

  /** The app quits: what was shown is confirmed, and nothing more is taken. */
  async finish(withinMs: number) {
    const until = Date.now() + withinMs;
    while (this.isJoined && Date.now() < until) {
      this.confirm();
      if (!this.#confirming.length) break;
      await Bun.sleep(10);
    }
    this.stop();
  }

  /** A page came back online: no need to wait out the pause. */
  hurry() {
    if (this.#isStopped || this.#socket) return;
    clearTimeout(this.#waiting);
    this.#open();
  }

  confirm() {
    if (!this.isJoined || this.#confirming.length) return;
    const messageIds = this.#options.unconfirmed().slice(0, CONFIRMED_AT_ONCE);
    if (!messageIds.length) return;
    this.#confirming = messageIds;
    this.#ask(CONFIRM, [messageIds]);
  }

  #open() {
    this.#waiting = undefined;
    const { url, key } = this.#options;
    let socket: WebSocket;
    try {
      socket = this.#dial(url, { authorization: `Bearer ${key}` });
    } catch {
      this.#retry();
      return;
    }
    this.#socket = socket;
    this.#asked.set(LIVE, this.#now());
    const isCurrent = () => this.#socket === socket;
    socket.addEventListener("open", () => {
      if (isCurrent()) this.#ask(LIVE, [], { subscribe: true });
    });
    socket.addEventListener("message", ({ data }) => {
      if (isCurrent()) this.#hear(frameOf(data));
    });
    socket.addEventListener("close", ({ code }) => {
      if (isCurrent()) this.#retry({ isSoon: code === CREDENTIAL_ENDED });
    });
    socket.addEventListener("error", () => {
      if (isCurrent()) this.#retry();
    });
  }

  #ask(key: string, more: unknown[] = [], frame: object = {}) {
    const { userId, token } = this.#options;
    this.#asked.set(key, this.#now());
    this.#send({ key, data: key === PING ? [] : [userId, token, ...more], ...frame });
  }

  #send(frame: object) {
    try {
      this.#socket?.send(JSON.stringify(frame));
    } catch {
      this.#retry();
    }
  }

  #hear(frame: Frame | null) {
    if (!frame) return;
    this.#heardAt = this.#now();
    this.#asked.delete(PING);
    if (frame.error !== undefined) return this.#refused(frame);
    if (frame.type === "pub") return this.#options.onMessages([frame.data]);
    if (frame.type === "sub" && frame.subscribe === true) return this.#joined();
    //? The guard was asked again and said no, or could not be asked: joining anew tells which.
    if (frame.type === "auth" && Array.isArray(frame.revokedRooms) && frame.revokedRooms.length)
      return this.#retry({ isSoon: true });
    if (frame.type !== "msg") return;
    this.#asked.delete(String(frame.key));
    if (frame.key === WAITING && Array.isArray(frame.data)) this.#options.onMessages(frame.data);
    else if (frame.key === CONFIRM) this.#confirmed();
  }

  #joined() {
    this.#asked.delete(LIVE);
    this.#joinedAt = this.#now();
    if (this.#isLost) console.info("[akan-native] push: connected again");
    this.#isLost = false;
    //? Joined first and asked second: what is sent in between comes twice, and never not at all.
    this.#ask(WAITING);
    this.confirm();
  }

  #confirmed() {
    const messageIds = this.#confirming;
    this.#confirming = [];
    this.#options.onConfirmed(messageIds);
    this.confirm();
  }

  #refused(frame: Frame) {
    const isOurs = ENDPOINTS.includes(frame.key);
    if (isOurs && (frame.statusCode === 401 || frame.statusCode === 403)) {
      this.stop();
      this.#options.onEnded();
      return;
    }
    this.#retry({ atLeastMs: secondsOf(frame) * 1000 });
  }

  #tick() {
    const now = this.#now();
    const { tickMs, pingMs, answerMs, stableMs } = this.#timing;
    //? Timers stand still while the computer sleeps and its clock does not: a tick that comes late says it slept.
    const hasSlept = now - this.#tickedAt > tickMs * 3;
    this.#tickedAt = now;
    if (hasSlept) return this.#wake();
    if (!this.#socket) return;
    if ([...this.#asked.values()].some((askedAt) => now - askedAt > answerMs)) return this.#retry();
    if (this.#joinedAt === null) return;
    if (now - this.#joinedAt > stableMs) this.#attempts = 0;
    if (now - this.#heardAt >= pingMs && !this.#asked.has(PING)) this.#ask(PING);
  }

  #wake() {
    this.#attempts = 0;
    if (!this.isJoined) return this.#retry({ isSoon: true });
    //? The socket can be long gone without a word; the answers it owes are counted from now.
    for (const key of this.#asked.keys()) this.#asked.set(key, this.#now());
    this.#ask(PING);
  }

  #leave() {
    const socket = this.#socket;
    this.#socket = null;
    this.#joinedAt = null;
    this.#confirming = [];
    this.#asked.clear();
    //? A close waits for the answer of a peer that may be gone.
    (socket as { terminate?: () => void } | null)?.terminate?.();
  }

  #retry({ isSoon = false, atLeastMs = 0 }: { isSoon?: boolean; atLeastMs?: number } = {}) {
    if (this.#isStopped) return;
    if (!this.#isLost) console.info("[akan-native] push: no connection to the server; trying again");
    this.#isLost = true;
    this.#leave();
    clearTimeout(this.#waiting);
    this.#waiting = setTimeout(() => this.#open(), Math.max(atLeastMs, this.#pauseMs(isSoon)));
  }

  //? A whole office loses its connections in the same moment, so the pause is spread over all of its length.
  #pauseMs(isSoon: boolean) {
    const { firstWaitMs, longestWaitMs } = this.#timing;
    const longest = Math.min(longestWaitMs, firstWaitMs * 2 ** this.#attempts);
    const isFirst = this.#attempts === 0;
    this.#attempts = Math.min(this.#attempts + 1, 30);
    if (isSoon && isFirst) return (firstWaitMs / 10) * this.#random();
    return longest * (0.1 + 0.9 * this.#random());
  }
}
