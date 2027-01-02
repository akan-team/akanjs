import { Backoff, type Logger } from "akanjs/common";
import type { WsClientReconnectOptions } from "./wsClientOptions";

/** The reconnect a dropped socket waits for: its backoff, the attempts in a row, and what cuts the wait short. */
export class WsReconnect {
  #timer: ReturnType<typeof setTimeout> | null = null;
  #attempts = 0;

  constructor(
    private readonly logger: Logger,
    private readonly retry: () => void,
  ) {}

  get pending() {
    return this.#timer !== null;
  }

  restartCount() {
    this.#attempts = 0;
  }

  /** `false` once the client is to stay closed: reconnect is off, or the attempts ran out. */
  schedule(url: string, reconnect: WsClientReconnectOptions | false | undefined) {
    this.#attempts += 1;
    if (reconnect === false || this.#attempts > (reconnect?.maxAttempts ?? Number.POSITIVE_INFINITY)) {
      this.logger.warn(`WebSocket to ${url} gave up after ${this.#attempts - 1} attempt(s)`);
      return false;
    }
    const interval = Backoff.delay(this.#attempts, reconnect || undefined);
    this.logger.debug(`WebSocket reconnecting in ${interval}ms (attempt ${this.#attempts})`);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.retry();
    }, interval);
    // A pending reconnect would otherwise hold a server-side runtime open past its last use.
    this.#timer.unref?.();
    this.#watchWake(true);
    return true;
  }

  cancel() {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#watchWake(false);
  }

  //? A tab back online or back in view would otherwise sit out the rest of a backoff that reaches 30 s.
  readonly #wake = () => {
    if (this.#timer && document.visibilityState !== "hidden") this.retry();
  };

  //? Adding a listener already added, or removing one never added, is a no-op the DOM defines.
  #watchWake(watch: boolean) {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    if (watch) {
      window.addEventListener("online", this.#wake);
      document.addEventListener("visibilitychange", this.#wake);
    } else {
      window.removeEventListener("online", this.#wake);
      document.removeEventListener("visibilitychange", this.#wake);
    }
  }
}
