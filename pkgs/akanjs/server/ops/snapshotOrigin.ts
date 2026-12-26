import { Database } from "bun:sqlite";
import { getEnv } from "../../base/baseEnv";
import { errorMessageOf } from "../../common/errorMessageOf";
import { migrationChangeTable, migrationRunTable } from "../../service/predefinedAdaptor/sql/migrationTableNames";
import type { UncarriedMigration } from "../migration/migrationRunner";
import { type NamedRun, UncarriedRuns } from "../migration/uncarriedRuns";
import type { AppBuildInfo } from "./appInfo";
import { SnapshotRestoreError } from "./snapshotRestoreError";
import type { SnapshotManifest } from "./snapshotTypes";

export interface ReadingRelease {
  build: AppBuildInfo;
  /** The ids of its migrations. Asked only for a snapshot that has some, as it imports the app's server. */
  carried: () => Promise<string[]>;
}

export class SnapshotOrigin {
  static line({ appName, environment, buildId, akanVersion, createdAt }: SnapshotManifest) {
    const own = getEnv();
    const isOwn = own.appName === appName && own.environment === environment;
    const release = `build ${buildId ?? "unknown"} (akanjs ${akanVersion ?? "unknown"})`;
    return `from ${appName}, ${environment}, ${release}, made ${UncarriedRuns.utc(createdAt)}${isOwn ? "" : `. This app is ${own.appName}, ${own.environment}`}`;
  }

  /**
   * Refuses data in the shape of a newer release, which this one would read as empty, and answers what else to tell.
   * A migration without a script here is no proof of one, as an app deletes the scripts every environment has applied:
   * one that ran after this release was built is.
   */
  static async check(file: string, { build, carried }: ReadingRelease, { allowNewer }: { allowNewer: boolean }) {
    const applied = await SnapshotOrigin.#appliedTo(file);
    if (!applied.length) return [];
    let own: ReadonlySet<string>;
    try {
      own = new Set(await carried());
    } catch (error) {
      return [
        `which migrations this release carries could not be read (${errorMessageOf(error)}): compare with ops migrate list`,
      ];
    }
    const uncarried = applied.filter(({ id }) => !own.has(id));
    const { builtAt } = build;
    const [newest, ...before] = builtAt ? uncarried.filter((run) => run.startedAt > Date.parse(builtAt)) : [];
    if (builtAt && newest && !allowNewer)
      throw new SnapshotRestoreError(
        "newerRelease",
        `the backup is of a newer release: ${newest.id}${before.length ? ` and ${before.length} before it` : ""}, applied ${UncarriedRuns.utc(newest.startedAt)}${newest.buildId ? ` by build ${newest.buildId}` : ""}, came after this release was built (${UncarriedRuns.utc(builtAt)}), so it may read their rows as empty. Restore with the newer release, or pass --allow-newer and undo them with ops migrate rollback <id>, newest first`,
      );
    return UncarriedRuns.lines(uncarried);
  }

  //? Read by hand: the ledger brings the whole database adaptor, and `ops` runs beside a server short of memory.
  static async #appliedTo(file: string): Promise<UncarriedMigration[]> {
    const db = new Database(file, { readonly: true });
    try {
      const table = db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(migrationRunTable);
      if (!table) return [];
      const runs = db.query(
        `SELECT "id", "migrationId", "kind", "status", "target", "buildId", "startedAt" FROM "${migrationRunTable}" ORDER BY "startedAt", "id"`,
      );
      return await UncarriedRuns.of(runs.all() as NamedRun[], new Set(), {
        isHeld: false,
        changesOf: async (runId) =>
          db.query(`SELECT "seq" FROM "${migrationChangeTable}" WHERE "runId" = ? LIMIT 1`).all(runId).length,
      });
    } finally {
      db.close();
    }
  }
}
