import { PostgresFailure } from "./postgresFailure";

type EndOf = () => AbortSignal | undefined;

interface Trial extends PromiseWithResolvers<void> {
  readonly startedAt: number;
}

/**
 * Whether Postgres can be reached, found out by one statement at a time. Once a connection has ended, the next statement
 * tries a new one and the others wait to hear; while Postgres refuses connections they are refused at once. Let through,
 * they would queue in the driver, which fails one per attempt, so an outage would be answered long after it ended.
 */
export class PostgresGate {
  static readonly #tryEveryMs = 250;
  //? Counted from the start of the trial: one that hangs, as at a host that drops packets, would else slow every caller.
  static readonly #heardWithinMs = 250;
  readonly #onTurn: (away: unknown, lastedMs: number) => void;
  #away: unknown = null;
  #awaySince = 0;
  #tryAt = 0;
  #doubted = false;
  #trial: Trial | null = null;

  constructor(onTurn: (away: unknown, lastedMs: number) => void = () => undefined) {
    this.#onTurn = onTurn;
  }

  get isDoubted() {
    return !!this.#away || this.#doubted;
  }

  /**
   * Lets the caller through: `null` when that is now. Throws while Postgres is away, at once or, when a trial has just
   * begun, once that fails, takes too long, or nobody waits for the caller any more, which `endOf` tells.
   */
  enter(endOf?: EndOf, since = performance.now()): Promise<void> | null {
    const trial = this.#trial;
    if (trial) return this.#again(this.#away ? this.#outcome(trial, since, endOf) : trial.promise, since, endOf);
    if (this.#away && performance.now() < this.#tryAt) throw PostgresFailure.of(this.#away);
    if (this.#away || this.#doubted) this.#trial = { ...Promise.withResolvers(), startedAt: performance.now() };
    return null;
  }

  /** A connection ended, so whether another can be made is not known. */
  doubt() {
    this.#doubted = true;
  }

  /** A connection took a statement. */
  reached() {
    if (this.#away || this.#doubted) this.#settle(null);
  }

  /** A statement failed before any connection took it. */
  missed(error: unknown) {
    if (PostgresFailure.isDiscarded(error)) return this.release();
    this.#tryAt = performance.now() + PostgresGate.#tryEveryMs;
    this.#settle(PostgresFailure.isAway(error) ? error : null);
  }

  #outcome(trial: Trial, since: number, endOf?: EndOf): Promise<void> {
    const refusal = PostgresFailure.of(this.#away);
    const leftMs = Math.min(trial.startedAt, since) + PostgresGate.#heardWithinMs - performance.now();
    const ended = leftMs > 0 ? endOf?.() : undefined;
    if (leftMs <= 0 || ended?.aborted) throw refusal;
    const { promise: refused, reject } = Promise.withResolvers<never>();
    const refuse = () => reject(refusal);
    const timer = setTimeout(refuse, leftMs);
    ended?.addEventListener("abort", refuse, { once: true });
    return Promise.race([trial.promise, refused]).finally(() => {
      clearTimeout(timer);
      ended?.removeEventListener("abort", refuse);
    });
  }

  async #again(heard: Promise<void>, since: number, endOf?: EndOf) {
    await heard;
    await this.enter(endOf, since);
  }

  #settle(away: unknown) {
    const hasTurned = !this.#away !== !away;
    this.#away = away;
    this.#doubted = false;
    this.release();
    if (!hasTurned) return;
    if (away) this.#awaySince = performance.now();
    this.#onTurn(away, performance.now() - this.#awaySince);
  }

  /** What was let through to find out will not. */
  release() {
    this.#trial?.resolve();
    this.#trial = null;
  }
}
