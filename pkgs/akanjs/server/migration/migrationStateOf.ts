import type { MigrationRun } from "./migrationLedger";

export interface MigrationStateOptions {
  /** `false` when no run holds the lock, so one still `running` was cut off. */
  isHeld: boolean;
  /** How many of its writes a run recorded. */
  changesOf: (runId: string) => Promise<number>;
}

/** What the runs of one migration, oldest first, amount to. */
export const migrationStateOf = async <Run extends Pick<MigrationRun, "id" | "kind" | "status" | "target">>(
  runs: Run[],
  { isHeld, changesOf }: MigrationStateOptions,
) => {
  const reverted = new Set(
    runs.filter((run) => run.kind === "rollback" && run.status === "done").map((run) => run.target),
  );
  const live = runs.filter((run) => run.kind === "apply" && !reverted.has(run.id)).reverse();
  const failed = live.filter((run) => run.status === "failed" || (run.status === "running" && !isHeld));
  const changed = await Promise.all(failed.map(async (run) => (await changesOf(run.id)) > 0));
  return {
    applied: live.find((run) => run.status === "done") ?? null,
    partial: failed.filter((_, idx) => changed[idx]),
  };
};
