import { type Lib, runner, type Workspace } from "@akanjs/devkit/command";
import { CommandExecutionError, LibExecutor } from "@akanjs/devkit/executors";
import { compareSemver } from "@akanjs/devkit/util/semver";
import { LibSource } from "@akanjs/devkit/workspace/libSource";
import { type LeftFiles, OutgrownFiles } from "./outgrownFiles";

export class LibraryRunner extends runner("library") {
  static readonly libraryRepository = "https://github.com/akan-team/akanjs.git";
  static readonly #cloneDir = "node_modules/.akan/akanjs";
  readonly #clones = new Map<string, { origin: string; sha: string }>();
  async createLibrary(libName: string, workspace: Workspace) {
    await workspace.mkdir(`libs/${libName}`);
    await workspace.applyTemplate({ basePath: `libs/${libName}`, template: "libRoot", dict: { libName } });
    await workspace.applyTemplate({
      basePath: `libs/${libName}/lib/_${libName}`,
      template: "service",
      dict: { model: libName, serverMode: "batch", sysType: "lib" },
    });
    return LibExecutor.from(workspace, libName);
  }
  async removeLibrary(lib: Lib) {
    await lib.workspace.removeDir(`libs/${lib.name}`);
  }

  async #copyInstalledLibrary(workspace: Workspace, libName: string) {
    const installedPackageJson = `node_modules/akanjs/libs/${libName}/package.json`;
    if (!(await workspace.exists(installedPackageJson))) return null;
    await workspace.cp(`node_modules/akanjs/libs/${libName}`, `libs/${libName}`);
    const left: LeftFiles = { removed: [], edited: [], unknown: [] };
    return { origin: "akanjs", sha: await this.#installedAkanVersion(workspace), left };
  }

  async #installedAkanVersion(workspace: Workspace) {
    const manifestPath = "node_modules/akanjs/package.json";
    if (!(await workspace.exists(manifestPath))) return "unknown";
    const { version } = (await workspace.readJson(manifestPath)) as { version?: string };
    return version ?? "unknown";
  }

  //? `--exit-code` exits 2 only for a missing ref; an unreachable remote exits 128, as `clone --branch` does for both.
  async #hasTag(workspace: Workspace, tag: string) {
    try {
      await workspace.spawn("git", ["ls-remote", "--exit-code", LibraryRunner.libraryRepository, `refs/tags/${tag}`]);
      return true;
    } catch (error) {
      if (error instanceof CommandExecutionError && error.code === 2) return false;
      throw error;
    }
  }

  async #cloneRepository(workspace: Workspace) {
    const repository = LibraryRunner.libraryRepository;
    const version = await this.#installedAkanVersion(workspace);
    const tag = version === "unknown" ? null : `v${version}`;
    const branch = tag && (await this.#hasTag(workspace, tag)) ? ["--branch", tag] : [];
    if (!branch.length) {
      const reason = tag ? `akanjs ${version} has no ${tag} tag` : "akanjs is not installed in this workspace";
      workspace.logger.warn(
        `${reason}; installing libraries from the default branch of ${repository}, which may expect a newer akanjs`,
      );
    }
    if (await workspace.exists(LibraryRunner.#cloneDir)) await workspace.removeDir(LibraryRunner.#cloneDir);
    await workspace.spawn("git", ["clone", "--depth", "1", ...branch, repository, LibraryRunner.#cloneDir]);
    const sha = await workspace.spawn("git", [`--git-dir=${LibraryRunner.#cloneDir}/.git`, "rev-parse", "HEAD"]);
    return { origin: repository, sha: sha.trim().slice(0, 12) };
  }

  async #copyLibraryFromRepository(workspace: Workspace, libName: string) {
    const cloned = this.#clones.get(workspace.workspaceRoot);
    const source =
      cloned && (await workspace.exists(LibraryRunner.#cloneDir)) ? cloned : await this.#cloneRepository(workspace);
    this.#clones.set(workspace.workspaceRoot, source);
    if (!(await workspace.exists(`${LibraryRunner.#cloneDir}/libs/${libName}/package.json`))) {
      const names = (await workspace.readdir(`${LibraryRunner.#cloneDir}/libs`)).join(" and ");
      throw new Error(`Akan.js has no library ${JSON.stringify(libName)}; it has ${names}.`);
    }
    const left = await OutgrownFiles.of(workspace, libName, { dir: LibraryRunner.#cloneDir, sha: source.sha });
    //? Before the copy: where a file system ignores case, a file the release only respelled is both at once.
    await OutgrownFiles.remove(workspace, left.removed);
    await workspace.cp(`${LibraryRunner.#cloneDir}/libs/${libName}`, `libs/${libName}`);
    return { ...source, left };
  }

  async #refuseOwnEdits(workspace: Workspace, libName: string) {
    const folder = `libs/${libName}`;
    const changed = await workspace.tryChangedFiles([folder]);
    if (changed?.length) {
      const names = changed.map((file) => file.slice(folder.length + 1));
      const shown =
        names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : names.join(", ");
      throw new Error(
        `${folder} has changes that are in no commit (${shown}), and installing writes over the library's files. Commit them, or set them aside, then run this again.`,
      );
    }
    if (changed || !(await workspace.exists(`${folder}/package.json`))) return;
    if ((await new LibSource(LibExecutor.from(workspace, libName)).status()).drift !== "clean")
      throw new Error(
        `${folder} differs from the library that was installed, there is no git repository to keep those edits in, and installing writes over them. Move the folder away, then run this again.`,
      );
  }

  // Re-runnable: the library becomes the release's, and the testing env (the installer's own values) is kept.
  async installLibrary(workspace: Workspace, libName: string) {
    await this.#refuseOwnEdits(workspace, libName);
    const { left, ...source } =
      (await this.#copyInstalledLibrary(workspace, libName)) ??
      (await this.#copyLibraryFromRepository(workspace, libName));
    const testingEnv = `libs/${libName}/env/env.server.testing.ts`;
    if (!(await workspace.exists(testingEnv)))
      await workspace.cp(`libs/${libName}/env/env.server.example.ts`, testingEnv);
    const lib = LibExecutor.from(workspace, libName);
    await new LibSource(lib).write(source);
    return { lib, left };
  }

  async commitLibrary(lib: Lib) {
    const folder = `libs/${lib.name}`;
    if (!(await lib.workspace.tryChangedFiles([folder]))?.length) return null;
    const stamp = await new LibSource(lib).read();
    return await this.#commitPaths(lib.workspace, `Install ${lib.name} library from ${stamp?.origin}`, [folder]);
  }

  async rootPackageChanges(workspace: Workspace) {
    return (await workspace.tryChangedFiles(["package.json", "bun.lock"])) ?? [];
  }

  async commitDependencies(lib: Lib, changedBefore: string[]) {
    const paths = await this.rootPackageChanges(lib.workspace);
    if (!paths.length) return null;
    if (changedBefore.length) return { paths, reason: `${changedBefore.join(" and ")} already had changes of its own` };
    return await this.#commitPaths(lib.workspace, `Merge ${lib.name} library dependencies`, paths);
  }

  //? Only the paths named: what a person has staged or in progress is theirs to commit.
  async #commitPaths(workspace: Workspace, message: string, paths: string[]) {
    if (!(await workspace.knowsGitAuthor())) return { paths, reason: "git has no user.name and user.email here" };
    try {
      await workspace.commit(message, { paths });
      return null;
    } catch (error) {
      if (!(error instanceof CommandExecutionError)) throw error;
      return { paths, reason: `git commit failed: ${(error.stderr || error.stdout || error.message).trim()}` };
    }
  }

  async libraryStatuses(workspace: Workspace) {
    const libNames = await workspace.getLibs();
    return await Promise.all(libNames.map((libName) => new LibSource(LibExecutor.from(workspace, libName)).status()));
  }
  //* The root wins: a lib's manifest carries the versions of the workspace it was copied from, not this one's.
  async mergeLibraryDependencies(lib: Lib) {
    const [libPackageJson, rootPackageJson] = await Promise.all([lib.getPackageJson(), lib.workspace.getPackageJson()]);
    const rootVersionOf = (dep: string) =>
      rootPackageJson.dependencies?.[dep] ?? rootPackageJson.devDependencies?.[dep];
    const missingFrom = (deps: Record<string, string> = {}) =>
      Object.entries(deps).filter(([dep]) => !rootVersionOf(dep));
    const dependencies = missingFrom(libPackageJson.dependencies);
    const devDependencies = missingFrom(libPackageJson.devDependencies).filter(
      ([dep]) => !libPackageJson.dependencies?.[dep],
    );
    const behind = Object.entries({ ...libPackageJson.devDependencies, ...libPackageJson.dependencies }).flatMap(
      ([dep, version]) => {
        const rootVersion = rootVersionOf(dep);
        return rootVersion && compareSemver(version, rootVersion) > 0
          ? [`${dep} ${rootVersion} (lib: ${version})`]
          : [];
      },
    );
    if (behind.length)
      lib.logger.warn(`Kept the root versions of packages libs/${lib.name} lists newer: ${behind.join(", ")}`);
    if (dependencies.length || devDependencies.length) {
      await lib.workspace.setPackageJson({
        ...rootPackageJson,
        dependencies: this.#withAdded(rootPackageJson.dependencies, dependencies),
        devDependencies: this.#withAdded(rootPackageJson.devDependencies, devDependencies),
      });
      await lib.workspace.spawn("bun", ["install"]);
    }
  }
  #withAdded(deps: Record<string, string> | undefined, added: [string, string][]) {
    if (!added.length) return deps;
    return Object.fromEntries([...Object.entries(deps ?? {}), ...added].sort(([a], [b]) => (a < b ? -1 : 1)));
  }
}
