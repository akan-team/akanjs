import type { MigrationRun } from "./migrationLedger";
import type { UncarriedMigration } from "./migrationRunner";
import { migrationStateOf, type MigrationStateOptions } from "./migrationStateOf";

export type NamedRun = Pick<
  MigrationRun,
  "id" | "migrationId" | "kind" | "status" | "target" | "buildId" | "startedAt"
>;

export class UncarriedRuns {
  /** Newest first, of runs that come oldest first. */
  static async of(runs: NamedRun[], carried: ReadonlySet<string>, options: MigrationStateOptions) {
    const others = runs.filter(({ migrationId }) => !carried.has(migrationId));
    const uncarried: UncarriedMigration[] = [];
    for (const [id, own] of Map.groupBy(others, ({ migrationId }) => migrationId)) {
      const { applied, partial } = await migrationStateOf(own, options);
      const run = applied ?? partial[0];
      if (!run) continue;
      const { id: runId, startedAt, buildId } = run;
      uncarried.push({ id, status: applied ? "applied" : "partial", runId, startedAt, buildId });
    }
    return uncarried.sort((a, b) => (a.id < b.id ? 1 : -1));
  }

  static lines(uncarried: UncarriedMigration[] = []) {
    if (!uncarried.length) return [];
    return [
      ...UncarriedRuns.#newestOf("Applied in part", uncarried, "partial"),
      ...UncarriedRuns.#newestOf("Applied", uncarried, "applied"),
      "If a newer release ran it, this one may read its rows as empty: rollback <id>, newest first, works without the file.",
      "If its file was deleted once every environment had applied it, leave it as it is.",
    ];
  }

  static utc(time: number | string) {
    return `${new Date(time).toISOString().slice(0, 16).replace("T", " ")} UTC`;
  }

  static #newestOf(said: string, uncarried: UncarriedMigration[], status: UncarriedMigration["status"]) {
    const [newest, ...before] = uncarried.filter((migration) => migration.status === status);
    if (!newest) return [];
    const build = newest.buildId ? `, build ${newest.buildId}` : "";
    const others = before.length ? ` and ${before.length} before it` : "";
    return [
      `${said} here and not in this release: ${newest.id} (${UncarriedRuns.utc(newest.startedAt)}${build})${others}.`,
    ];
  }
}
