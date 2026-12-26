import { type Lib, script, type Workspace } from "@akanjs/devkit/command";
import { NewName } from "@akanjs/devkit/workflow/newName";
import { ScaffoldTarget } from "@akanjs/devkit/workflow/scaffoldTarget";
import { formatLibStatuses } from "@akanjs/devkit/workspace/libSource";
import { Logger } from "akanjs/common";
import { LibraryRunner } from "./library.runner";
import type { LeftFiles } from "./outgrownFiles";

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
  #printLeft({ removed, edited, unknown }: LeftFiles) {
    const shown = (files: string[]) =>
      files.length > 20 ? `${files.slice(0, 20).join(", ")} and ${files.length - 20} more` : files.join(", ");
    if (removed.length) Logger.rawLog(`Removed, since this release has no such file: ${shown(removed)}`);
    if (edited.length)
      Logger.rawLog(
        `Kept, since they were edited here, though this release has no such file: ${shown(edited)}. Code of an earlier release may not run with this one: delete what you do not need.`,
      );
    if (unknown.length)
      Logger.rawLog(
        `Not in this release: ${shown(unknown)}. Keep what you added yourself, and delete what an earlier release left: it may not run with this one.`,
      );
  }

  async installLibrary(workspace: Workspace, libName: string, { commit = true }: { commit?: boolean } = {}) {
    NewName.assert(NewName.libProblem(libName, await NewName.takenBeside(workspace, "lib")));
    const installSpinner = workspace.spinning(`Installing ${libName} library`);
    const { lib, left } = await this.libraryRunner.installLibrary(workspace, libName);
    installSpinner.succeed(`${libName} library (libs/${libName}) is installed`);
    this.#printLeft(left);
    const leftLibrary = commit ? await this.libraryRunner.commitLibrary(lib) : null;
    const changedBefore = commit ? await this.libraryRunner.rootPackageChanges(workspace) : [];
    const mergeSpinner = lib.spinning("Merging library dependencies...");
    await this.libraryRunner.mergeLibraryDependencies(lib);
    mergeSpinner.succeed(`${libName} library (libs/${libName}) dependencies merged to root package.json`);
    const leftPackages = commit ? await this.libraryRunner.commitDependencies(lib, changedBefore) : null;
    for (const left of [leftLibrary, leftPackages])
      if (left) Logger.rawLog(`Not committed: ${left.paths.join(", ")}, since ${left.reason}. Commit them yourself.`);
  }
}
