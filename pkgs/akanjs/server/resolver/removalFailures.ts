import { type Logger, toError } from "akanjs/common";

/** Lets a removal go on past what fails in it: the first error is thrown at the end, the others are logged. */
export class RemovalFailures {
  readonly #logger: Logger;
  readonly #isInTransaction: boolean;
  #first: { error: unknown } | null = null;

  constructor(logger: Logger, isInTransaction: boolean) {
    this.#logger = logger;
    this.#isInTransaction = isInTransaction;
  }

  async attempt(what: string, work: () => Promise<unknown>) {
    try {
      await work();
    } catch (error) {
      //? Postgres refuses every statement after a failed one there, and the rollback brings the rows back anyway.
      if (this.#isInTransaction) throw error;
      if (this.#first) this.#logger.error(`Removing ${what} failed as well: ${toError(error).message}`);
      else this.#first = { error };
    }
  }

  throwFirst() {
    if (this.#first) throw this.#first.error;
  }
}
