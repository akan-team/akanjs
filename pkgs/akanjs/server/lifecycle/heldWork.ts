import { AkanError } from "akanjs/base";
import { ServerHold } from "akanjs/service";
import type { AkanServer } from "../akanServer";
import type { DiLifecycle } from "../di/diLifecycle";
import type { ServerLogging } from "../logging/serverLogging";
import type { ServerListener } from "../routing/serverListener";
import { ListenerDrain } from "./listenerDrain";
import { type StopMessage, StopTime } from "./stopTime";

type HeldWorkOwner = Pick<AkanServer, "logger" | "shutdownTimeoutMs" | "status">;

/** What a stopping server still has to finish, and the time each part of it gets. */
export class HeldWork {
  readonly #owner: HeldWorkOwner;
  readonly #di: DiLifecycle;
  readonly #listener: ServerListener;
  readonly #logging: ServerLogging;
  readonly #time: StopTime;

  constructor(owner: HeldWorkOwner, di: DiLifecycle, listener: ServerListener, logging: ServerLogging) {
    this.#owner = owner;
    this.#di = di;
    this.#listener = listener;
    this.#logging = logging;
    this.#time = new StopTime(() => owner.shutdownTimeoutMs);
  }

  get flushMs() {
    return this.#time.flushMs;
  }

  begin() {
    this.#time.begin();
  }

  //? Ahead of the stop: until the parent asks for it, what it still answers may use up all the time a job could have.
  readonly stopTold = (message: StopMessage) => {
    if (!this.#time.told(message)) return;
    if (this.#owner.status === "running") this.#time.begin();
    if (this.#owner.status === "running" || this.#owner.status === "stopping") void this.#leave();
  };

  async settle() {
    const jobsSettled = this.#leave();
    await this.#listener.drain(
      Math.min(ListenerDrain.budgetOf(this.#owner.shutdownTimeoutMs), this.#time.workMs),
      () => this.#logging.stream?.following ?? 0,
    );
    this.#listener.close();
    await this.#listener.hosted?.stop(this.#time.hostedMs);
    if (!(await ServerHold.settled(this.#time.workMs)))
      this.#owner.logger.warn(`Stopping with work still held: ${ServerHold.reasons.join(", ")}`);
    await jobsSettled;
  }

  async cleanUp() {
    const cleaned = this.#di.destroyAll();
    const { wholeMs, cleanupMs } = this.#time;
    const late = Promise.withResolvers<never>();
    const timeout = setTimeout(
      () => late.reject(new AkanError("shutdownTimeout", `Shutdown timed out after ${wholeMs}ms`)),
      cleanupMs,
    );
    try {
      await Promise.race([cleaned, late.promise]);
    } finally {
      clearTimeout(timeout);
    }
  }

  //? Not left to `destroyAll`, which closes the database before the queue: neither depends on the other.
  #leave(): Promise<void> {
    this.#listener.hosted?.leaving(this.#time.hostedMs);
    return this.#di.settleJobs(this.#time.workMs);
  }
}
