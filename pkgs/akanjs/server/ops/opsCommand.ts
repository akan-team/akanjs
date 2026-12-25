import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { errorMessageOf } from "../../common/errorMessageOf";
import type { AkanServer } from "../akanServer";
import { MigrationCommand } from "../migration/migrationCommand";
import type { Migrations } from "../migration/migrations";
import { JobCommand } from "./jobCommand";
import { OpsCommandError } from "./opsCommandError";
import { SnapshotKey } from "./snapshotKey";
import { SnapshotRestore } from "./snapshotRestore";
import type { SnapshotSources } from "./snapshotTypes";
import { SqliteFiles } from "./sqliteFiles";
import { SqliteSnapshot } from "./sqliteSnapshot";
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
    "  bun main.js ops restore <manifest.json> [--identity <file>] [--db <file>] [--solid-db <file>] [--allow-plaintext] [--force]",
    "  bun main.js ops uploads <manifest.json> [--identity <file>]",
    "  bun main.js ops backup [--json]",
    "  bun main.js ops migrate [list|plan|apply|verify|rollback|check|indexes|prune-indexes] [<id>] [--param <name>=<value>]... [--expect <planHash>] [--items <n>] [--actor <id>] [--json]",
    JobCommand.usage,
  ].join("\n");

  static async run(argv: string[], host?: OpsHost): Promise<number> {
    const [command, ...rest] = argv;
    try {
      if (command === "snapshot") return await OpsCommand.#snapshot(rest);
      if (command === "restore") return await OpsCommand.#restore(rest);
      if (command === "uploads") return await OpsCommand.#uploads(rest);
      if (command === "backup") return await OpsCommand.#backup(rest);
      if (command === "migrate") return await OpsCommand.#migrate(rest, host);
      if (command === "jobs")
        return await JobCommand.run(async () => (await OpsCommand.#app(command, host)).server, rest);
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
    const sources = OpsCommand.#sources(values.db, values["solid-db"]);
    const capture = await SqliteSnapshot.capture({
      id: values.id ?? `snap-${new Date().toISOString().replace(/[:.]/g, "-")}`,
      dir: path.resolve(values.out ?? SqliteFiles.snapshotDir(sources)),
      sources,
      includeSolid: values["include-solid"],
      uploads: values.uploads ? OpsCommand.#uploadFolders(values) : null,
      encryptor: await OpsCommand.#encryptor("snapshot", values["allow-plaintext"]),
    });
    process.stdout.write(values.json ? `${JSON.stringify(capture)}\n` : `${JSON.stringify(capture, null, 2)}\n`);
    return 0;
  }

  static async #restore(argv: string[]) {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        identity: { type: "string" },
        db: { type: "string" },
        "solid-db": { type: "string" },
        ...OpsCommand.#folderOptions,
        "allow-plaintext": { type: "boolean", default: false },
        force: { type: "boolean", default: false },
      },
    });
    const manifestPath = positionals[0];
    if (!manifestPath)
      throw new OpsCommandError("manifestRequired", `a manifest path is required\n${OpsCommand.usage}`);
    const running = values.force ? null : await OpsCommand.#runningApp();
    if (running)
      throw new OpsCommandError(
        "appRunning",
        `${running} is answering on port ${process.env.PORT ?? "8282"}; stop it first (or pass --force if that is another app)`,
      );
    const decryptor = await OpsCommand.#decryptor(values.identity);
    const { manifest, restored } = await SnapshotRestore.run({
      manifestPath: path.resolve(manifestPath),
      sources: OpsCommand.#sources(values.db, values["solid-db"]),
      decryptor,
      allowPlaintext: values["allow-plaintext"],
    });
    for (const { role, target, preservedAs, moved } of restored) {
      process.stdout.write(`restored ${role} → ${target}${preservedAs ? ` (previous kept at ${preservedAs})` : ""}\n`);
      for (const { from, to } of moved) process.stdout.write(`moved ${from} → ${to}\n`);
    }
    const print = (line: string) => process.stdout.write(`${line}\n`);
    const folders = OpsCommand.#uploadFolders(values);
    //? The database is in its place by now, so a list that cannot be read is no failed restore.
    await UploadReport.print({ manifest, manifestPath, folders, decryptor, print }).catch((error: unknown) =>
      print(`uploads: their list could not be read: ${errorMessageOf(error)}`),
    );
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
    const isComplete = await UploadReport.print({
      manifest: await SnapshotRestore.manifestAt(path.resolve(manifestPath)),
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
    const [{ BackupPlan }, { BackupRun }] = await Promise.all([import("./backupPlan"), import("./backupRun")]);
    const sources = OpsCommand.#sources(values.db);
    const plan = await BackupPlan.fromEnv(sources);
    plan.assertAlone();
    const report = await BackupRun.run({
      plan,
      sources,
      uploads: OpsCommand.#uploadFolders(values),
      encryptor: await OpsCommand.#encryptor("backup", false),
    });
    process.stdout.write(values.json ? `${JSON.stringify(report)}\n` : `${BackupRun.described(report)}\n`);
    if (!values.json) for (const warning of report.warnings) process.stderr.write(`ops backup: ${warning}\n`);
    return 0;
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

  //* Named from its own `/_akan/app/info`, so an operator whose port another app holds sees which one at once.
  static async #runningApp() {
    const base = `http://127.0.0.1:${process.env.PORT ?? "8282"}`;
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
