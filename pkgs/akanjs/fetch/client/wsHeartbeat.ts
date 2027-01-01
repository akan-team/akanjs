import { type Logger, websocketHeartbeatContract } from "akanjs/common";
import { isServerReached } from "./serverReach";

const { intervalMs, silenceMs } = websocketHeartbeatContract;
//* Where somebody looks on: with the wait for the answer, a silent socket is noticed within 70 seconds.
const seenIntervalMs = intervalMs / 2;
//* Longer than a busy server stands still, or all its sockets would be opened anew at once.
const answerMs = 45_000;
//? A timer this much later than asked for was held by a page asleep or slowed.
const lateMs = 5_000;
//* What goes out within `answerMs` on a line of 6 KB a second.
const longFrames = 256 * 1024;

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

  constructor(
    private readonly logger: Logger,
    private readonly onSilent: (ws: WebSocket) => void,
  ) {}

  start(ws: WebSocket) {
    this.stop();
    this.#ws = ws;
    this.#sentSize = 0;
    this.#heardAt = Date.now();
    this.#timer = setInterval(() => {
      const isSeen = typeof document !== "undefined" && document.visibilityState !== "hidden";
      if (isSeen || Date.now() - this.#pingedAt > intervalMs - lateMs) this.#beat();
    }, seenIntervalMs);
    // A pending interval would otherwise hold a server-side runtime open past the last socket.
    this.#timer.unref?.();
    if (typeof window === "undefined" || typeof document === "undefined") return;
    window.addEventListener("online", this.#wake);
    document.addEventListener("visibilitychange", this.#wake);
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
    this.#sentSize = 0;
  }

  #settle() {
    if (this.#answerTimer) clearTimeout(this.#answerTimer);
    this.#answerTimer = null;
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
    this.#pingedAt = Date.now();
    return ws;
  }

  #beat() {
    const ws = this.#ping();
    if (!ws || this.#answerTimer) return;
    const askedAt = this.#pingedAt;
    this.#answerTimer = setTimeout(() => void this.#miss(ws, askedAt), answerMs);
    this.#answerTimer.unref?.();
  }

  //? Another socket helps only where the server answers a new request: on a silent line, or to a server that stands
  //? still, it would only take the place of one whose frames may still come.
  async #miss(ws: WebSocket, askedAt: number) {
    this.#answerTimer = null;
    if (Date.now() - askedAt > answerMs + lateMs) {
      if (typeof document !== "undefined") this.#wake();
      return;
    }
    const { heardAt } = this;
    const isReached = await isServerReached(ws.url, WsHeartbeat.wakeAnswerMs, ws.url);
    if (this.#ws !== ws || this.#heardAt !== heardAt) return;
    if (!isReached || this.#isPatient || this.#sentSize > longFrames) return this.#beat();
    this.#isPatient = true;
    this.#giveUp(ws);
  }

  //? A phone that slept or changed networks comes back to a socket still "open", so it is asked at once and waited for
  //? briefly, or everything live on the screen would stand still until the silence limit.
  readonly #wake = () => {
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
