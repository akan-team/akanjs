import path from "node:path";
import type { App } from "@akanjs/devkit/command";
import { WorkspaceVersions } from "@akanjs/devkit/command/workspaceVersions";
import type { VerifyDiagnostic } from "@akanjs/devkit/verify/verifyDiagnostics";
import { akanjsFileOf } from "@akanjs/devkit/workspace/akanjsFile";
import { DatabaseModes } from "akanjs/base";

/** The drivers of the apps' database modes that a plain `bun add` took in a newer major than Akan.js works with. */
export class VerifyDrivers {
  static readonly code = "akan.database.driver";

  static async found(apps: App[]): Promise<VerifyDiagnostic[]> {
    const workspace = apps[0]?.workspace;
    if (!workspace) return [];
    const root = workspace.workspaceRoot;
    const akanjs = akanjsFileOf(root, "akanjs/package.json");
    const accepted = (akanjs ? WorkspaceVersions.manifestAt(path.dirname(akanjs))?.peerDependencies : null) ?? {};
    const { dependencies, devDependencies } = await workspace.getPackageJson();
    const declared = { ...devDependencies, ...dependencies };
    const modes = (await Promise.all(apps.map(async (app) => (await app.getConfig()).database.modes))).flat();
    return [...new Set(modes.flatMap((mode) => DatabaseModes.drivers[mode]))].flatMap((driver) => {
      const range = accepted[driver];
      const version =
        declared[driver] &&
        (WorkspaceVersions.manifestAt(WorkspaceVersions.dirOf(root, driver))?.version ?? declared[driver]);
      if (!range || !version) return [];
      const ranges = range.split("||").map((each) => each.trim());
      if (VerifyDrivers.#majorOf(version) <= Math.max(...ranges.map(VerifyDrivers.#majorOf))) return [];
      return {
        step: "server",
        file: "package.json",
        line: 0,
        col: 0,
        code: VerifyDrivers.code,
        severity: "warning",
        message: `${driver} ${version} is of a newer major than Akan.js works with, and a declared database mode uses it`,
        fix: `bun add ${driver}@${ranges[0]}`,
      };
    });
  }

  static #majorOf(version: string) {
    return Number(/\d+/.exec(version)?.[0] ?? 0);
  }
}
