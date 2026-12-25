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
import { BackupLedger } from "./backupLedger";
import { BackupPlan } from "./backupPlan";
import { type BackupReport, BackupRun } from "./backupRun";
import { BackupUploads, type BackupUploadsReport } from "./backupUploads";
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
  #plan: BackupPlan;
  readonly #schedule: string;
  #child: Bun.Subprocess | null = null;
  /** What the backup under way has brought to safety. */
  #safe: BackupReport | null = null;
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
      if (BackupPlan.isTrial()) {
        if (speaks) logger.info("No backup is scheduled, as AKAN_PREVIEW is set");
        return null;
      }
      const sources = SqliteFiles.ofServer(options.getAdaptor);
      const plan = await BackupPlan.fromEnv(sources);
      for (const left of plan.ledger.left) logger.warn(BackupLedger.tellLeft(left));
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
    this.#safe = null;
    const disarm = ChildProcess.killAfter(child, BackupSchedule.#limitMs);
    try {
      const [safe, stderr, code] = await Promise.all([
        this.#hear(child.stdout),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      if (this.#isStopping) return safe;
      const reason = BackupSchedule.#reasonOf(stderr, child);
      if (!safe) throw new BackupError("runFailed", reason);
      if (code !== 0) this.#logger.warn(`${safe.id} has no list of the uploads: ${reason}`);
      return safe;
    } catch (error) {
      this.#logger.error(`The backup failed: ${errorMessageOf(error)}`);
      ErrorReporting.report(error, { source: "server", endpoint: `internal:${BackupSchedule.jobKey}` });
      return null;
    } finally {
      disarm();
      this.#child = null;
    }
  }

  //* One line once the database is safe, and one more when the uploads are listed.
  async #hear(stdout: ReadableStream<Uint8Array>) {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of stdout) {
      const lines = `${rest}${decoder.decode(chunk, { stream: true })}`.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) if (line.startsWith("{")) this.#told(line);
    }
    return this.#safe;
  }

  #told(line: string) {
    let report: BackupReport | BackupUploadsReport;
    try {
      report = JSON.parse(line) as BackupReport | BackupUploadsReport;
    } catch {
      return;
    }
    if ("place" in report) {
      this.#safe = report;
      this.#logger.info(BackupRun.described(report));
      for (const warning of report.warnings) this.#logger.warn(warning);
    } else if ("listed" in report) {
      if (report.warning) this.#logger.warn(report.warning);
      else this.#logger.info(BackupUploads.described(report));
    }
  }

  //* A server that was off at a tick, or stopped in the middle of its backup, makes up for it.
  async isMissed(now = new Date()): Promise<boolean> {
    if (this.#child) return false;
    //? Read anew, as a backup may have begun another folder since; when that fails, the run itself says why.
    this.#plan = await BackupPlan.fromEnv(this.#sources).catch(() => this.#plan);
    const { local, ledger } = this.#plan;
    await SqliteSnapshot.sweep(local.place);
    const isUnderWay = (await readdir(local.place).catch(() => [])).some((name) =>
      name.startsWith(SqliteSnapshot.stagingPrefix),
    );
    if (isUnderWay) return false;
    const newest = await ledger.newest(local.place);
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
    this.#logger.warn(
      this.#safe
        ? "The server stops while the uploads are listed; the backup of the database is safe"
        : "The server stops in the middle of a backup, which is dropped; the next start makes up for it",
    );
    await ChildProcess.stop(child, { killAfterMs: BackupSchedule.#killAfterMs });
    const { local } = await BackupPlan.fromEnv(this.#sources).catch(() => this.#plan);
    await SqliteSnapshot.sweep(local.place);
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
