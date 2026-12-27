import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { errorMessageOf } from "../../common/errorMessageOf";
import type { AkanServer } from "../akanServer";
import { ListenPort } from "../lifecycle/listenPort";
import { MigrationCommand } from "../migration/migrationCommand";
import type { Migrations } from "../migration/migrations";
import { AppInfo } from "./appInfo";
import { BackupLedger, type LeftBackups } from "./backupLedger";
import { jobUsage } from "./jobUsage";
import { OpsCommandError } from "./opsCommandError";
import { RestoreLeftovers } from "./restoreLeftovers";
import { SnapshotKey } from "./snapshotKey";
import { SnapshotOrigin } from "./snapshotOrigin";
import { SnapshotRestore } from "./snapshotRestore";
import { SnapshotRoom } from "./snapshotRoom";
import type { SnapshotSources } from "./snapshotTypes";
import { SqliteFiles } from "./sqliteFiles";
import { SqliteSnapshot } from "./sqliteSnapshot";
import { UploadIndex } from "./uploadIndex";
import { UploadList } from "./uploadList";
import { UploadReport } from "./uploadReport";

/** What `main.js` lends a command that needs the app itself: its server module, imported with a replica's env. */
export interface OpsHost {
  importServer(): Promise<{ server?: AkanServer; migrations?: Migrations }>;
}

// Rides `bun main.js ops …` because a production image carries no `akan` CLI; the container's env names the files.
export class OpsCommand {
  static readonly usage = [
    "Usage:",
    "  bun main.js ops snapshot [--id <id>] [--out <dir>] [--include-solid] [--uploads] [--db <file>] [--solid-db <file>] [--allow-plaintext] [--json]",
    "  bun main.js ops restore <manifest.json> [--identity <file>] [--db <file>] [--solid-db <file>] [--allow-plaintext] [--allow-newer] [--force]",
    "  bun main.js ops uploads <manifest.json> [--identity <file>]",
    "  bun main.js ops backup [--json]",
    "  bun main.js ops migrate [list|plan|apply|verify|rollback|check|indexes|prune-indexes] [<id>] [--param <name>=<value>]... [--expect <planHash>] [--items <n>] [--actor <id>] [--json]",
    jobUsage,
  ].join("\n");

  static async run(argv: string[], host?: OpsHost): Promise<number> {
    const [command, ...rest] = argv;
    try {
      if (command === "snapshot") return await OpsCommand.#snapshot(rest);
      if (command === "restore") return await OpsCommand.#restore(rest, host);
      if (command === "uploads") return await OpsCommand.#uploads(rest);
      if (command === "backup") return await OpsCommand.#backup(rest);
      if (command === "migrate") return await OpsCommand.#migrate(rest, host);
      if (command === "jobs") return await (await OpsCommand.#app(command, host)).server.runJobCommand(rest);
      process.stderr.write(`${OpsCommand.usage}\n`);
      return 2;
    } catch (error) {
      process.stderr.write(`ops ${command}: ${error instanceof Error ? error.message : String(error)}\n`);
      return 1;
    }
  }

  static async #snapshot(argv: string[]) {
    const { values } = parseArgs({
      args: argv,
      options: {
        id: { type: "string" },
        out: { type: "string" },
        db: { type: "string" },
        "solid-db": { type: "string" },
        "include-solid": { type: "boolean", default: false },
        uploads: { type: "boolean", default: false },
        ...OpsCommand.#folderOptions,
        "allow-plaintext": { type: "boolean", default: false },
        json: { type: "boolean", default: false },
      },
    });
    SqliteSnapshot.assertSqliteMode();
    const sources = OpsCommand.#sources(values.db, values["solid-db"]);
    const encryptor = await OpsCommand.#encryptor("snapshot", values["allow-plaintext"]);
    const out = path.resolve(values.out ?? SqliteFiles.snapshotDir(sources));
    const copied = { main: sources.main, solid: values["include-solid"] ? sources.solid : null };
    const capture = await SqliteSnapshot.capture({
      id: values.id ?? `snap-${new Date().toISOString().replace(/[:.]/g, "-")}`,
      dir: out,
      sources,
      includeSolid: values["include-solid"],
      encryptor,
    }).catch(async (error: unknown) => {
      throw await SnapshotRoom.told(error, out, copied);
    });
    const { dir, manifest } = capture;
    //? The database is whole by now, so a list that cannot be made is no lost snapshot.
    const written = values.uploads
      ? await UploadIndex.write({
          id: manifest.id,
          dir,
          main: sources.main,
          folders: OpsCommand.#uploadFolders(values),
          encryptor,
        }).catch(errorMessageOf)
      : null;
    const report = { ...capture, uploads: typeof written === "string" ? null : (written?.uploads ?? null) };
    process.stdout.write(values.json ? `${JSON.stringify(report)}\n` : `${JSON.stringify(report, null, 2)}\n`);
    if (typeof written !== "string") return 0;
    process.stderr.write(`ops snapshot: the database is copied, but its uploads are not listed: ${written}\n`);
    return 1;
  }

  static async #restore(argv: string[], host?: OpsHost) {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        identity: { type: "string" },
        db: { type: "string" },
        "solid-db": { type: "string" },
        ...OpsCommand.#folderOptions,
        "allow-plaintext": { type: "boolean", default: false },
        "allow-newer": { type: "boolean", default: false },
        force: { type: "boolean", default: false },
      },
    });
    const manifestPath = positionals[0];
    if (!manifestPath)
      throw new OpsCommandError("manifestRequired", `a manifest path is required\n${OpsCommand.usage}`);
    if (!values.db && SqliteFiles.modeOfData() === "cluster")
      throw new OpsCommandError(
        "unsupportedDatabaseMode",
        `a snapshot is a SQLite database, and this app keeps its data in Postgres ("cluster"), which a restore does not reach: use the tools of your Postgres, or name a file with --db`,
      );
    const running = values.force ? null : await OpsCommand.#runningApp();
    if (running)
      throw new OpsCommandError(
        "appRunning",
        `${running} is answering on port ${OpsCommand.#port()}; stop it first (or pass --force if that is another app)`,
      );
    const print = (line: string) => process.stdout.write(`${line}\n`);
    const decryptor = await OpsCommand.#decryptor(values.identity);
    const release = {
      build: AppInfo.build(),
      carried: async () => (await OpsCommand.#migratingApp(host)).migrations.entries.map(({ id }) => id),
    };
    const notes: string[] = [];
    const { manifest, restored, left } = await SnapshotRestore.run({
      manifestPath: path.resolve(manifestPath),
      sources: OpsCommand.#sources(values.db, values["solid-db"]),
      decryptor,
      allowPlaintext: values["allow-plaintext"],
      print,
      approve: async (origin, main) => {
        print(SnapshotOrigin.line(origin));
        if (main) notes.push(...(await SnapshotOrigin.check(main, release, { allowNewer: values["allow-newer"] })));
      },
    });
    for (const { role, target, preservedAs, moved } of restored) {
      print(`restored ${role} → ${target}${preservedAs ? ` (previous kept at ${preservedAs})` : ""}`);
      for (const { from, to } of moved) print(`moved ${from} → ${to}`);
      await RestoreLeftovers.printEarlier(target, print);
    }
    await OpsCommand.#printBackups(left, print);
    const folders = OpsCommand.#uploadFolders(values);
    //? The database is in its place by now, so a list that cannot be read is no failed restore.
    await UploadReport.print({ id: manifest.id, manifestPath, folders, decryptor, print }).catch((error: unknown) =>
      print(`uploads: their list could not be read: ${errorMessageOf(error)}`),
    );
    for (const note of notes) print(note);
    return 0;
  }

  static async #uploads(argv: string[]) {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { identity: { type: "string" }, ...OpsCommand.#folderOptions },
    });
    const manifestPath = positionals[0];
    if (!manifestPath)
      throw new OpsCommandError("manifestRequired", `a manifest path is required\n${OpsCommand.usage}`);
    const { id } = await SnapshotRestore.manifestAt(path.resolve(manifestPath));
    const isComplete = await UploadReport.print({
      id,
      manifestPath,
      folders: OpsCommand.#uploadFolders(values),
      decryptor: await OpsCommand.#decryptor(values.identity),
      full: true,
      print: (line) => process.stdout.write(`${line}\n`),
    });
    return isComplete ? 0 : 1;
  }

  static async #backup(argv: string[]) {
    const { values } = parseArgs({
      args: argv,
      options: {
        db: { type: "string" },
        ...OpsCommand.#folderOptions,
        json: { type: "boolean", default: false },
      },
    });
    const [{ BackupPlan }, { BackupRun }, { BackupUploads }] = await Promise.all([
      import("./backupPlan"),
      import("./backupRun"),
      import("./backupUploads"),
    ]);
    const sources = OpsCommand.#sources(values.db);
    const plan = await BackupPlan.fromEnv(sources);
    plan.assertAlone();
    const encryptor = await OpsCommand.#encryptor("backup", false);
    const say = (report: object, line: string, warnings: string[]) => {
      process.stdout.write(`${values.json ? JSON.stringify(report) : line}\n`);
      if (!values.json) for (const warning of warnings) process.stderr.write(`ops backup: ${warning}\n`);
    };
    const backup = await BackupRun.run({ plan, sources, encryptor });
    //? Told before the uploads are read: whoever waits for it, or stops it from here on, knows that the copy is safe.
    say(backup, BackupRun.described(backup), backup.warnings);
    const folders = OpsCommand.#uploadFolders(values);
    const uploads = await BackupUploads.run({ plan, main: sources.main, folders, encryptor, backup });
    say(uploads, BackupUploads.described(uploads), uploads.warning ? [uploads.warning] : []);
    return 0;
  }

  static async #printBackups(left: LeftBackups[] | string, print: (line: string) => void) {
    if (typeof left === "string")
      print(`backups: name this server with AKAN_OPS_INSTANCE, as it could not be told apart from before: ${left}`);
    else for (const each of left) print(`backups: ${BackupLedger.tellLeft(each)}`);
    const { BackupPlan } = await import("./backupPlan");
    if (process.env[BackupPlan.scheduleEnv]?.trim() && !BackupPlan.isTrial())
      print(
        "backups: AKAN_BACKUP_SCHEDULE is set, so this copy backs itself up once it runs; a drill sets AKAN_PREVIEW=1",
      );
  }

  static async #migrate(argv: string[], host?: OpsHost) {
    let app: { server: AkanServer; migrations: Migrations };
    try {
      app = await OpsCommand.#migratingApp(host);
    } catch (error) {
      //? A caller parsing the last line gets an answer from an image that cannot run migrations as well.
      return await MigrationCommand.print(MigrationCommand.failure(null, error), MigrationCommand.jsonOf(argv));
    }
    return await app.migrations.command(app.server, argv);
  }

  static async #migratingApp(host?: OpsHost) {
    const { server, migrations } = await OpsCommand.#app("migrate", host);
    if (!migrations)
      throw new OpsCommandError(
        "noMigrations",
        "this build lists no migrations; build it with an akan that writes the manifest",
      );
    return { server, migrations };
  }

  static readonly #folderOptions = {
    "uploads-dir": { type: "string" },
    "private-uploads-dir": { type: "string" },
  } as const;

  static #uploadFolders(values: { "uploads-dir"?: string; "private-uploads-dir"?: string }) {
    return UploadList.folders({ root: values["uploads-dir"], privateRoot: values["private-uploads-dir"] });
  }

  static async #app(command: string, host?: OpsHost) {
    if (!host)
      throw new OpsCommandError("notInMainJs", `${command} boots the app's server, so it runs through main.js`);
    const { server, migrations } = await host.importServer();
    if (!server?.start) throw new OpsCommandError("serverNotExported", "server.js must export server");
    return { server, migrations };
  }

  static #sources(db?: string, solidDb?: string): SnapshotSources {
    const fromEnv = SqliteFiles.fromEnv();
    return {
      main: db ? path.resolve(db) : fromEnv.main,
      solid: solidDb ? path.resolve(solidDb) : fromEnv.solid,
    };
  }

  static #port() {
    return ListenPort.of(process.env.PORT, ListenPort.standard);
  }

  //* Named from its own `/_akan/app/info`, so an operator whose port another app holds sees which one at once.
  static async #runningApp() {
    const base = `http://127.0.0.1:${OpsCommand.#port()}`;
    try {
      const health = await fetch(`${base}/_akan/app/health`, { signal: AbortSignal.timeout(1_000) });
      if (!health.ok) return null;
      const info = (await fetch(`${base}/_akan/app/info`, { signal: AbortSignal.timeout(1_000) })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null)) as { appName?: string; environment?: string } | null;
      return info?.appName ? `${info.appName}/${info.environment ?? "?"}` : "An app";
    } catch {
      return null;
    }
  }

  static async #encryptor(command: string, allowPlaintext: boolean) {
    return await SnapshotKey.encryptor(allowPlaintext, (message) =>
      process.stderr.write(`ops ${command}: ${message}\n`),
    );
  }

  static async #decryptor(identityFile = process.env.AKAN_BACKUP_IDENTITY_FILE) {
    if (!identityFile) return null;
    const { AgeEncryption } = await import("./ageEncryption");
    const identities = AgeEncryption.identitiesIn(await readFile(path.resolve(identityFile), "utf8"));
    if (!identities.length)
      throw new OpsCommandError(
        "noIdentity",
        `${identityFile} holds no AGE-SECRET-KEY-… line, as age-keygen writes it`,
      );
    return await AgeEncryption.decryptor(identities);
  }
}
