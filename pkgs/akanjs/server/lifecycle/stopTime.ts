import type { AkanIpcMessage } from "akanjs/service";

export type StopMessage = Extract<AkanIpcMessage, { type: "leaving" | "shutdown" }>;

/**
 * How a stopping server shares out the time it has: its own timeout, or what whoever stops it leaves it if that is
 * less. The work under way gets half of its own; the last third, 5 seconds at most, is kept for the cleanup.
 */
export class StopTime {
  static readonly #cleanupMs = 5_000;
  readonly #ownMs: () => number;
  #since = 0;
  #killAt = Number.POSITIVE_INFINITY;
  #cleanup = 0;
  #asked = false;

  constructor(ownMs: () => number) {
    this.#ownMs = ownMs;
  }

  begin() {
    this.#since = performance.now();
    this.#share();
  }

  /** Whether the message names a time; one from a parent of 4.0.0 does not. */
  told({ type, killAt }: StopMessage): boolean {
    if (typeof killAt !== "number" || !Number.isFinite(killAt)) return false;
    const at = performance.now() + killAt - Date.now();
    //? `leaving` names the earliest moment and the first `shutdown` the real one, beside which a later timer may run.
    this.#killAt = type === "shutdown" && !this.#asked ? at : Math.min(this.#killAt, at);
    this.#asked ||= type === "shutdown";
    this.#share();
    return true;
  }

  /** All the time there is, counted from `begin`. */
  get wholeMs() {
    return Math.round(Math.max(0, this.#endsAt - this.#since));
  }

  /** What is left for jobs, open requests and held work. */
  get workMs() {
    return StopTime.#until(Math.min(this.#since + this.#ownMs() / 2, this.#killAt - this.#cleanup));
  }

  /** What is left until the hosted apps are killed. */
  get hostedMs() {
    return StopTime.#until(this.#endsAt - this.#cleanup);
  }

  /** What is left until the cleanup is given up, so that this process still ends by itself. */
  get cleanupMs() {
    return Math.min(StopTime.#until(this.#since + this.#ownMs()), this.flushMs);
  }

  /** What is left for the last spans; the last log lines and the exit need the rest. */
  get flushMs() {
    return StopTime.#until(this.#killAt - this.#cleanup / 4);
  }

  get #endsAt() {
    return Math.min(this.#since + this.#ownMs(), this.#killAt);
  }

  //? Set once per word heard, not per look: a share taken anew from what is left would shrink as the work goes on.
  #share() {
    this.#cleanup = Math.min(StopTime.#cleanupMs, StopTime.#until(this.#endsAt) / 3);
  }

  static #until(at: number) {
    return Math.max(0, at - performance.now());
  }
}
