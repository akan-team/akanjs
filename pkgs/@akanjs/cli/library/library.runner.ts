import { copyFile, mkdir, readdir, readFile, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import { CliError, type Lib, runner, type Workspace } from "@akanjs/devkit/command";
import { CommandExecutionError, LibExecutor } from "@akanjs/devkit/executors";
import { LibReleases } from "@akanjs/devkit/library/libReleases";
import { LibUpdate, type LibUpdateResult } from "@akanjs/devkit/library/libUpdate";
import { FileSys } from "@akanjs/devkit/util/fileSys";
import { compareSemver } from "@akanjs/devkit/util/semver";
import { LibSource, type LibSourceOrigin, type LibSourceStamp } from "@akanjs/devkit/workspace/libSource";
import { LibInfo } from "@akanjs/devkit/workspace/scanInfo";
import type { PackageJson } from "@akanjs/devkit/workspace/types";
import { VerifyScope } from "../verify/verifyScope";

interface LibraryCopy extends LibSourceOrigin {
  dir: string;
}

export interface LibraryUpdate extends LibUpdateResult {
  from: string;
  to: string;
  /** False when the library was at that release before the command ran. */
  isMoved: boolean;
}

export class LibraryRunner extends runner("library") {
  static readonly libraryRepository = "https://github.com/akan-team/akanjs.git";
  /** The libraries in `libs/` of that repository, which a name is held against before it is fetched. */
  static readonly libraries: readonly string[] = ["shared", "util"];
  static readonly #cloneDir = "node_modules/.akan/akanjs";
  readonly #clones = new Map<string, LibSourceOrigin>();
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

  async #installedLibrary(workspace: Workspace, libName: string): Promise<LibraryCopy | null> {
    const dir = `node_modules/akanjs/libs/${libName}`;
    if (!(await workspace.exists(`${dir}/package.json`))) return null;
    const version = await this.#installedAkanVersion(workspace);
    return { dir, origin: "akanjs", sha: version ?? "unknown", ...(version ? { version } : {}) };
  }

  async #installedAkanVersion(workspace: Workspace) {
    const manifestPath = "node_modules/akanjs/package.json";
    if (!(await workspace.exists(manifestPath))) return null;
    return ((await workspace.readJson(manifestPath)) as { version?: string }).version ?? null;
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

  async #cloneRepository(workspace: Workspace): Promise<LibSourceOrigin> {
    const repository = LibraryRunner.libraryRepository;
    const version = await this.#installedAkanVersion(workspace);
    const tag = version ? `v${version}` : null;
    const branch = tag && (await this.#hasTag(workspace, tag)) ? ["--branch", tag] : [];
    if (!branch.length) {
      const reason = tag ? `akanjs ${version} has no ${tag} tag` : "akanjs is not installed in this workspace";
      workspace.logger.warn(
        `${reason}; installing libraries from the default branch of ${repository}, which may expect a newer akanjs`,
      );
    }
    if (await workspace.exists(LibraryRunner.#cloneDir)) await workspace.removeDir(LibraryRunner.#cloneDir);
    await workspace.spawn("git", ["clone", "--depth", "1", ...branch, repository, LibraryRunner.#cloneDir]);
    const sha = (
      await workspace.spawn("git", [`--git-dir=${LibraryRunner.#cloneDir}/.git`, "rev-parse", "HEAD"])
    ).trim();
    return { origin: repository, sha, ...(version && branch.length ? { version } : {}) };
  }

  async #repositoryLibrary(workspace: Workspace, libName: string): Promise<LibraryCopy> {
    const cloned = this.#clones.get(workspace.workspaceRoot);
    const source =
      cloned && (await workspace.exists(LibraryRunner.#cloneDir)) ? cloned : await this.#cloneRepository(workspace);
    this.#clones.set(workspace.workspaceRoot, source);
    const dir = `${LibraryRunner.#cloneDir}/libs/${libName}`;
    if (!(await workspace.exists(`${dir}/package.json`)))
      throw LibraryRunner.#unknown(libName, await workspace.readdir(`${LibraryRunner.#cloneDir}/libs`));
    return { dir, ...source };
  }

  static #unknown(libName: string, names: readonly string[]) {
    return new CliError(
      "unknownTarget",
      `Akan.js has no library ${JSON.stringify(libName)}; it has ${names.join(" and ")}.`,
    );
  }

  static #isFromAkan({ origin }: LibSourceStamp) {
    return origin === "akanjs" || origin === LibraryRunner.libraryRepository;
  }

  async #refuseUncommitted(workspace: Workspace, folder: string) {
    const changed = await workspace.tryChangedFiles([folder]);
    if (!changed) return false;
    await this.#refuseUnwatched(workspace, folder);
    if (!changed.length) return true;
    const names = changed.map((file) => file.slice(folder.length + 1));
    const shown = names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : names.join(", ");
    throw new CliError(
      "refused",
      `${folder} has changes that are in no commit (${shown}), and installing writes over the library's files. Commit them, or set them aside, then run this again.`,
    );
  }

  //? `skip-worktree` and `assume-unchanged` keep an edit out of `git status`, so a commit may not hold it.
  async #refuseUnwatched(workspace: Workspace, folder: string) {
    const listed = await workspace.spawn("git", ["ls-files", "-v", "-z", "--", folder]);
    const unwatched: string[] = [];
    for (const line of listed.split("\0"))
      if (/^[a-zS] /.test(line) && (await workspace.exists(line.slice(2)))) unwatched.push(line.slice(2));
    if (!unwatched.length) return;
    throw new CliError(
      "refused",
      `Git is told not to look at ${unwatched.join(", ")}, so an edit there would be lost unseen. Run \`git update-index --no-skip-worktree --no-assume-unchanged ${unwatched.join(" ")}\`, then run this again.`,
    );
  }

  async #refuseOwnEdits(workspace: Workspace, libName: string) {
    const folder = `libs/${libName}`;
    const isInGit = await this.#refuseUncommitted(workspace, folder);
    const source = new LibSource(LibExecutor.from(workspace, libName));
    if (!(await source.ownFiles()).length) return;
    const hasManifest = await workspace.exists(`${folder}/package.json`);
    const { drift, stamp } = hasManifest ? await source.status() : { drift: "unstamped", stamp: null };
    const from = stamp && !LibraryRunner.#isFromAkan(stamp) ? stamp.origin : null;
    if (drift === "clean" && !from) return;
    const why = from
      ? `came from ${from}, not from Akan.js`
      : drift === "drifted"
        ? "was edited since it was installed"
        : "has no stamp of the release it came from, so nothing can tell whether it was edited";
    const replace = `\`akan install-library ${libName} --overwrite\``;
    const ways = !isInGit
      ? `No git repository keeps those edits: move the folder away, or replace it with ${replace}.`
      : from
        ? `Update it there, or replace it with ${replace}.`
        : `\`akan update-library ${libName}\` brings the newer release in and keeps the edits; ${replace} replaces the folder.`;
    throw new CliError("refused", `${folder} ${why}, and installing writes over it. ${ways}`);
  }

  // Re-runnable: the library becomes the release's, and what is in `env/` (the installer's own values) is kept.
  async installLibrary(workspace: Workspace, libName: string, { overwrite = false }: { overwrite?: boolean } = {}) {
    const installed = await this.#installedLibrary(workspace, libName);
    if (!installed && !LibraryRunner.libraries.includes(libName))
      throw LibraryRunner.#unknown(libName, LibraryRunner.libraries);
    if (overwrite) await this.#refuseUncommitted(workspace, `libs/${libName}`);
    else await this.#refuseOwnEdits(workspace, libName);
    const { dir, ...origin } = installed ?? (await this.#repositoryLibrary(workspace, libName));
    const lib = LibExecutor.from(workspace, libName);
    const { removed, kept } = await this.#replaceFiles(lib, dir);
    const testingEnv = `libs/${libName}/env/env.server.testing.ts`;
    if (!(await workspace.exists(testingEnv)))
      await workspace.cp(`libs/${libName}/env/env.server.example.ts`, testingEnv);
    await new LibSource(lib).write(origin);
    return { lib, removed, kept };
  }

  async #replaceFiles({ workspace, name }: Lib, dir: string) {
    const folder = `libs/${name}/`;
    const [from, to] = [dir, folder].map((place) => path.join(workspace.workspaceRoot, place));
    const own = new Set(
      (await new LibSource(LibExecutor.from(workspace, name)).ownFiles()).map((file) => file.slice(folder.length)),
    );
    const shipped = (await readdir(from, { recursive: true, withFileTypes: true }))
      .filter((entry) => !entry.isDirectory())
      .map((entry) => path.relative(from, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
    //? Before the copy: where a file system ignores case, a file the release only respelled is both at once.
    const removed = [...own].filter((file) => !shipped.includes(file));
    for (const file of removed) await LibraryRunner.#removeFile(to, file);
    const kept: string[] = [];
    for (const file of shipped) {
      const [source, target] = [path.join(from, file), path.join(to, file)];
      const isTheirs = LibSource.isKept(file) || !own.has(file);
      if (isTheirs && (await FileSys.exists(target))) {
        if (!(await readFile(source)).equals(await readFile(target))) kept.push(file);
        continue;
      }
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(source, target);
    }
    return { removed, kept };
  }

  static async #removeFile(root: string, file: string) {
    await rm(path.join(root, file), { force: true });
    for (let dir = path.dirname(file); dir !== "."; dir = path.dirname(dir)) {
      const isEmpty = !(await readdir(path.join(root, dir)).catch(() => ["unreadable"])).length;
      if (!isEmpty) return;
      await rmdir(path.join(root, dir));
    }
  }

  async updateLibrary(
    lib: Lib,
    { to, from }: { to?: string | null; from?: string | null } = {},
  ): Promise<LibraryUpdate> {
    const { workspace, name } = lib;
    const update = await LibUpdate.open(lib);
    const stamp = await update.stagedStamp();
    if (stamp && !LibraryRunner.#isFromAkan(stamp))
      throw new CliError(
        "refused",
        `libs/${name} came from ${stamp.origin}, not from Akan.js: update it there. A copy a subspace got is brought by the next push.`,
      );
    const [installed, wanted, named] = [await this.#installedAkanVersion(workspace), to, from].map(
      (version) => version?.replace(/^v/, "") ?? null,
    );
    const version = wanted ?? installed;
    if (!version)
      throw new CliError("usage", "akanjs is not installed in this workspace: name the release with --to <version>.");
    const atRelease = async (release: string): Promise<LibraryUpdate> => ({
      ...{
        from: release,
        to: release,
        isMoved: false,
        changed: 0,
        removed: 0,
        conflicts: [],
        keptEnv: [],
        dropped: [],
      },
      manifest: await lib.getPackageJson(),
    });
    if (stamp?.version === version) return await atRelease(version);
    await update.refuseUncommitted();

    const releases = new LibReleases(workspace, LibraryRunner.libraryRepository);
    const [start, target] = [
      await this.#startOf(releases, name, stamp, named ?? null),
      await this.#releaseOf(releases, version),
    ];
    if (stamp && start.sha === target.sha) return await atRelease(version);
    if (!wanted && start.version && compareSemver(start.version, version) > 0)
      throw new CliError(
        "refused",
        `libs/${name} is of ${start.version}, newer than the akanjs ${version} installed here. To take it back, name the release: \`akan update-library ${name} --to ${version}\`.`,
      );
    if (installed && compareSemver(version, installed) > 0)
      lib.logger.warn(`libs/${name} ${version} may expect a newer akanjs than the ${installed} installed here`);
    const result = await update.merge(releases, LibraryRunner.libraryRepository, start, target);
    const dropped = await this.#listedNowhere(lib, result.dropped);
    return { ...result, dropped, from: LibReleases.labelOf(start), to: version, isMoved: true };
  }

  /** Those of the packages that the root still has and no other app or library lists. */
  async #listedNowhere({ workspace, name }: Lib, packages: string[]) {
    if (!packages.length) return [];
    const [apps, libs, pkgs] = await workspace.getExecs();
    const folders = [
      ...apps.map((app) => `apps/${app}`),
      ...libs.filter((lib) => lib !== name).map((lib) => `libs/${lib}`),
      ...pkgs.map((pkg) => `pkgs/${pkg}`),
    ];
    const listing = async (file: string): Promise<PackageJson | null> =>
      (await workspace.exists(file)) ? ((await workspace.readJson(file)) as PackageJson) : null;
    const others = await Promise.all(folders.map((folder) => listing(`${folder}/package.json`)));
    const root = await workspace.getPackageJson();
    const isListed = (manifest: PackageJson | null, dep: string) =>
      !!(manifest?.dependencies?.[dep] ?? manifest?.devDependencies?.[dep]);
    return packages.filter((dep) => isListed(root, dep) && !others.some((manifest) => isListed(manifest, dep)));
  }

  async #releaseOf(releases: LibReleases, version: string) {
    const release = await releases.named(version);
    if (release) return release;
    throw new CliError(
      "usage",
      `Akan.js has no release ${version}: ${LibraryRunner.libraryRepository} has no v${version} tag.`,
    );
  }

  async #startOf(releases: LibReleases, name: string, stamp: LibSourceStamp | null, named: string | null) {
    const stamped = stamp ? await releases.stamped(stamp) : null;
    if (stamped && named && stamped.version !== named)
      throw new CliError(
        "usage",
        `The stamp of libs/${name} says it is of ${LibReleases.labelOf(stamped)}, not ${named}: leave --from out.`,
      );
    if (stamped) return stamped;
    if (named) return await this.#releaseOf(releases, named);
    const why = stamp
      ? `is stamped with ${stamp.sha}, which is no release`
      : "has no stamp of the release it came from";
    throw new CliError(
      "usage",
      `libs/${name} ${why}. Name it with --from <version>: the akanjs this workspace was on when the library was copied in.`,
    );
  }

  /** The libraries of an older release than `akanVersion`, each with its own and behind those it imports. */
  async librariesBehind(workspace: Workspace, akanVersion: string) {
    const releases = new LibReleases(workspace, LibraryRunner.libraryRepository);
    const libs = await workspace.getLibs();
    const behind: { name: string; version: string }[] = [];
    for (const name of libs) {
      const stamp = await new LibSource(LibExecutor.from(workspace, name)).read();
      if (!stamp || !LibraryRunner.#isFromAkan(stamp)) continue;
      const version = stamp.version ?? (await releases.stamped(stamp))?.version;
      if (version && compareSemver(akanVersion, version) > 0) behind.push({ name, version });
    }
    if (behind.length < 2) return behind;
    const imports = await VerifyScope.libDepsIn(workspace.workspaceRoot, { apps: [], libs, pkgs: [] });
    const order = LibInfo.orderOf(new Map(libs.map((name) => [name, imports.get(`libs/${name}`) ?? []])));
    return behind.toSorted((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  }

  async missingFor(lib: Lib) {
    const { workspace, name } = lib;
    const imports = await VerifyScope.libDepsIn(workspace.workspaceRoot, { apps: [], libs: [name], pkgs: [] });
    const present = await workspace.getLibs();
    return (imports.get(`libs/${name}`) ?? []).filter((needed) => !present.includes(needed));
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
    const akanVersion = (await this.#installedAkanVersion(workspace)) ?? undefined;
    return await Promise.all(
      libNames.map((libName) => new LibSource(LibExecutor.from(workspace, libName)).status(akanVersion)),
    );
  }
  //* The root wins: a lib's manifest carries the versions of the workspace it was copied from, not this one's.
  async mergeLibraryDependencies(lib: Lib, manifest?: PackageJson) {
    const libPackageJson = manifest ?? (await lib.getPackageJson());
    const rootPackageJson = await lib.workspace.getPackageJson();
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
          ? [{ dep, version, shown: `${dep} ${rootVersion} (lib: ${version})` }]
          : [];
      },
    );
    if (behind.length) {
      const isDev = ({ dep }: { dep: string }) => !rootPackageJson.dependencies?.[dep];
      const adds = [
        { command: "bun add", packages: behind.filter((entry) => !isDev(entry)) },
        { command: "bun add -d", packages: behind.filter(isDev) },
      ]
        .filter(({ packages }) => packages.length)
        .map(({ command, packages }) => `${command} ${packages.map((one) => `"${one.dep}@${one.version}"`).join(" ")}`);
      lib.logger.warn(
        `Kept the root versions of packages libs/${lib.name} lists newer: ${behind.map(({ shown }) => shown).join(", ")}. To take the library's: ${adds.join(" && ")}`,
      );
    }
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
