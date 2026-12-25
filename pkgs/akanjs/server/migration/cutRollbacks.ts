import { type AkanSqlClient, MigrationTables } from "akanjs/service";
import type { MigrationChange } from "./migrationChangeLog";
import type { MigrationRun } from "./migrationLedger";
import type { MigrationRevertOutcome } from "./migrationTable";

/** What earlier rollbacks of one apply had done when each was cut short. */
export class CutRollbacks {
  /** In the checkpoint of a run that writes nothing but what it undoes, and names each change it undid in its log. */
  static readonly marker = { undone: "named" };
  /** Where a run without the marker got to: which of the changes from there up it undid is not known. */
  readonly from: number | null;
  /** Where the runs with it got to: a change from there up was undone or left for good. */
  readonly reached: number | null;
  /** Whether nothing but the walk itself wrote rows, so a change it undid is undone and needs no second look. */
  readonly isDefault: boolean;
  /** Whether a row that holds an earlier value was given it by an app, as no run put it back without naming it. */
  readonly isNamed: boolean;
  readonly #runIds: string[];

  constructor(runs: MigrationRun[], apply: MigrationRun, { isDefault }: { isDefault: boolean }) {
    const cut = runs.filter(
      ({ kind, target, status }) => kind === "rollback" && target === apply.id && status === "failed",
    );
    const { named = [], unnamed = [] } = Object.groupBy(cut, ({ checkpoint }) =>
      checkpoint?.undone === CutRollbacks.marker.undone ? "named" : "unnamed",
    );
    this.#runIds = cut.map(({ id }) => id);
    this.isDefault = isDefault;
    //? A custom rollback may visit the changes in any order, and put rows back by writes of its own.
    this.isNamed = isDefault && !unnamed.length;
    this.from = isDefault ? CutRollbacks.#lowest(unnamed) : null;
    this.reached = isDefault ? CutRollbacks.#lowest(named) : null;
  }

  static #lowest(runs: MigrationRun[]) {
    const seqs = runs.map(({ checkpoint }) => Number(checkpoint?.seq)).filter((seq) => Number.isInteger(seq));
    return seqs.length ? Math.min(...seqs) : null;
  }

  /** Those of `changes`, given newest first, that one of the runs undid. */
  async undone(connection: AkanSqlClient, changes: MigrationChange[]): Promise<Map<number, MigrationRevertOutcome>> {
    const [newest, oldest] = [changes[0], changes.at(-1)];
    if (!this.#runIds.length || !newest || !oldest) return new Map();
    const rows = await connection
      .prepare(
        `SELECT "seq" FROM "${MigrationTables.change}" WHERE "runId" IN (${this.#runIds.map(() => "?").join(", ")}) AND "seq" BETWEEN ? AND ?`,
      )
      .all<{ seq: number | string }>(...this.#runIds, -newest.seq, -oldest.seq);
    return new Map(rows.map(({ seq }) => [-Number(seq), "reverted"]));
  }
}
