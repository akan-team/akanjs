import { rm } from "node:fs/promises";
import type { Logger } from "akanjs/common";

interface WakeTarget {
  name: string;
  mount: string;
  tenant: string | null;
  filePath: string;
  start: (lingerMs: number) => Promise<() => void>;
  //* The wake time the running app names now; `undefined` when it is not up or does not say.
  ask: () => Promise<number | null | undefined>;
  retryInMs: () => number;
}

export class HostedAppWake {
  static readonly file = /^akan-hosted-[0-9a-f]+\.wake$/;
  static readonly graceMs = 1_500;
  static readonly lingerMs = 5_000;
  static readonly retries = 5;
  //? A longer `setTimeout` fires at once.
  static readonly maxTimerMs = 2_147_483_647;
  static readonly maxLeadMs = 30_000;
  static readonly refreshMs = 1_000;
  static readonly heldRefreshMs = 60_000;
  static readonly minBackoffMs = 1_000;
  static readonly maxBackoffMs = 60_000;

  readonly #target: WakeTarget;
  readonly #logger: Logger;
  #at: number | null = null;
  #known: number | null = null;
  #startMs = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #closed = false;
  #saved: Promise<unknown> = Promise.resolve();
  #recorded: number | null | undefined;
  #backoffMs = HostedAppWake.minBackoffMs;
  #refresh: { timer: ReturnType<typeof setTimeout>; dueAt: number } | null = null;
  #held: { timer: ReturnType<typeof setTimeout>; release: () => void } | null = null;

  constructor(target: WakeTarget, logger: Logger) {
    this.#target = target;
    this.#logger = logger;
  }

  get at(): number | null {
    return this.#at;
  }

  //* The last wake time the running app reported: what a stop falls back on when the app no longer answers.
  get known(): number | null {
    return this.#known;
  }

  //? How long before the wake time the app is started, so its scheduler is up when the job is due. A host that has
  //? not started the app yet allows the most: a tick missed by a second is a day's job skipped.
  get leadMs(): number {
    if (!this.#startMs) return HostedAppWake.maxLeadMs;
    return Math.min(Math.max(this.#startMs * 2 + 1_000, 2_000), HostedAppWake.maxLeadMs);
  }

  //* The writes so far, for a host that exits right after its last one.
  get saved(): Promise<unknown> {
    return this.#saved;
  }

  //? Recorded while the app runs too: a host that is killed, or an app that exits at its own job, leaves no stop
  //? to ask it at, and the host that starts next reads this file.
  learn(at: number | null) {
    this.#known = at;
    this.#record(at);
  }

  //? The app exited on its own. It is started again for the time it last named; one already past leaves its next
  //? work unknown, so it is started once to name it. Each exit in a row waits twice as long: an app that exits as it
  //? starts would otherwise be started over and over.
  exited() {
    const known = this.#known;
    if (known === null) return;
    const soonest = Date.now() + this.#backoffMs + this.leadMs;
    this.#backoffMs = Math.min(this.#backoffMs * 2, HostedAppWake.maxBackoffMs);
    if (known <= Date.now()) this.#known = null;
    this.set(Math.max(known, soonest));
  }

  //? A running app takes on work the host was not told of: a request enqueues a delayed job, a socket's message
  //? books one. It is asked again shortly after its requests end, and now and then while a socket holds it open, so
  //? the record is current when the app or the host dies without a stop.
  refreshSoon(ms = HostedAppWake.refreshMs) {
    const dueAt = Date.now() + ms;
    if (this.#closed || (this.#refresh && this.#refresh.dueAt <= dueAt)) return;
    if (this.#refresh) clearTimeout(this.#refresh.timer);
    const timer = setTimeout(async () => {
      this.#refresh = null;
      const at = await this.#target.ask().catch(() => undefined);
      if (at !== undefined && !this.#closed) this.learn(at);
    }, ms);
    this.#refresh = { timer, dueAt };
  }

  //* The app stopped idle, in good order.
  rested(at: number | null) {
    this.#backoffMs = HostedAppWake.minBackoffMs;
    this.set(at);
  }

  //* The app is up: nothing is armed, and the recorded time stands until the app names its next.
  started(startMs: number) {
    this.#startMs = startMs;
    this.#recorded = undefined;
    this.#at = null;
    this.#disarm();
  }

  set(at: number | null) {
    this.#at = at;
    this.#record(at);
    this.#arm();
  }

  #record(at: number | null) {
    if (this.#recorded === at) return;
    this.#recorded = at;
    const { filePath, mount, tenant, name } = this.#target;
    const record = JSON.stringify({ mount, tenant, wakeAt: at, startMs: Math.round(this.#startMs) });
    //? One after another: a removal that lands after the write it preceded would drop the newer time.
    this.#saved = this.#saved
      .then(async () => void (await (at === null ? rm(filePath, { force: true }) : Bun.write(filePath, record))))
      .catch((error: unknown) =>
        this.#logger.warn(`Hosted app "${name}" could not record its wake time: ${String(error)}`),
      );
  }

  restore(at: number, startMs = 0) {
    if (this.#at !== null) return;
    if (!this.#startMs && startMs > 0) this.#startMs = startMs;
    this.#at = at;
    this.#arm();
  }

  close() {
    this.#closed = true;
    this.#disarm();
    if (this.#refresh) clearTimeout(this.#refresh.timer);
    this.#refresh = null;
    if (this.#held) clearTimeout(this.#held.timer);
    this.#held?.release();
    this.#held = null;
  }

  #disarm() {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #arm() {
    this.#disarm();
    if (this.#at === null || this.#closed) return;
    const delayMs = this.#at - this.leadMs - Date.now();
    this.#timer = setTimeout(
      () => (delayMs > HostedAppWake.maxTimerMs ? this.#arm() : void this.#wake()),
      Math.min(Math.max(delayMs, 0), HostedAppWake.maxTimerMs),
    );
  }

  async #wake(attempt = 0) {
    const at = this.#at;
    if (at === null || this.#closed) return;
    try {
      const release = await this.#target.start(HostedAppWake.lingerMs);
      if (this.#closed) return release();
      //? Held past the tick, by when the job holds the app itself (`ServerHold`).
      const timer = setTimeout(
        () => {
          this.#held = null;
          release();
        },
        Math.max(at - Date.now(), 0) + HostedAppWake.graceMs,
      );
      this.#held?.release();
      if (this.#held) clearTimeout(this.#held.timer);
      this.#held = { timer, release };
    } catch (error) {
      if (this.#closed) return;
      const reason = error instanceof Error ? error.message : String(error);
      if (attempt >= HostedAppWake.retries) {
        this.#logger.error(`Hosted app "${this.#target.name}" was not started for its scheduled work: ${reason}`);
        return;
      }
      this.#timer = setTimeout(() => void this.#wake(attempt + 1), this.#target.retryInMs());
    }
  }
}
