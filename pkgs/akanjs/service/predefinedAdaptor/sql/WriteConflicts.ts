import { Logger } from "akanjs/common";
import { DatabaseUnavailableError } from "../../databaseUnavailableError";
import type { DocumentDatabaseOwner } from "./types";

/** Runs again what Postgres undid whole for a write that crossed it: a deadlock or a serialization failure. */
export class WriteConflicts {
  static readonly #logger = new Logger("WriteConflicts");
  static readonly #tries = 5;
  //? Of a random length, so that two that crossed do not meet again.
  static readonly #waitMs = 20;

  static async retried<T>(what: () => string, run: () => Promise<T>): Promise<T> {
    for (let tries = 1; ; tries++) {
      try {
        return await run();
      } catch (error) {
        if (tries === WriteConflicts.#tries || !DatabaseUnavailableError.is(error, "databaseConflict")) throw error;
        const why = error.cause instanceof Error ? error.cause.message : error.message;
        WriteConflicts.#logger.warn(`${what()} crossed another write and is sent again: ${why}`);
        await Bun.sleep(Math.random() * WriteConflicts.#waitMs * 2 ** tries);
      }
    }
  }

  /** Runs `write` as one transaction, if need be more than once: no code of the app may run in it. */
  static async together<T>(owner: DocumentDatabaseOwner, what: string, write: () => Promise<T>): Promise<T> {
    const run = async () => (owner.transaction ? await owner.transaction(write) : await write());
    //? A transaction this one joins is undone with it, so only who began that can run it again.
    return owner.transactionKey?.() ? await run() : await WriteConflicts.retried(() => what, run);
  }
}
