import type { CutRollbacks } from "./cutRollbacks";
import type { MigrationChange } from "./migrationChangeLog";
import { MigrationEdits } from "./migrationEdits";
import type { MigrationScope } from "./migrationScope";
import type { MigrationRevertOutcome } from "./migrationTable";

/** Undoes a page of a run's changes in one transaction: a transaction for each change is most of what one costs. */
export class MigrationUndo {
  readonly #scope: MigrationScope;
  readonly #cut: CutRollbacks;
  readonly #ownsTransaction: boolean;

  /** `ownsTransaction`: each page commits by itself, as the run has no transaction around it. */
  constructor(scope: MigrationScope, cut: CutRollbacks, { ownsTransaction }: { ownsTransaction: boolean }) {
    this.#scope = scope;
    this.#cut = cut;
    this.#ownsTransaction = ownsTransaction;
  }

  /** Each change's outcome by its seq, or `null` when the page was taken back and is to be undone one by one. */
  async page(changes: MigrationChange[]): Promise<Map<number, MigrationRevertOutcome> | null> {
    try {
      return await this.#undo(changes);
    } catch (error) {
      //? Change by change, those before the one that fails stay undone, and that one says why.
      if (this.#ownsTransaction && changes.length > 1) return null;
      throw error;
    }
  }

  async #undo(changes: MigrationChange[]) {
    await this.#scope.beat();
    return await this.#scope.transaction(async () => {
      const undone = await this.#cut.undone(this.#scope.connection(), changes);
      const outcomes = new Map(this.#cut.isDefault ? undone : []);
      const left = changes.filter(({ seq }) => !outcomes.has(seq));
      for (const [table, own] of Map.groupBy(left, (change) => change.table))
        for (const [seq, outcome] of await new MigrationEdits(table, this.#scope).undo(own, this.#cut))
          outcomes.set(seq, outcome);
      //* A script may have written the row again before it asks, so there the log speaks only for what is left as it is.
      for (const [seq, outcome] of undone) outcomes.set(seq, outcome);
      const last = changes.at(-1);
      if (last && last.seq < (this.#cut.reached ?? Number.POSITIVE_INFINITY))
        await this.#scope.reach("seq", String(last.seq));
      return outcomes;
    });
  }
}
