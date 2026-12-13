import type { AkanAppConfig, DatabaseMode } from "@akanjs/devkit/akanConfig";
import { type App, assertPromptable, script, type Workspace } from "@akanjs/devkit/commandDecorators";
import { AppExecutor } from "@akanjs/devkit/executors";
import { confirm } from "@inquirer/prompts";
import { Logger } from "akanjs/common";
import { DevSupervisor } from "../application/devSupervisor";
import { DbRunner } from "./db.runner";

export class DbScript extends script("db", [DbRunner]) {
  /** Long enough for `docker compose down` on a healthy daemon, short enough that a wedged one still exits. */
  static dbShutdownTimeoutMs = 20_000;
  async confirmDatabaseModeDependencyInstall(databaseMode: DatabaseMode, installSpecs: string[]) {
    assertPromptable(`Database mode '${databaseMode}' requires missing dependencies: ${installSpecs.join(", ")}`, {
      code: "failed",
      remedy: `install them first with \`bun add ${installSpecs.join(" ")}\``,
    });
    return await confirm({
      message: `Database mode '${databaseMode}' requires missing dependencies: ${installSpecs.join(", ")}. Install them now?`,
      default: true,
    });
  }
  async syncDatabaseModeDependencies(app: App, akanConfig: AkanAppConfig, databaseMode: DatabaseMode) {
    const installSpecs = akanConfig.getMissingDatabaseModeDependencySpecs(databaseMode);
    if (installSpecs.length === 0) return;

    const shouldInstall = await this.confirmDatabaseModeDependencyInstall(databaseMode, installSpecs);
    if (!shouldInstall)
      throw new Error(`Database mode '${databaseMode}' requires missing dependencies: ${installSpecs.join(", ")}.`);
    await this.#addDependencies(app, installSpecs, `database dependencies for ${databaseMode} mode`);
  }
  async #addDependencies(app: App, installSpecs: string[], what: string) {
    const spinner = app.workspace.spinning(`Installing ${what}...`);
    try {
      await app.workspace.spawn("bun", ["add", ...installSpecs], { stdio: "inherit" });
      await app.workspace.getPackageJson({ refresh: true });
      spinner.succeed(`Installed ${what}`);
    } catch (error) {
      spinner.fail(`Failed to install ${what}`);
      throw error;
    }
  }
  async transferDatabase(app: App, direction: "export" | "import", dir: string) {
    await this.dbRunner.transferDatabase(app, direction, dir);
  }
  // One compose project serves every app, so without a named mode it brings up what all of them declare.
  async dbupDeclared(workspace: Workspace, mode: DatabaseMode | null) {
    const declared = mode
      ? [mode]
      : await Promise.all(
          (await workspace.getApps()).map(
            async (appName) => (await AppExecutor.from(workspace, appName).getConfig()).database.modes,
          ),
        ).then((modes) => [...new Set(modes.flat())]);
    const needing = declared.filter((each) => each !== "single");
    if (!needing.length) {
      workspace.log("No app here declares a database mode that runs on local services; single needs none.");
      return;
    }
    for (const each of needing) await this.dbup(workspace, each);
  }
  async dbup(workspace: Workspace, mode: DatabaseMode = "multiple"): Promise<boolean> {
    const spinner = workspace.spinning(`Starting local database (${mode})...`);
    const wasAlreadyUp = await this.dbRunner.dbup(workspace, mode);
    spinner.succeed(wasAlreadyUp ? `Local database (${mode}) was already up` : `Local database (${mode}) is up`);
    return wasAlreadyUp;
  }
  async dbdown(workspace: Workspace) {
    const spinner = workspace.spinning("Stopping local database...");
    try {
      await this.dbRunner.dbdown(workspace);
    } catch (error) {
      spinner.fail("Local database failed to stop");
      throw error;
    }
    spinner.succeed("Local database (/local/docker-compose.yaml) is down");
  }
  async stopDatabase(workspace: Workspace) {
    const stopped = this.dbdown(workspace).catch(() => undefined);
    if (!(await DevSupervisor.timesOut(stopped, DbScript.dbShutdownTimeoutMs))) return;
    Logger.rawLog(
      `Local database did not stop within ${DbScript.dbShutdownTimeoutMs}ms; run \`akan dbdown\` once Docker responds.`,
      undefined,
      "error",
    );
  }
}
