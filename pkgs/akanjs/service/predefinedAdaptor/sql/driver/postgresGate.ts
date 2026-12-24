import { PostgresFailure } from "./postgresFailure";

/**
 * Whether Postgres can be reached, found out by one statement at a time. Once a connection has ended, the next statement
 * tries a new one and the others wait to hear; while Postgres refuses connections they are refused at once. Let through,
 * they would queue in the driver, which fails one per attempt, so an outage would be answered long after it ended.
 */
export class PostgresGate {
  static readonly #tryEveryMs = 250;
  #away: unknown = null;
  #tryAt = 0;
  #doubted = false;
  #trial: PromiseWithResolvers<void> | null = null;

  /** Lets the caller through: `null` when that is now. Throws while Postgres is away. */
  enter(): Promise<void> | null {
    if (this.#away && (this.#trial || performance.now() < this.#tryAt)) throw PostgresFailure.of(this.#away);
    if (this.#trial) return this.#again(this.#trial.promise);
    if (this.#away || this.#doubted) this.#trial = Promise.withResolvers();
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

  async #again(trial: Promise<void>) {
    await trial;
    await this.enter();
  }

  #settle(away: unknown) {
    this.#away = away;
    this.#doubted = false;
    this.release();
  }

  /** What was let through to find out will not. */
  release() {
    this.#trial?.resolve();
    this.#trial = null;
  }
}
