import { Logger } from "akanjs/common";
import { type DatabaseAdaptor, DatabaseAdaptorRole } from "akanjs/service";
import { replicaIdxOf } from "../../common/replicaIdx";
import type { AkanServer } from "../akanServer";
import { AppInfo } from "../ops/appInfo";
import { isDevHosted } from "../routing/devBuild";
import { SelfExec } from "../selfExec";
import { devMigrationArrivals } from "../serverEnv";
import type { DatabaseCopy } from "./databaseCopy";
import {
  type MigrationAction,
  type MigrationArgs,
  MigrationCommand,
  type MigrationCommandResult,
} from "./migrationCommand";
import { MigrationError } from "./migrationError";
import { MigrationLock } from "./migrationLock";
import { type MigrationEntry, MigrationRunner } from "./migrationRunner";
import { PendingNotice } from "./pendingNotice";

/** The migrations one build carries, as the generated `server.ts` lists them. */
export class Migrations {
  static readonly #actor = "desktop";
  static readonly #logger = new Logger("Migrations");
  static get #dataDir() {
    return process.env.AKAN_WORKSPACE_ROOT ?? process.cwd();
  }
  readonly entries: MigrationEntry[];

  constructor(entries: MigrationEntry[]) {
    this.entries = [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** On a started server: the runner writes through its database adaptor. */
  runner(server: AkanServer) {
    return new MigrationRunner(this.entries, {
      database: server.get(DatabaseAdaptorRole),
      get: server.get.bind(server),
      buildId: AppInfo.build().buildId,
    });
  }

  /** One line in the log of a server that has started. Never throws, and one replica says it for all of them. */
  async tellPending(server: AkanServer) {
    const speaks = (replicaIdxOf(process.env.AKAN_REPLICA_IDX) ?? 0) === 0;
    //? A desktop app's user has no command line inside it to run the command on.
    if (!this.entries.length || !speaks || SelfExec.carried) return;
    const logger = new Logger("Migrations");
    try {
      const arrivals = devMigrationArrivals();
      if (isDevHosted() && !arrivals) return;
      const notice = await PendingNotice.of(this.runner(server), server.get(DatabaseAdaptorRole), arrivals);
      if (notice) logger.warn(notice);
    } catch (error) {
      logger.verbose(`Which migrations are applied could not be read: ${MigrationError.messageOf(error)}`);
    }
  }

  /** Runs one action on `server`, which it opens and stops itself, and prints its result last. Returns the exit code. */
  async command(server: AkanServer, argv: string[], invokedAs?: string) {
    let json = MigrationCommand.jsonOf(argv);
    let action: MigrationAction | null = null;
    let result: MigrationCommandResult;
    try {
      const args = MigrationCommand.parse(argv, invokedAs);
      ({ json, action } = args);
      result = await this.#run(server, args);
    } catch (error) {
      result = MigrationCommand.failure(action, error);
    }
    return await MigrationCommand.print(result, json);
  }

  /**
   * A desktop app's server, before it serves: applies what `native.desktop.server.migrate` has left to run on this
   * computer, after a copy of the database its shell can put back. It throws, and the server does not start, rather
   * than serve rows this release does not read.
   */
  async beforeServing(server: AkanServer) {
    const from = SelfExec.carried ? process.env.AKAN_MIGRATE_AT_START?.trim() : undefined;
    if (!from) return;
    const { ServerTurn } = await import("./serverTurn");
    const endTurn = await ServerTurn.take(Migrations.#dataDir);
    try {
      await this.#migrateAlone(server, from === "all" ? null : from);
    } finally {
      endTurn();
    }
  }

  async #migrateAlone(server: AkanServer, from: string | null) {
    const { pending, copy } = await Migrations.#within(
      server,
      async () => await server.openDatabase(),
      async () => await this.#prepare(server, from),
    );
    if (!pending.length) return;
    await Migrations.#within(
      server,
      async () => await server.init({ routes: false }),
      async () => {
        for (const id of pending) await Migrations.#applyInTurn(this.runner(server), id);
      },
    );
    await copy?.finish();
  }

  async #prepare(server: AkanServer, from: string | null): Promise<{ pending: string[]; copy?: DatabaseCopy }> {
    const runner = this.runner(server);
    const database = server.get(DatabaseAdaptorRole);
    if (await Migrations.#isUnwritten(database)) {
      await runner.baseline({ actor: Migrations.#actor });
      return { pending: [] };
    }
    const pending = await runner.pending(from);
    const { filePath } = (database as { config?: { filePath?: string } }).config ?? {};
    const { DatabaseCopy } = await import("./databaseCopy");
    const copy = filePath
      ? new DatabaseCopy(filePath, Migrations.#dataDir, process.env.AKAN_SHELL_SESSION ?? crypto.randomUUID())
      : undefined;
    if (pending.length) await copy?.take();
    else await copy?.drop();
    //? On record, or a later `migrate: true` would run them over rows that never had the older shape.
    if (from !== null) await runner.baseline({ actor: Migrations.#actor, before: from });
    return { pending, copy };
  }

  //* The adaptor alone makes its own tables, and the first full start each model's.
  static async #isUnwritten(database: DatabaseAdaptor) {
    const written = await database
      .getConnection()
      .prepare(
        `SELECT 1 AS "written" FROM sqlite_master WHERE "type" = 'table' AND "name" NOT GLOB '_akan_*' AND "name" NOT GLOB 'search_*' AND "name" NOT GLOB 'sqlite_*' LIMIT 1`,
      )
      .get<{ written: number }>();
    return !written;
  }

  //? A server that ended while it migrated leaves its lease for up to a minute, and one still at work is waited for.
  static async #applyInTurn(runner: MigrationRunner, id: string) {
    const startedAt = performance.now();
    for (;;) {
      try {
        const { changes } = await runner.apply(id, {}, { actor: Migrations.#actor, strict: true });
        const tookMs = Math.round(performance.now() - startedAt);
        Migrations.#logger.info(`Applied ${id} to this computer's database: ${changes} changes in ${tookMs} ms`);
        return;
      } catch (error) {
        const code = MigrationError.codeOf(error);
        if (code === "alreadyApplied") return;
        if (code !== "locked" || performance.now() - startedAt > 2 * MigrationLock.ttlMs) throw error;
        await Bun.sleep(500);
      }
    }
  }

  //* An action that runs no script needs no service, and it runs beside the server that serves the app.
  static async #open(server: AkanServer, action: MigrationAction) {
    if (action === "list" || action === "check") return await server.openDatabase();
    if (action === "indexes" || action === "prune-indexes") return await server.openDatabase({ models: true });
    return await server.start({ listen: false, web: false, schedules: false });
  }

  async #run(server: AkanServer, args: MigrationArgs) {
    return await Migrations.#within(
      server,
      async () => await Migrations.#open(server, args.action),
      async () => await MigrationCommand.run(this.runner(server), args),
    );
  }

  static async #within<T>(server: AkanServer, open: () => Promise<unknown>, run: () => Promise<T>): Promise<T> {
    await open();
    try {
      return await run();
    } finally {
      //? Logged, never thrown: it would replace the run's result, and an apply has committed by then.
      await server.stop().catch((error: unknown) => {
        Migrations.#logger.error(`The server did not stop cleanly: ${MigrationError.messageOf(error)}`);
      });
    }
  }
}
