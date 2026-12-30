import { type Logger, websocketHeartbeatContract } from "akanjs/common";

/** Tells a socket whose network went away from a quiet one, as `send()` on it succeeds either way. */
export class WsHeartbeat {
  static readonly wakeAnswerMs = 5_000;

  #ws: WebSocket | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #wakeTimer: ReturnType<typeof setTimeout> | null = null;
  #heardAt = 0;
  #askedAt = 0;

  constructor(
    private readonly logger: Logger,
    private readonly onSilent: (ws: WebSocket) => void,
  ) {}

  start(ws: WebSocket) {
    this.stop();
    this.#ws = ws;
    this.#heardAt = Date.now();
    this.#timer = setInterval(() => this.#beat(), websocketHeartbeatContract.intervalMs);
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
    this.#timer = null;
    this.#wakeTimer = null;
    if (typeof window === "undefined" || typeof document === "undefined") return;
    window.removeEventListener("online", this.#wake);
    document.removeEventListener("visibilitychange", this.#wake);
  }

  heard() {
    this.#heardAt = Date.now();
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

  #beat() {
    const ws = this.#ws;
    if (ws?.readyState !== WebSocket.OPEN) return;
    if (Date.now() - this.#heardAt > websocketHeartbeatContract.silenceMs) this.#giveUp(ws);
    else ws.send(JSON.stringify(websocketHeartbeatContract.makeRequest()));
  }

  //? A phone that slept or changed networks comes back to a socket still "open", so it is asked at once and waited for
  //? briefly, or everything live on the screen would stand still until the silence limit.
  readonly #wake = () => {
    if (document.visibilityState === "hidden" || this.#wakeTimer) return;
    const heardAt = this.#heardAt;
    if (Date.now() - heardAt < WsHeartbeat.wakeAnswerMs) return;
    this.#beat();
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
