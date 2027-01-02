import { type Logger, websocketHeartbeatContract } from "akanjs/common";
import { isAppReached, isServerReached } from "./serverReach";
import type { WsHeartbeatOptions } from "./wsClientOptions";

const { intervalMs, silenceMs } = websocketHeartbeatContract;
//* Where somebody looks on: with the wait for the answer, a silent socket is noticed within 70 seconds.
const seenIntervalMs = intervalMs / 2;
//* Longer than a busy server stands still, or all its sockets would be opened anew at once.
const answerMs = 45_000;
//? A timer this much later than asked for was held by a page asleep or slowed.
const lateMs = 5_000;
//* What goes out within `answerMs` on a line of 6 KB a second.
const longFrames = 256 * 1024;
const leastMs = 5_000;
//* An app that stood still answers on both sockets as it goes on, and the older one's answer may come so much later.
const apartMs = 1_000;
//* A socket that stood so long ends a row of ones that went silent soon.
const stoodMs = 120_000;

const within = (ms: number, least: number, most: number) => Math.min(most, Math.max(least, ms));
const isSeen = () => typeof document !== "undefined" && document.visibilityState !== "hidden";

/** Tells a socket whose network went away from a quiet one, as `send()` on it succeeds either way. */
export class WsHeartbeat {
  static readonly wakeAnswerMs = 5_000;

  #ws: WebSocket | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #wakeTimer: ReturnType<typeof setTimeout> | null = null;
  #answerTimer: ReturnType<typeof setTimeout> | null = null;
  #heardAt = 0;
  #askedAt = 0;
  #pingedAt = 0;
  //? One long frame can hold a slow line for longer than `answerMs`, and a server sends it to the next socket again.
  #isPatient = false;
  //? Counted here, as WebKit's `bufferedAmount` is 0 at once, whatever is still to go out.
  #sentSize = 0;
  #arrivedSize = 0;
  /** What was sent before each question that is not answered yet. */
  #sentBefore: number[] = [];
  #own: WsHeartbeatOptions | undefined;
  #openedAt = 0;
  /** When the first question went out that nothing was heard after. */
  #silentFrom = 0;
  /** Sockets in a row that were given up sooner than without the app's own numbers. */
  #losses = 0;

  constructor(
    private readonly logger: Logger,
    private readonly onSilent: (ws: WebSocket) => void,
  ) {}

  start(ws: WebSocket) {
    this.stop();
    this.#ws = ws;
    this.#sentSize = this.#arrivedSize = 0;
    this.#sentBefore = [];
    this.#openedAt = this.#heardAt = Date.now();
    this.#keepTime();
    if (typeof window === "undefined" || typeof document === "undefined") return;
    window.addEventListener("online", this.#wake);
    document.addEventListener("visibilitychange", this.#wake);
  }

  configure(numbers: WsHeartbeatOptions | undefined) {
    const everyMs = numbers && within(numbers.everyMs, leastMs, seenIntervalMs);
    const silenceMs = numbers && within(numbers.silenceMs, everyMs ?? leastMs, answerMs);
    if (everyMs === this.#own?.everyMs && silenceMs === this.#own?.silenceMs) return;
    this.#own = everyMs && silenceMs ? { everyMs, silenceMs } : undefined;
    this.#keepTime();
  }

  //? A hidden page's timers run once a minute, so the app's own numbers would take a sound socket for a silent one.
  get #pace() {
    return isSeen() ? this.#own : undefined;
  }

  #keepTime() {
    if (!this.#ws) return;
    const isAsked = !!this.#answerTimer;
    this.#settle();
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = setInterval(() => {
      if (isSeen() || Date.now() - this.#pingedAt > intervalMs - lateMs) this.#beat();
    }, this.#pace?.everyMs ?? seenIntervalMs);
    // A pending interval would otherwise hold a server-side runtime open past the last socket.
    this.#timer.unref?.();
    if (isAsked) this.#beat();
  }

  stop() {
    this.#ws = null;
    if (this.#timer) clearInterval(this.#timer);
    if (this.#wakeTimer) clearTimeout(this.#wakeTimer);
    this.#settle();
    this.#timer = null;
    this.#wakeTimer = null;
    if (typeof window === "undefined" || typeof document === "undefined") return;
    window.removeEventListener("online", this.#wake);
    document.removeEventListener("visibilitychange", this.#wake);
  }

  heard() {
    this.#heardAt = Date.now();
    this.#settle();
  }

  /** Sends what is the page's own, behind which a question waits. */
  send(ws: WebSocket, frame: string | Uint8Array<ArrayBuffer>) {
    this.#sentSize += frame.length;
    ws.send(frame);
  }

  /** The socket answered a question, and not only sent what it had to say. */
  answered() {
    this.#isPatient = false;
    //? On a slow line an answer may come after a long message has begun that the question did not wait behind.
    this.#arrivedSize = this.#sentBefore.shift() ?? this.#sentSize;
    if (Date.now() - this.#openedAt > stoodMs) this.#losses = 0;
  }

  #settle() {
    if (this.#answerTimer) clearTimeout(this.#answerTimer);
    this.#answerTimer = null;
    this.#silentFrom = 0;
  }

  get heardAt() {
    return this.#heardAt;
  }

  /** Has a socket not heard of since `at` answer, which tells that it was not silent then; one answer does for many. */
  ask(at: number) {
    if (at <= Math.max(this.#heardAt, this.#askedAt)) return;
    this.#askedAt = Date.now();
    this.#beat();
  }

  #ping(): WebSocket | null {
    const ws = this.#ws;
    if (ws?.readyState !== WebSocket.OPEN) return null;
    if (Date.now() - this.#heardAt > silenceMs) {
      this.#giveUp(ws);
      return null;
    }
    ws.send(JSON.stringify(websocketHeartbeatContract.makeRequest()));
    this.#sentBefore.push(this.#sentSize);
    this.#pingedAt = Date.now();
    return ws;
  }

  #beat() {
    const ws = this.#ping();
    if (!ws || this.#answerTimer) return;
    const askedAt = this.#pingedAt;
    //? A clock set back meanwhile would have the next look wait as much longer.
    this.#silentFrom = Math.min(this.#silentFrom || askedAt, askedAt);
    const waitMs = this.#waitAfter(askedAt - this.#silentFrom);
    this.#answerTimer = setTimeout(() => void this.#miss(ws, askedAt, waitMs), waitMs);
    this.#answerTimer.unref?.();
  }

  //? By the app's own numbers, twice as long after each look and each socket that helped nothing: on a slow line, or
  //? before a server that stands still, every new one costs both sides more than it brings.
  #waitAfter(outMs: number) {
    if (!this.#pace || outMs >= answerMs) return answerMs;
    let lookMs = this.#pace.silenceMs * 2 ** this.#losses;
    while (lookMs <= outMs) lookMs *= 2;
    //? A look that ends after `answerMs` would put off the one that is due by then.
    return (lookMs + WsHeartbeat.wakeAnswerMs < answerMs ? lookMs : answerMs) - outMs;
  }

  //? Another socket helps only where the server answers a new request: on a silent line, or to a server that stands
  //? still, it would only take the place of one whose frames may still come.
  async #miss(ws: WebSocket, askedAt: number, waitMs: number) {
    this.#answerTimer = null;
    if (Date.now() - askedAt > waitMs + lateMs) {
      if (typeof document !== "undefined") this.#wake();
      return;
    }
    const { heardAt } = this;
    const share = Math.min(1, (askedAt + waitMs - this.#silentFrom) / answerMs);
    const isReached = await (share < 1
      ? isAppReached(ws.url, WsHeartbeat.wakeAnswerMs)
      : isServerReached(ws.url, WsHeartbeat.wakeAnswerMs, ws.url));
    if (isReached && share < 1) await new Promise((resolve) => setTimeout(resolve, apartMs));
    if (this.#ws !== ws || this.#heardAt !== heardAt) return;
    if (!isReached || this.#isPatient || this.#sentSize - this.#arrivedSize > longFrames * share) return this.#beat();
    this.#isPatient = true;
    if (share < 1) this.#losses += 1;
    this.#giveUp(ws);
  }

  //? A phone that slept or changed networks comes back to a socket still "open", so it is asked at once and waited for
  //? briefly, or everything live on the screen would stand still until the silence limit.
  readonly #wake = () => {
    if (this.#own) this.#keepTime();
    if (document.visibilityState === "hidden" || this.#wakeTimer) return;
    const heardAt = this.#heardAt;
    if (Date.now() - heardAt < WsHeartbeat.wakeAnswerMs) return;
    this.#ping();
    const ws = this.#ws;
    if (!ws) return;
    this.#wakeTimer = setTimeout(() => {
      this.#wakeTimer = null;
      if (this.#heardAt === heardAt) this.#giveUp(ws);
    }, WsHeartbeat.wakeAnswerMs);
  };

  #giveUp(ws: WebSocket) {
    this.logger.warn(`WebSocket is silent, reconnecting`);
    this.stop();
    this.onSilent(ws);
  }
}
