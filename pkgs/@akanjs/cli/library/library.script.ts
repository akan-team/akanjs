import { type Lib, script, type Workspace } from "@akanjs/devkit/command";
import { LibUpdate } from "@akanjs/devkit/library/libUpdate";
import { NewName } from "@akanjs/devkit/workflow/newName";
import { ScaffoldTarget } from "@akanjs/devkit/workflow/scaffoldTarget";
import { formatLibStatuses } from "@akanjs/devkit/workspace/libSource";
import type { PackageJson } from "@akanjs/devkit/workspace/types";
import { Logger } from "akanjs/common";
import { LibraryRunner } from "./library.runner";

export class LibraryScript extends script("library", [LibraryRunner]) {
  async syncLibrary(lib: Lib) {
    const syncSpinner = lib.spinning("Syncing library...");
    const scanInfo = await lib.scan();
    syncSpinner.succeed(`Library ${lib.name} (libs/${lib.name}) is synced`);
    return scanInfo;
  }

  async createLibrary(libName: string, workspace: Workspace) {
    NewName.assert(NewName.libProblem(libName, await NewName.takenBeside(workspace, "lib")));
    NewName.assert(await ScaffoldTarget.sysProblem(workspace, "lib", libName));
    const spinner = workspace.spinning(`Creating ${libName} library`);
    const lib = await this.libraryRunner.createLibrary(libName, workspace);
    spinner.succeed(`${libName} library (libs/${libName}) is created`);
    await this.syncLibrary(lib);
  }
  async removeLibrary(lib: Lib) {
    const spinner = lib.spinning("Removing library...");
    await this.libraryRunner.removeLibrary(lib);
    spinner.succeed(`Library ${lib.name} (libs/${lib.name}) is removed`);
  }

  async libraryStatus(workspace: Workspace, format: "text" | "json" = "text") {
    const spinner = workspace.spinning("Checking library sources...");
    const statuses = await this.libraryRunner.libraryStatuses(workspace);
    const drifted = statuses.filter((status) => status.drift === "drifted").length;
    spinner.succeed(`Checked ${statuses.length} libraries (${drifted} drifted)`);
    Logger.rawLog(format === "json" ? JSON.stringify(statuses, null, 2) : formatLibStatuses(statuses));
  }
  async installLibrary(
    workspace: Workspace,
    libName: string,
    { commit = true, overwrite = false }: { commit?: boolean; overwrite?: boolean } = {},
  ) {
    NewName.assert(NewName.libProblem(libName, await NewName.takenBeside(workspace, "lib")));
    const installSpinner = workspace.spinning(`Installing ${libName} library`);
    const { lib, removed, kept } = await this.libraryRunner.installLibrary(workspace, libName, { overwrite });
    installSpinner.succeed(`${libName} library (libs/${libName}) is installed`);
    if (removed.length) Logger.rawLog(`Removed, since the release has no such file: ${removed.join(", ")}`);
    if (kept.length) Logger.rawLog(`Left as they are, since no commit holds them or env/ is yours: ${kept.join(", ")}`);
    const leftLibrary = commit ? await this.libraryRunner.commitLibrary(lib) : null;
    const changedBefore = commit ? await this.libraryRunner.rootPackageChanges(workspace) : [];
    await this.#mergeDependencies(lib);
    const leftPackages = commit ? await this.libraryRunner.commitDependencies(lib, changedBefore) : null;
    for (const left of [leftLibrary, leftPackages])
      if (left) Logger.rawLog(`Not committed: ${left.paths.join(", ")}, since ${left.reason}. Commit them yourself.`);
    for (const name of await this.libraryRunner.missingFor(lib))
      Logger.rawLog(`libs/${libName} uses libs/${name}, which is not here yet: \`akan install-library ${name}\`.`);
  }

  async updateLibrary(lib: Lib, { to, from }: { to?: string | null; from?: string | null } = {}) {
    const folder = `libs/${lib.name}`;
    const spinner = lib.spinning(`Updating ${lib.name} library`);
    const update = await this.libraryRunner.updateLibrary(lib, { to, from });
    const { changed, removed, conflicts, keptEnv, dropped } = update;
    const counts = [
      `${changed} file${changed === 1 ? "" : "s"} changed`,
      ...(removed ? [`${removed} removed`] : []),
      ...(conflicts.length ? [`${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"}`] : []),
    ].join(", ");
    spinner.succeed(
      update.isMoved ? `${folder} ${update.from} → ${update.to}: ${counts}` : `${folder} is on ${update.to} already`,
    );
    for (const { file, reason } of conflicts) Logger.rawLog(`  conflict  ${file}${reason ? `  (${reason})` : ""}`);
    for (const file of keptEnv) Logger.rawLog(`  yours     ${file}  (${update.to} has another; env/ is left alone)`);
    await this.#mergeDependencies(lib, update.manifest);
    if (!update.isMoved) return;
    if (dropped.length)
      Logger.rawLog(
        `${folder} no longer lists ${dropped.join(", ")}. If your own code imports none of that: bun remove ${dropped.join(" ")}`,
      );
    if (conflicts.length) process.exitCode = 1;
    const others = await this.#stillBehind(lib, update.to);
    const updates = others.map((name) => `\`akan update-library ${name}\`, then `).join("");
    const left = others.length
      ? `${others.map((name) => `libs/${name}`).join(" and ")} ${others.length > 1 ? "are" : "is"} still of an older release. `
      : "";
    Logger.rawLog(
      `${left}${conflicts.length ? "Resolve and `git add` what is listed, then run" : "Run"} ${updates}\`akan verify\`, then commit. \`${LibUpdate.undoCommand(lib.name)}\` takes the update back.`,
    );
  }

  //? The update is in by now, so a tag list that cannot be read is no failure of it.
  async #stillBehind(lib: Lib, version: string) {
    const behind = await this.libraryRunner.librariesBehind(lib.workspace, version).catch(() => []);
    return behind.map(({ name }) => name);
  }

  async #mergeDependencies(lib: Lib, manifest?: PackageJson) {
    const spinner = lib.spinning("Merging library dependencies...");
    await this.libraryRunner.mergeLibraryDependencies(lib, manifest);
    spinner.succeed(`${lib.name} library (libs/${lib.name}) dependencies merged to root package.json`);
  }
}
