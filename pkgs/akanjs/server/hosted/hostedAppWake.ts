import { rm } from "node:fs/promises";
import type { Logger } from "akanjs/common";

interface WakeTarget {
  name: string;
  mount: string;
  tenant: string | null;
  filePath: string;
  /** How long before the wake time the app is started, so its scheduler is up when the job is due. */
  leadMs: () => number;
  start: (lingerMs: number) => Promise<() => void>;
  retryInMs: () => number;
}

export class HostedAppWake {
  static readonly file = /^akan-hosted-[0-9a-f]+\.wake$/;
  static readonly graceMs = 1_500;
  static readonly lingerMs = 5_000;
  static readonly retries = 5;
  //? A longer `setTimeout` fires at once.
  static readonly maxTimerMs = 2_147_483_647;

  readonly #target: WakeTarget;
  readonly #logger: Logger;
  #at: number | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #closed = false;

  constructor(target: WakeTarget, logger: Logger) {
    this.#target = target;
    this.#logger = logger;
  }

  get at(): number | null {
    return this.#at;
  }

  set(at: number | null) {
    this.#at = at;
    const { filePath, mount, tenant, name } = this.#target;
    const record = JSON.stringify({ mount, tenant, wakeAt: at });
    const saved = at === null ? rm(filePath, { force: true }) : Bun.write(filePath, record);
    void saved.catch((error: unknown) =>
      this.#logger.warn(`Hosted app "${name}" could not record its wake time: ${String(error)}`),
    );
    this.#arm();
  }

  restore(at: number) {
    if (this.#at !== null) return;
    this.#at = at;
    this.#arm();
  }

  close() {
    this.#closed = true;
    this.#disarm();
  }

  #disarm() {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #arm() {
    this.#disarm();
    if (this.#at === null || this.#closed) return;
    const delayMs = this.#at - this.#target.leadMs() - Date.now();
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
      //? Held past the tick, by when the job holds the app itself (`ServerHold`).
      setTimeout(release, Math.max(at - Date.now(), 0) + HostedAppWake.graceMs);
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
