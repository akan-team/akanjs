import { type Logger, toError } from "akanjs/common";
import type { DocumentDatabaseOwner, DocumentWriteListener } from "./types";

interface WriteListenersOptions {
  owner: Pick<DocumentDatabaseOwner, "afterCommit">;
  table: string;
  logger: Logger;
}

export class WriteListeners {
  readonly #listeners = new Set<DocumentWriteListener>();
  readonly #options: WriteListenersOptions;

  constructor(options: WriteListenersOptions) {
    this.#options = options;
  }

  add(listener: DocumentWriteListener) {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  async tell(written?: Parameters<DocumentWriteListener>[0]) {
    if (!this.#listeners.size) return;
    const { owner, table, logger } = this.#options;
    // Logged, never thrown: the row is stored by then, and a throw would fail the write and skip the other listeners.
    const notify = () => {
      for (const listener of this.#listeners) {
        try {
          listener(written);
        } catch (error) {
          const { message, stack } = toError(error);
          logger.error(`A write listener on ${table} failed:\n${stack ?? message}`);
        }
      }
    };
    await owner.afterCommit(notify, { first: true });
  }

  /** Tells of a write by query, whose rows nobody read, and hands back what it answered. */
  async after<Result>(result: Result) {
    await this.tell();
    return result;
  }
}
