import { Logger } from "akanjs/common";
import { DatabaseAdaptorRole } from "akanjs/service";
import { replicaIdxOf } from "../../common/replicaIdx";
import type { AkanServer } from "../akanServer";
import { AppInfo } from "../ops/appInfo";
import { isDevHosted } from "../routing/devBuild";
import { SelfExec } from "../selfExec";
import {
  type MigrationAction,
  type MigrationArgs,
  MigrationCommand,
  type MigrationCommandResult,
} from "./migrationCommand";
import { MigrationError } from "./migrationError";
import { type MigrationEntry, MigrationRunner } from "./migrationRunner";
import { PendingNotice } from "./pendingNotice";

/** The migrations one build carries, as the generated `server.ts` lists them. */
export class Migrations {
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

  /** One line in the log of a built server that has started. Never throws, and one replica says it for all of them. */
  async tellPending(server: AkanServer) {
    const speaks = (replicaIdxOf(process.env.AKAN_REPLICA_IDX) ?? 0) === 0;
    //? A desktop app's user has no command line inside it to run the command on.
    if (!this.entries.length || !speaks || isDevHosted() || SelfExec.carried) return;
    const logger = new Logger("Migrations");
    try {
      const notice = await PendingNotice.of(this.runner(server), server.get(DatabaseAdaptorRole));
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

  //* An action that runs no script needs no service, and it runs beside the server that serves the app.
  static async #open(server: AkanServer, action: MigrationAction) {
    if (action === "list") return await server.openDatabase();
    if (action === "indexes" || action === "prune-indexes") return await server.openDatabase({ models: true });
    return await server.start({ listen: false, web: false, schedules: false });
  }

  async #run(server: AkanServer, args: MigrationArgs) {
    await Migrations.#open(server, args.action);
    try {
      return await MigrationCommand.run(this.runner(server), args);
    } finally {
      //? Logged, never thrown: it would replace the run's result, and an apply has committed by then.
      await server.stop().catch((error: unknown) => {
        new Logger("Migrations").error(`The server did not stop cleanly: ${MigrationError.messageOf(error)}`);
      });
    }
  }
}
