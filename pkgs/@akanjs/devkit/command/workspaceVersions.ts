import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import type { PackageJson } from "../workspace/types";

/** What a workspace has installed. The CLI asks before it loads anything else, so this file imports nothing heavy. */
export class WorkspaceVersions {
  static readonly overrideEnv = "AKAN_ALLOW_VERSION_MISMATCH";
  //? The first moves the versions, and the second has no workspace yet.
  static readonly #anyVersionCommands = new Set(["update", "create-workspace"]);

  static readonly #ranged = /^\s*(?:[\^~]|[<>]=?|=)?\s*v?\d/;
  static readonly #exact = /^\s*=?\s*v?\d+\.\d+\.\d+(?:[-+][\w.+-]+)?\s*$/;

  static isAnyVersionCommand(command: string | undefined) {
    return WorkspaceVersions.#anyVersionCommands.has(command ?? "");
  }

  static isOverridden(env: { [name: string]: string | undefined }) {
    return ["1", "true"].includes(env[WorkspaceVersions.overrideEnv] ?? "");
  }

  static dirOf(workspaceRoot: string, packageName: string) {
    return path.join(workspaceRoot, "node_modules", packageName);
  }

  //? A workspace link (the framework's own repo) runs a package from source, so no installed release can differ.
  static isLinked(packageDir: string) {
    return existsSync(packageDir) && !realpathSync(packageDir).split(path.sep).includes("node_modules");
  }

  //? An install stopped halfway leaves a manifest cut short, which must not stop the CLI that says how to mend it.
  static manifestAt(packageDir: string): Partial<PackageJson> | null {
    try {
      return JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8")) as Partial<PackageJson> | null;
    } catch {
      return null;
    }
  }

  /** Whether the workspace asks for a package that neither it nor a folder around it has. */
  static lacks(workspaceRoot: string, packageName: string): boolean {
    const { dependencies, devDependencies } = WorkspaceVersions.manifestAt(workspaceRoot) ?? {};
    if (!dependencies?.[packageName] && !devDependencies?.[packageName]) return false;
    for (let dir = path.resolve(workspaceRoot); ; dir = path.dirname(dir)) {
      if (existsSync(path.join(WorkspaceVersions.dirOf(dir, packageName), "package.json"))) return false;
      if (dir === path.dirname(dir)) return true;
    }
  }

  /** The `akanjs` package.json asks for, where the installed one is another: a pull moved it and nobody installed since. */
  static awaitedAkan(workspaceRoot: string): string | null {
    const installed = WorkspaceVersions.installedAkan(workspaceRoot);
    const { overrides, resolutions, dependencies, devDependencies } = WorkspaceVersions.manifestAt(workspaceRoot) ?? {};
    const listed = [overrides, resolutions, dependencies, devDependencies].find((packages) => packages?.akanjs)?.akanjs;
    return installed && listed && WorkspaceVersions.#isBehind(installed, listed) ? listed : null;
  }

  //? `satisfies` answers yes to a tag, a link or a catalog for a stable version and no for a prerelease, which it also
  //? finds outside every range that does not name one of the same version: `^4.0.8` has no 4.0.9-rc.1.
  static #isBehind(installed: string, listed: string) {
    if (!WorkspaceVersions.#ranged.test(listed) || Bun.semver.satisfies(installed, listed)) return false;
    const [release = installed] = installed.split("-");
    if (release === installed || WorkspaceVersions.#exact.test(listed) || !Bun.semver.satisfies(release, listed))
      return true;
    const named = listed.match(/\d+\.\d+\.\d+(?:-[\w.-]+)?/g) ?? [];
    return named.some((version) => version.split("-")[0] === release && Bun.semver.order(installed, version) < 0);
  }

  static installedAkan(workspaceRoot: string) {
    const packageDir = WorkspaceVersions.dirOf(workspaceRoot, "akanjs");
    if (WorkspaceVersions.isLinked(packageDir)) return null;
    return WorkspaceVersions.manifestAt(packageDir)?.version ?? null;
  }
}
