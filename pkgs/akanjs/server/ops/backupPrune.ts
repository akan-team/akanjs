import { errorMessageOf } from "../../common/errorMessageOf";
import { BackupId } from "./backupId";
import type { BackupLedger, LedgerState } from "./backupLedger";
import type { BackupState, BackupTarget } from "./backupTarget";

export interface PruneReport {
  /** Whole ones that were too many. */
  removed: string[];
  /** What a run of this server left that broke off. */
  cleared: string[];
  warnings: string[];
}

//* Removes only what the ledger says this server made, and only what is known to be whole and too old, or known to be
//* broken off. What it cannot tell stays, and is named.
export class BackupPrune {
  static readonly #dayMs = 24 * 60 * 60_000;
  readonly #target: BackupTarget;
  readonly #ledger: BackupLedger;

  constructor(target: BackupTarget, ledger: BackupLedger) {
    this.#target = target;
    this.#ledger = ledger;
  }

  /** Only after `id` was proven good at that very place. A newer one, of a run beside this, is not this run's to count. */
  async after(id: string, keep: number): Promise<PruneReport> {
    const report: PruneReport = { removed: [], cleared: [], warnings: [] };
    if (!Number.isFinite(keep)) return report;
    const { place } = this.#target;
    try {
      const [states, noted] = [await this.#target.states(), await this.#ledger.copies(place)];
      const foreign = [...states.keys()].filter((other) => !noted.has(other));
      if (foreign.length) {
        await this.#ledger.leave();
        report.warnings.push(
          `${place} also holds backups this server knows nothing of (${foreign.length}, such as ${foreign.sort().at(-1)}): another server runs on a copy of this database's folder, or the folder itself was brought back from a copy. None was removed, and the next backup goes to a folder of its own`,
        );
        return report;
      }
      const older = BackupId.sorted(states.keys()).filter((other) => other < id);
      const whole = older.filter((other) => BackupPrune.#isWhole(states.get(other), noted.get(other)));
      for (const other of whole) if (noted.get(other) === "begun") await this.#ledger.note(place, other, "whole");
      for (const other of whole.slice(0, Math.max(0, whole.length - keep + 1)))
        await this.#remove(other, report.removed);
      for (const other of older.filter((other) =>
        BackupPrune.#isLeftover(states.get(other), noted.get(other), other, id),
      ))
        await this.#remove(other, report.cleared);
      const unsure = older.filter((other) => BackupPrune.#isUnsure(states.get(other), noted.get(other)));
      if (unsure.length)
        report.warnings.push(
          `whether these are whole could not be read, so they stay at ${place} and do not count: ${unsure.join(", ")}`,
        );
    } catch (error) {
      report.warnings.push(`the backup is safe, but older ones were not removed: ${errorMessageOf(error)}`);
    }
    return report;
  }

  async #remove(id: string, done: string[]) {
    const { place } = this.#target;
    await this.#ledger.note(place, id, "removing");
    await this.#target.remove(id);
    await this.#ledger.note(place, id, "gone");
    done.push(id);
  }

  //? One noted as begun was stored, manifest last, by a run that was killed before it could say so.
  static #isWhole(state?: BackupState, noted?: LedgerState) {
    return state === "whole" && (noted === "whole" || noted === "begun");
  }

  //? A run ends after six hours at the latest, so one begun a day before is not under way any more.
  static #isLeftover(state: BackupState | undefined, noted: LedgerState | undefined, id: string, now: string) {
    if (noted === "removing" || noted === "gone") return true;
    const age = (BackupId.timeOf(now)?.getTime() ?? 0) - (BackupId.timeOf(id)?.getTime() ?? 0);
    return noted === "begun" && state === "unfinished" && age > BackupPrune.#dayMs;
  }

  //? One that was whole and lost its manifest may be a network folder that hiccups.
  static #isUnsure(state?: BackupState, noted?: LedgerState) {
    return (
      (state === "unknown" && noted !== "removing" && noted !== "gone") || (state === "unfinished" && noted === "whole")
    );
  }
}
