import type { AsyncLocalStorage } from "node:async_hooks";
import type { PromiseOrObject } from "akanjs/base";
import { OutlivingWork } from "../../outlivingWork";
import type { PostgresLine } from "./driver/postgresLine";
import type { PostgresWaves } from "./driver/postgresWaves";
import type { HeldWrites } from "./HeldWrites";
import { TransactionUndoneError } from "./TransactionUndoneError";
import type { AfterCommitOptions } from "./types";

export interface TransactionContext {
  afterCommit: (() => PromiseOrObject<void>)[];
  /** The callbacks queued to run ahead of `afterCommit`. */
  first?: (() => PromiseOrObject<void>)[];
  closed?: boolean;
  /** Why it ended with its connection, before the work in it was done. */
  failure?: unknown;
  /** Set once nothing of it will be stored, with what undid it: work of it that still runs is refused with that. */
  undone?: { readonly error: unknown };
  /** Of Postgres: the connection it runs on. */
  line?: PostgresLine;
  /** Of Postgres: the turn of each statement on that connection. */
  waves?: PostgresWaves;
  held?: HeldWrites;
  /** Of the context a held write runs in: the transaction's own. */
  root?: TransactionContext;
}

export class TransactionScope {
  //? A task the transaction started without awaiting keeps its async context past the commit: it must not join the
  //? finished transaction, queue onto callbacks that already ran, or reuse the connection Postgres gave back.
  static live<T extends TransactionContext>(storage: AsyncLocalStorage<T>) {
    const context = TransactionScope.of(storage);
    TransactionScope.assertStands(context);
    return context && !context.closed ? context : undefined;
  }

  static of<T extends TransactionContext>(storage: AsyncLocalStorage<T>) {
    const context = storage.getStore();
    if (!context) return undefined;
    const isUndone = !!(context.failure || context.undone);
    if (isUndone || context.closed) return OutlivingWork.goesOnPast({ isUndone }) ? undefined : context;
    OutlivingWork.join();
    return context;
  }

  //? What is left of the work must not go on outside it: half of it would be stored.
  static assertStands(context: Pick<TransactionContext, "failure" | "undone"> | undefined) {
    if (context?.failure) throw context.failure;
    if (context?.undone) throw TransactionUndoneError.by(context.undone.error);
  }

  static queue(context: TransactionContext, fn: () => PromiseOrObject<void>, { first = false }: AfterCommitOptions) {
    context.first ??= [];
    (first ? context.first : context.afterCommit).push(fn);
  }

  //? One post-save hook that throws must not skip the callbacks after it; its error still reaches the caller, as it
  //? does for a save outside a transaction.
  static async runAfterCommit(context: TransactionContext) {
    let failure: { error: unknown } | null = null;
    for (const hooks of [context.first ?? [], context.afterCommit])
      for (const hook of hooks) {
        try {
          await hook();
        } catch (error) {
          failure ??= { error };
        }
      }
    if (failure) throw failure.error;
  }
}
