import { readdir } from "node:fs/promises";
import { Logger } from "akanjs/common";
import type { ScheduleAdaptor } from "akanjs/service";
import { errorMessageOf } from "../../common/errorMessageOf";
import { replicaIdxOf } from "../../common/replicaIdx";
import { ErrorReporting } from "../../signal/errorReporting";
import { ChildProcess } from "../lifecycle/childProcess";
import { SelfExec } from "../selfExec";
import { BackupError } from "./backupError";
import { BackupId } from "./backupId";
import { BackupPlan } from "./backupPlan";
import { type BackupReport, BackupRun } from "./backupRun";
import { SnapshotKey } from "./snapshotKey";
import type { SnapshotSources } from "./snapshotTypes";
import { SqliteFiles } from "./sqliteFiles";
import { SqliteSnapshot } from "./sqliteSnapshot";
import { type UploadFolders, UploadList } from "./uploadList";

export interface BackupScheduleOptions {
  scheduler: ScheduleAdaptor;
  getAdaptor: (refName: string) => unknown;
  /** What runs `ops …`; the app's own `main.js` unless a test names another. */
  command?: (...args: string[]) => string[];
}

//* Each backup runs as `main.js ops backup` in a process of its own: the copy is one long synchronous statement.
export class BackupSchedule {
  static readonly jobKey = "akan:backup";
  static readonly #missedKey = "akan:backup:missed";
  static readonly #missedEveryMs = 60 * 60_000;
  static readonly #graceMs = 10 * 60_000;
  static readonly #limitMs = 6 * 60 * 60_000;
  static readonly #killAfterMs = 1_000;

  readonly #logger = new Logger("Backup");
  readonly #scheduler: ScheduleAdaptor;
  readonly #command: (...args: string[]) => string[];
  readonly #sources: SnapshotSources;
  readonly #uploads: UploadFolders;
  readonly #plan: BackupPlan;
  readonly #schedule: string;
  #child: Bun.Subprocess | null = null;
  #isStopping = false;

  private constructor(
    { scheduler, getAdaptor, command = BackupSchedule.#mainCommand() }: BackupScheduleOptions,
    sources: SnapshotSources,
    plan: BackupPlan,
    schedule: string,
  ) {
    this.#scheduler = scheduler;
    this.#command = command;
    this.#sources = sources;
    this.#uploads = UploadList.ofServer(getAdaptor);
    this.#plan = plan;
    this.#schedule = schedule;
  }

  /** `null`, and a line in the log, when the settings cannot work: the app serves on without backups. */
  static async prepare(options: BackupScheduleOptions): Promise<BackupSchedule | null> {
    const logger = new Logger("Backup");
    //? Every replica holds the schedule, and one of them speaks for it.
    const speaks = (replicaIdxOf(process.env.AKAN_REPLICA_IDX) ?? 0) === 0;
    try {
      const due = BackupPlan.scheduleOf();
      if (!due) return null;
      const sources = SqliteFiles.ofServer(options.getAdaptor);
      const plan = await BackupPlan.fromEnv(sources);
      await SnapshotKey.encryptor(false, (message) => {
        if (speaks) logger.warn(message);
      });
      if (speaks) {
        const kept = Number.isFinite(plan.keep) ? `the newest ${plan.keep} stay` : "none is removed";
        logger.info(`Backups go to ${plan.place} at "${due.schedule}", next ${due.next.toISOString()}; ${kept}`);
        if (await plan.isBesideDatabase(sources))
          logger.warn(
            "The backups are on the disk of the database, and go when it goes: name another AKAN_BACKUP_TARGET",
          );
      }
      return new BackupSchedule(options, sources, plan, due.schedule);
    } catch (error) {
      if (speaks) logger.error(`No backup will run: ${errorMessageOf(error)}`);
      return null;
    }
  }

  register() {
    const scheduler = this.#scheduler;
    scheduler.registerCron(BackupSchedule.jobKey, this.#schedule, async () => {
      await this.run();
    });
    scheduler.registerInterval(BackupSchedule.#missedKey, BackupSchedule.#missedEveryMs, async () => {
      if (await this.isMissed()) await this.run();
    });
    scheduler.registerDestroy(BackupSchedule.jobKey, async () => await this.#stop());
  }

  async run(): Promise<BackupReport | null> {
    if (this.#child || this.#isStopping) return null;
    const child = this.#spawn();
    this.#child = child;
    const disarm = ChildProcess.killAfter(child, BackupSchedule.#limitMs);
    try {
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      if (this.#isStopping && code !== 0) return null;
      if (code !== 0) throw new BackupError("runFailed", BackupSchedule.#reasonOf(stderr, child));
      const report = JSON.parse(stdout.trim().split("\n").at(-1) ?? "") as BackupReport;
      this.#logger.info(BackupRun.described(report));
      for (const warning of report.warnings) this.#logger.warn(warning);
      return report;
    } catch (error) {
      this.#logger.error(`The backup failed: ${errorMessageOf(error)}`);
      ErrorReporting.report(error, { source: "server", endpoint: `internal:${BackupSchedule.jobKey}` });
      return null;
    } finally {
      disarm();
      this.#child = null;
    }
  }

  //* A server that was off at a tick, or stopped in the middle of its backup, makes up for it.
  async isMissed(now = new Date()): Promise<boolean> {
    const { place } = this.#plan.local;
    await SqliteSnapshot.sweep(place);
    const isUnderWay = (await readdir(place).catch(() => [])).some((name) =>
      name.startsWith(SqliteSnapshot.stagingPrefix),
    );
    if (isUnderWay) return false;
    const newest = (await this.#plan.local.ids()).at(-1);
    const last = newest ? BackupId.timeOf(newest) : null;
    if (!last) return true;
    const next = Bun.cron.parse(this.#schedule, last);
    return !!next && next.getTime() + BackupSchedule.#graceMs < now.getTime();
  }

  //* What the copy left behind is not encrypted yet, so it goes at once and not with the next backup.
  async #stop() {
    this.#isStopping = true;
    const child = this.#child;
    if (!child) return;
    this.#logger.warn("The server stops in the middle of a backup, which is dropped; the next start makes up for it");
    await ChildProcess.stop(child, { killAfterMs: BackupSchedule.#killAfterMs });
    await SqliteSnapshot.sweep(this.#plan.local.place);
  }

  #spawn() {
    const { main } = this.#sources;
    const { public: open, private: closed } = this.#uploads;
    const args = ["ops", "backup", "--json", "--db", main, "--uploads-dir", open, "--private-uploads-dir", closed];
    return Bun.spawn(this.#command(...args), {
      env: SelfExec.env(BackupPlan.withoutForeignTokens(process.env)),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
  }

  static #reasonOf(stderr: string, child: Bun.Subprocess) {
    const last = stderr
      .trim()
      .split("\n")
      .at(-1)
      ?.replace(/^ops backup: /, "");
    if (child.signalCode) return `its process ended on ${child.signalCode}${last ? `: ${last}` : ""}`;
    return last || `its process exited with ${child.exitCode}`;
  }

  //? A replica runs as `bun -e`, and a hosted app may be its `server.js` alone, which would start a second server
  //? instead of an `ops` command: only `AkanApp` knows the `main.js` that takes one.
  static #mainCommand() {
    const main = process.env.AKAN_MAIN_FILE;
    if (!main) throw new BackupError("invalidConfig", "this server was not started by its main.js, which makes them");
    return (...args: string[]) => SelfExec.command(main, ...args);
  }
}
