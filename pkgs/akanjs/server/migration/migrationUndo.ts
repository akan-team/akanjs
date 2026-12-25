import type { MigrationChange } from "./migrationChangeLog";
import { MigrationEdits } from "./migrationEdits";
import type { MigrationScope } from "./migrationScope";
import type { MigrationRevertOutcome } from "./migrationTable";

/** Undoes a page of a run's changes in one transaction: a transaction for each change is most of what one costs. */
export class MigrationUndo {
  readonly #scope: MigrationScope;
  readonly #ownsTransaction: boolean;

  /** `ownsTransaction`: each page commits by itself, as the run has no transaction around it. */
  constructor(scope: MigrationScope, { ownsTransaction }: { ownsTransaction: boolean }) {
    this.#scope = scope;
    this.#ownsTransaction = ownsTransaction;
  }

  /** Each change's outcome by its seq, or `null` when the page was taken back and is to be undone one by one. */
  async page(changes: MigrationChange[]): Promise<Map<number, MigrationRevertOutcome> | null> {
    try {
      return await this.#undo(changes);
    } catch (error) {
      //? Change by change, those before the one that fails stay undone, and that one says why.
      if (this.#ownsTransaction) return null;
      throw error;
    }
  }

  async #undo(changes: MigrationChange[]) {
    await this.#scope.beat();
    return await this.#scope.transaction(async () => {
      const outcomes = new Map<number, MigrationRevertOutcome>();
      for (const [table, own] of Map.groupBy(changes, (change) => change.table))
        for (const [seq, outcome] of await new MigrationEdits(table, this.#scope).undo(own)) outcomes.set(seq, outcome);
      return outcomes;
    });
  }
}
