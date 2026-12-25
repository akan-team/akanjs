import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { getEnv } from "../../base/baseEnv";
import { errorMessageOf } from "../../common/errorMessageOf";
import { BackupError } from "./backupError";
import { BackupLedger } from "./backupLedger";
import type { BackupTarget } from "./backupTarget";
import { type BucketAddress, BucketTarget } from "./bucketTarget";
import { FolderTarget } from "./folderTarget";
import type { SnapshotSources } from "./snapshotTypes";
import { SqliteFiles } from "./sqliteFiles";

type Env = Record<string, string | undefined>;

export class BackupPlan {
  static readonly scheduleEnv = "AKAN_BACKUP_SCHEDULE";
  static readonly #defaultKeep = 7;
  static readonly #defaultMinutes = 10;
  //? Bun's S3 client sends either along with keys of our own, whose store would refuse them, or keep them.
  static readonly #foreignTokens = ["AWS_SESSION_TOKEN", "S3_SESSION_TOKEN"];

  private constructor(
    /** Beside the database: where each backup is made, and the newest stays when there is a target as well. */
    readonly local: FolderTarget,
    readonly target: BackupTarget | null,
    /** How many stay at the target; `Infinity` removes none, as for a key that may not delete. */
    readonly keep: number,
    readonly folder: string | null,
    readonly ledger: BackupLedger,
    readonly hashMinutes: number,
  ) {}

  static async fromEnv(sources: SnapshotSources, env: Env = process.env): Promise<BackupPlan> {
    const { appName, environment, databaseMode } = getEnv();
    if (databaseMode === "cluster" || !databaseMode)
      throw new BackupError(
        "unsupportedDatabaseMode",
        `backups are for the SQLite modes, and this app runs in "${databaseMode ?? "unknown"}": let pg_dump or the database's provider back it up`,
      );
    const keep = BackupPlan.#countOf(env, "AKAN_BACKUP_KEEP", BackupPlan.#defaultKeep, "backups to keep");
    const minutes = BackupPlan.#countOf(env, "AKAN_BACKUP_HASH_MINUTES", BackupPlan.#defaultMinutes, "minutes");
    const where = env.AKAN_BACKUP_TARGET?.trim();
    const bucket = where ? BackupPlan.#bucketOf(where, env) : null;
    const folder = where && !bucket ? await BackupPlan.#mounted(path.resolve(where)) : null;
    if (!existsSync(sources.main))
      throw new BackupError("invalidConfig", `there is no database at ${sources.main} to back up`);
    const ledger = await BackupLedger.open(sources.main);
    const scope = [appName, environment, env.AKAN_OPS_INSTANCE?.trim(), ledger.line]
      .filter(Boolean)
      .join("-")
      .replace(/[^\w.-]/g, "_");
    const local = new FolderTarget(path.join(SqliteFiles.snapshotDir(sources), "scheduled", scope));
    const target = bucket
      ? new BucketTarget(bucket, scope)
      : folder
        ? new FolderTarget(path.join(folder, scope))
        : null;
    return new BackupPlan(local, target, keep || Number.POSITIVE_INFINITY, folder, ledger, minutes);
  }

  static async #mounted(folder: string) {
    //? Made here, the folder of a disk that is not mounted would take the backups to the disk they are to survive.
    if (!(await stat(folder).catch(() => null))?.isDirectory())
      throw new BackupError(
        "invalidConfig",
        `AKAN_BACKUP_TARGET is no folder on this machine: make or mount ${folder}`,
      );
    return folder;
  }

  static scheduleOf(env: Env = process.env) {
    const schedule = env[BackupPlan.scheduleEnv]?.trim();
    if (!schedule) return null;
    let next: Date | null;
    try {
      next = Bun.cron.parse(schedule, new Date());
    } catch (error) {
      throw new BackupError(
        "invalidConfig",
        `${BackupPlan.scheduleEnv}="${schedule}" is no schedule: ${errorMessageOf(error)}`,
      );
    }
    if (!next) throw new BackupError("invalidConfig", `${BackupPlan.scheduleEnv}="${schedule}" never comes`);
    return { schedule, next };
  }

  /** A drill or a preview runs on another's settings, and its data is nobody's to keep. */
  static isTrial(env: Env = process.env) {
    return !["", "0", "false", "off", "no"].includes(env.AKAN_PREVIEW?.trim().toLowerCase() ?? "");
  }

  static withoutForeignTokens(env: Env): Env {
    return Object.fromEntries(Object.entries(env).filter(([name]) => !BackupPlan.#foreignTokens.includes(name)));
  }

  get place() {
    return (this.target ?? this.local).place;
  }

  //? `dev` is the same for two folders of one disk; a second disk mounted from the same machine still has its own.
  async isBesideDatabase({ main }: SnapshotSources) {
    if (this.target instanceof BucketTarget) return false;
    const folders = [this.folder ?? path.dirname(main), path.dirname(main)];
    const [target, database] = await Promise.all(folders.map((dir) => stat(dir).catch(() => null)));
    return !!target && target.dev === database?.dev;
  }

  static #countOf(env: Env, name: string, byDefault: number, what: string) {
    const raw = env[name]?.trim();
    if (!raw) return byDefault;
    if (!/^\d{1,6}$/.test(raw))
      throw new BackupError("invalidConfig", `${name}="${raw}" is no number of ${what}, such as ${byDefault}`);
    return Number(raw);
  }

  //? The next backup of the database must not wait for the files of this one.
  hashUntil(env: Env = process.env) {
    const now = Date.now();
    const next = BackupPlan.scheduleOf(env)?.next.getTime() ?? Number.POSITIVE_INFINITY;
    return now + Math.min(this.hashMinutes * 60_000, (next - now) / 2);
  }

  static #bucketOf(where: string, env: Env): BucketAddress | null {
    if (!/^[a-z][a-z\d+.-]+:\/\//i.test(where)) return null;
    const [, bucket = "", folders = ""] = /^s3:\/\/([a-z\d][a-z\d.-]*)(?:\/([\w./-]*))?$/i.exec(where) ?? [];
    const prefix = folders.split("/").filter(Boolean);
    //? Security: a target that is refused is not repeated, since it may be a URL with a key or a signature in it.
    if (!bucket || prefix.includes("..") || prefix.includes("."))
      throw new BackupError(
        "invalidConfig",
        "AKAN_BACKUP_TARGET takes a folder or s3://<bucket>/<prefix>, with the keys in AKAN_BACKUP_S3_ACCESS_KEY_ID and AKAN_BACKUP_S3_SECRET_ACCESS_KEY",
      );
    const read = (name: string) => env[`AKAN_BACKUP_S3_${name}`]?.trim() ?? "";
    const missing = ["ACCESS_KEY_ID", "SECRET_ACCESS_KEY"].filter((name) => !read(name));
    if (missing.length)
      throw new BackupError(
        "invalidConfig",
        `AKAN_BACKUP_TARGET is a bucket, which needs ${missing.map((name) => `AKAN_BACKUP_S3_${name}`).join(" and ")}`,
      );
    return {
      bucket,
      prefix: prefix.join("/"),
      endpoint: BackupPlan.#endpointOf(read("ENDPOINT"), read("REGION"), !!env.AKAN_BACKUP_RECIPIENT?.trim()),
      region: read("REGION") || "auto",
      accessKeyId: read("ACCESS_KEY_ID"),
      secretAccessKey: read("SECRET_ACCESS_KEY"),
    };
  }

  static #endpointOf(endpoint: string, region: string, isEncrypted: boolean) {
    if (!endpoint && !region)
      throw new BackupError(
        "invalidConfig",
        "AKAN_BACKUP_TARGET is a bucket, which needs AKAN_BACKUP_S3_ENDPOINT, or AKAN_BACKUP_S3_REGION for one at AWS",
      );
    if (!endpoint) return `https://s3.${region}.amazonaws.com`;
    const url = URL.canParse(endpoint) ? new URL(endpoint) : null;
    const isLoopback = !!url && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (url?.protocol !== "https:" && url?.protocol !== "http:")
      throw new BackupError("invalidConfig", "AKAN_BACKUP_S3_ENDPOINT takes the https URL of the bucket's service");
    if (url.protocol === "http:" && !isEncrypted && !isLoopback)
      throw new BackupError(
        "invalidConfig",
        "AKAN_BACKUP_S3_ENDPOINT is plain http, which would carry an unencrypted database: use https, or set AKAN_BACKUP_RECIPIENT",
      );
    return endpoint;
  }

  assertAlone(env: Env = process.env) {
    const foreign =
      this.target instanceof BucketTarget ? BackupPlan.#foreignTokens.find((name) => env[name]) : undefined;
    if (foreign)
      throw new BackupError(
        "invalidConfig",
        `${foreign} is set, which would go to the backup bucket as well: run this with \`env -u ${foreign}\``,
      );
  }
}
