import path from "node:path";
import { GlobalConfig, type WindowsTestTargetConfig } from "@akanjs/devkit/cloud";
import { assertPromptable, runner, type Workspace } from "@akanjs/devkit/command";
import { PlatformTestRun } from "@akanjs/devkit/platformTest/PlatformTestRun";
import type { RemoteTestPlatform } from "@akanjs/devkit/platformTest/PlatformTestTarget";
import { confirm, input } from "@inquirer/prompts";
import { Logger } from "akanjs/common";
import { getNpmRegistryUrl, getPublishedVersions, npmRegistryArgs, npmRegistryEnv } from "../npmRegistry";
import { PackageRunner } from "../package/package.runner";
import type { ReleaseRuns } from "./releaseRuns";
import { StableRelease, type StableReleasePlan } from "./stableRelease";

interface SettlePlatformTestsOptions {
  interactive: boolean;
  recordStreaks: boolean;
  checkDrift: boolean;
}

export interface AkanPublishOptions {
  registryUrl?: string;
  confirmPublish?: boolean;
  tag?: string;
  prerelease?: string | null;
  packTo?: string | null;
  stableRelease?: StableReleasePlan | null;
}

export interface AkanReleaseTarget {
  registryUrl?: string;
  prerelease?: string | null;
  packTo?: string | null;
}

export class AkanReleaseRunner extends runner("akanRelease") {
  #akanFrameworkPackages = new Set<string>(PackageRunner.publishableAkanPackages);

  static async #ask(message: string, validate?: (value: string) => boolean | string) {
    return (await input({ message, validate })).trim();
  }
  async startPlatformTests(workspace: Workspace, platforms: RemoteTestPlatform[], pkgs: string[]) {
    const targets = await GlobalConfig.getTestTargets();
    if (platforms.includes("windows") && !targets.windows) {
      targets.windows = await this.#askWindowsTestTarget();
      await GlobalConfig.setTestTargets({ windows: targets.windows });
    }
    Logger.info(`Testing ${pkgs.join(", ")} on ${platforms.join(", ")} in the background...`);
    return await PlatformTestRun.start({
      workspaceRoot: workspace.workspaceRoot,
      platforms,
      pkgs,
      targets,
      onProgress: (message) => Logger.info(message),
    });
  }
  async settlePlatformTests(
    run: PlatformTestRun,
    { interactive, recordStreaks, checkDrift }: SettlePlatformTestsOptions,
  ) {
    const results = await run.results();
    Logger.rawLog(`\n${run.format(results)}\n`);
    if (recordStreaks) {
      const streak = await PlatformTestRun.recordStreaks(results);
      if (streak?.promoted)
        Logger.info(`${streak.platform} passed ${streak.greenStreak} deploys in a row and now gates every deploy`);
    }
    const { blocking, warning } = PlatformTestRun.verdict(results);
    const unreachable = blocking.filter((result) => result.infraError && !result.packages.length);
    const failing = blocking.filter((result) => !unreachable.includes(result));
    if (failing.length)
      throw new Error(
        `Platform tests failed on ${failing.map((result) => result.platform).join(", ")} — ${run.logDir}`,
      );
    for (const result of [...unreachable, ...warning]) {
      const reason = result.infraError ?? "failing tests";
      if (!interactive) continue;
      assertPromptable(`${result.platform} did not pass (${reason}) — ${run.logDir}`, {
        code: "failed",
        remedy: "leave it out of --platforms to publish without it, or run it in a terminal to be asked",
      });
      const proceed = await confirm({
        message: `${result.platform} did not pass (${reason}). Continue without it?`,
        default: false,
      });
      if (!proceed) throw new Error(`Stopped after ${result.platform} platform tests — ${run.logDir}`);
    }
    if (!interactive && unreachable.length)
      throw new Error(`Could not run ${unreachable.map((result) => result.platform).join(", ")} — ${run.logDir}`);
    if (!checkDrift) return results;
    const drift = await run.snapshot.drift();
    const drifted = [...drift.changed, ...drift.added, ...drift.removed];
    if (drifted.length)
      throw new Error(
        `The tree changed while it was being tested, so the results do not describe what would be published: ${drifted.slice(0, 20).join(", ")}${drifted.length > 20 ? ", …" : ""}`,
      );
    return results;
  }
  async #askWindowsTestTarget(): Promise<WindowsTestTargetConfig> {
    assertPromptable("No Windows test target is configured", {
      remedy: "run it once in a terminal, which saves the target to ~/.akan/config.json",
    });
    Logger.info("No Windows test target is configured yet; it is saved to ~/.akan/config.json once entered.");
    const required = (value: string) => !!value.trim();
    const host = await AkanReleaseRunner.#ask("Windows host (ip or name): ", required);
    const user = await AkanReleaseRunner.#ask("SSH user: ", required);
    const identityFile = await AkanReleaseRunner.#ask("SSH private key path: ", required);
    const knownHostsFile = await AkanReleaseRunner.#ask("known_hosts file (optional): ");
    const utmVm = await AkanReleaseRunner.#ask("UTM VM name, to start it and find its ip (optional): ");
    return {
      host,
      user,
      identityFile,
      ...(knownHostsFile ? { knownHostsFile } : {}),
      ...(utmVm ? { utmVm } : {}),
    };
  }
  async getAkanPkgs(workspace: Workspace) {
    const pkgs = (await workspace.getPkgs()).filter(
      (pkg) => pkg === "akanjs" || pkg === "create-akan-workspace" || pkg.startsWith("@akanjs/"),
    );
    // A private package ships inside another one's dist (akanjs vendors @akanjs/native) and has no registry entry.
    const isPrivate = await Promise.all(
      pkgs.map(
        async (pkg) => ((await workspace.readJson(`pkgs/${pkg}/package.json`)) as { private?: boolean }).private,
      ),
    );
    return pkgs.filter((_, idx) => isPrivate[idx] !== true);
  }
  //? npm signs provenance for a publish only from the workflow its trusted publisher names, so no machine publishes there.
  static #refuseNpmPublish({ registryUrl, packTo }: AkanReleaseTarget) {
    if (registryUrl || packTo) return;
    throw new Error(
      "npm takes the Akan packages only from the npm-publish workflow: push to `rc` for an rc, or run `gh workflow run npm-publish.yml --ref main -f dry_run=false` for a stable release (`--ref release/<major>.x` for a fix of an earlier major). Pass --pack-to to pack what it would publish, or --registry local to publish to a local registry.",
    );
  }
  async #treeProblems(workspace: Workspace) {
    const problems: string[] = [];
    const changed = (await workspace.spawn("git", ["status", "--porcelain", "--untracked-files=all"]))
      .split("\n")
      .filter(Boolean)
      .map((line) => line.slice(3));
    if (changed.length)
      problems.push(
        `the tree has uncommitted changes (${changed.slice(0, 5).join(", ")}${changed.length > 5 ? `, +${changed.length - 5} more` : ""})`,
      );
    if (!(await workspace.spawn("git", ["branch", "--remotes", "--contains", "HEAD"])).trim())
      problems.push("HEAD is on no remote branch");
    return problems;
  }
  async checkStableRelease(
    workspace: Workspace,
    akanPkgs: string[],
    { runs }: { runs?: ReleaseRuns } = {},
  ): Promise<StableReleasePlan> {
    const problems = await this.#treeProblems(workspace);
    const sha = (await workspace.spawn("git", ["rev-parse", "HEAD"])).trim();
    const versions = await Promise.all(
      akanPkgs.map(
        async (name) => ((await workspace.readJson(`pkgs/${name}/package.json`)) as { version: string }).version,
      ),
    );
    const version = versions[akanPkgs.indexOf("akanjs")] ?? versions[0] ?? "";
    if (!StableRelease.isStable(version)) problems.push(`akanjs carries ${version}, which is no release version`);
    for (const [idx, name] of akanPkgs.entries())
      if (versions[idx] !== version)
        problems.push(`${name} carries ${versions[idx]}, and the packages release as one version`);
    const changesets = (
      await Array.fromAsync(new Bun.Glob("*.md").scan({ cwd: path.join(workspace.workspaceRoot, ".changeset") }))
    )
      .filter((file) => file !== "README.md")
      .sort();
    if (changesets.length)
      problems.push(
        `${changesets.length} changeset(s) are left in .changeset (${changesets.slice(0, 3).join(", ")}${changesets.length > 3 ? ", …" : ""}): run \`bun run changeset:version\` and commit what it writes`,
      );
    const published = await Promise.all(akanPkgs.map((name) => getPublishedVersions(name)));
    const taken = akanPkgs.filter((_, idx) => published[idx]?.versions.includes(version));
    if (taken.length) problems.push(`npm already has ${taken.map((name) => `${name}@${version}`).join(", ")}`);
    const line = StableRelease.lineOf((await workspace.spawn("git", ["branch", "--show-current"])).trim());
    const tagProblem = StableRelease.isStable(version)
      ? StableRelease.tagProblemOf({ version, line, published: published.flatMap((entry) => entry ?? []) })
      : null;
    if (tagProblem) problems.push(tagProblem);
    const changelog = path.join(workspace.workspaceRoot, "pkgs/akanjs/CHANGELOG.md");
    const notes = (await Bun.file(changelog).exists())
      ? StableRelease.notesOf(await Bun.file(changelog).text(), version)
      : null;
    if (!notes) problems.push(`pkgs/akanjs/CHANGELOG.md has no entry under \`## ${version}\``);
    else if (notes.length > StableRelease.notesLimit)
      problems.push(
        `the changelog entry of ${version} is ${notes.length} characters, and a GitHub release takes ${StableRelease.notesLimit}`,
      );
    if (runs) {
      const tree = (await workspace.spawn("git", ["rev-parse", "HEAD^{tree}"])).trim();
      const problem = await runs.ciProblemOf({ sha, tree });
      if (problem) problems.push(problem);
    }
    if (problems.length || !notes)
      throw new Error(
        `akanjs ${version} cannot be released from this commit:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`,
      );
    return { version, sha, notes, tag: StableRelease.tagOf(line) };
  }
  async checkRelease(
    workspace: Workspace,
    akanPkgs: string[],
    { registryUrl, prerelease, packTo }: AkanReleaseTarget = {},
  ): Promise<StableReleasePlan | null> {
    AkanReleaseRunner.#refuseNpmPublish({ registryUrl, packTo });
    const { version } = (await workspace.readJson("pkgs/akanjs/package.json")) as { version: string };
    if (prerelease != null || !StableRelease.isStable(version)) return null;
    if (!registryUrl) return await this.checkStableRelease(workspace, akanPkgs);
    const problems = await this.#treeProblems(workspace);
    if (problems.length)
      throw new Error(
        `akanjs ${version} is a release version, and ${problems.join(", and ")}. Commit and push it first, or pass --prerelease <id> to publish a test build of this tree.`,
      );
    return null;
  }
  async deployAkan(
    workspace: Workspace,
    akanPkgs: string[],
    { registryUrl, confirmPublish = true, tag: distTag, prerelease, packTo, stableRelease }: AkanPublishOptions = {},
  ) {
    if (prerelease != null && (prerelease === "latest" || !/^[a-z][a-z0-9-]*$/.test(prerelease)))
      throw new Error(`--prerelease takes a lowercase identifier other than latest, such as rc, not "${prerelease}"`);
    AkanReleaseRunner.#refuseNpmPublish({ registryUrl, packTo });
    const registry = registryUrl ? getNpmRegistryUrl(registryUrl) : undefined;
    const akanPackageJson = (await workspace.readJson("pkgs/akanjs/package.json")) as { version: string };
    const [majorVersion, minorVersion, patchVersion, devPatchVersion] = akanPackageJson.version.split(".");
    const releaseVersion = `${majorVersion}.${minorVersion}.${patchVersion.split("-")[0]}`;
    const isOfficialRelease = !devPatchVersion && !prerelease;
    const prereleasePrefix = prerelease
      ? `${releaseVersion}-${prerelease}`
      : `${majorVersion}.${minorVersion}.${patchVersion}`;
    const targetVersionPrefix = isOfficialRelease ? `${majorVersion}.${minorVersion}` : prereleasePrefix;
    //? A stable release on npm is the version `changeset version` wrote, never the next free patch.
    const stable =
      isOfficialRelease && !registry ? (stableRelease ?? (await this.checkStableRelease(workspace, akanPkgs))) : null;
    const tag =
      distTag ?? stable?.tag ?? (isOfficialRelease ? "latest" : (prerelease ?? patchVersion.split("-").at(1) ?? "dev"));
    const published = await Promise.all(akanPkgs.map((library) => getPublishedVersions(library, registry)));
    if (prerelease) {
      const released = published
        .flatMap((entry) => entry?.tags.latest ?? [])
        .sort(Bun.semver.order)
        .at(-1);
      if (released && Bun.semver.order(releaseVersion, released) <= 0)
        throw new Error(
          `akanjs ${released} is already released, so ${targetVersionPrefix}.N would sort below it; run \`changeset version\` first so the packages carry the next release`,
        );
    }
    //* N is the highest across every package and version, so a publish that stopped partway moves on to a fresh N.
    const latestPatch = Math.max(
      -1,
      ...published
        .flatMap((entry) => (entry ? [...entry.versions, ...Object.values(entry.tags)] : []))
        .filter((version) => version.startsWith(`${targetVersionPrefix}.`))
        .map((version) => version.slice(targetVersionPrefix.length + 1))
        .filter((patch) => /^\d+$/.test(patch))
        .map(Number),
    );
    const nextVersion = stable?.version ?? `${targetVersionPrefix}.${latestPatch + 1}`;
    Logger.info(`Highest published ${targetVersionPrefix}.N: ${latestPatch < 0 ? "none" : latestPatch}`);
    Logger.info(`Next version of akanjs: ${nextVersion}`);
    const internalDependencies = new Map<string, string[]>();
    for (const library of akanPkgs) {
      const packageJson = (await workspace.readJson(`pkgs/${library}/package.json`)) as { version: string };
      const newPackageJson = this.#normalizeAkanPackageJson(packageJson, library, nextVersion);
      await workspace.writeJson(`pkgs/${library}/package.json`, newPackageJson);
      const distPackageJson = (await workspace.readJson(`dist/pkgs/${library}/package.json`)) as {
        version: string;
        dependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
      };
      const newDistPackageJson = this.#normalizeAkanPackageJson(distPackageJson, library, nextVersion);
      await workspace.writeJson(`dist/pkgs/${library}/package.json`, newDistPackageJson);
      internalDependencies.set(
        library,
        Object.keys({ ...newDistPackageJson.dependencies, ...newDistPackageJson.peerDependencies }).filter(
          (dep) => dep !== library && akanPkgs.includes(dep),
        ),
      );
    }
    const publishOrder = this.#dependenciesFirst(akanPkgs, internalDependencies);
    if (packTo) {
      await this.#packForPublish(workspace, publishOrder, { packTo, tag, version: nextVersion, notes: stable?.notes });
      return;
    }
    if (confirmPublish)
      assertPromptable(`Publishing ${akanPkgs.join(", ")}@${nextVersion} asks for a confirmation`, {
        remedy: "run it in a terminal",
      });
    if (confirmPublish && !(await confirm({ message: "Are you sure you want to deploy the libraries?" }))) {
      Logger.error("Deployment cancelled");
      return;
    }
    for (const library of publishOrder) {
      Logger.info(`Publishing ${library}@${nextVersion} to ${registry ?? "npm"}...`);
      await workspace.spawn(
        "npm",
        ["publish", "--tag", tag, ...npmRegistryArgs(registry), ...this.#getLocalRegistryAuthArgs(registry)],
        {
          cwd: path.join(workspace.workspaceRoot, "dist/pkgs", library),
          env: npmRegistryEnv(registry),
          stdio: "inherit",
        },
      );
      Logger.info(`${library}@${nextVersion} is published to ${registry ?? "npm"}`);
    }
    Logger.info(`All libraries are published to ${registry ?? "npm"}`);
  }
  #dependenciesFirst(libraries: string[], dependencies: Map<string, string[]>) {
    const ordered: string[] = [];
    const visiting = new Set<string>();
    const visit = (library: string) => {
      if (ordered.includes(library) || visiting.has(library)) return;
      visiting.add(library);
      for (const dependency of dependencies.get(library) ?? []) visit(dependency);
      ordered.push(library);
    };
    for (const library of libraries) visit(library);
    return ordered;
  }
  async #packForPublish(
    workspace: Workspace,
    libraries: string[],
    { packTo, tag, version, notes }: { packTo: string; tag: string; version: string; notes?: string },
  ) {
    const packDir = path.resolve(workspace.workspaceRoot, packTo);
    await workspace.mkdir(packDir);
    const tarballs: string[] = [];
    for (const library of libraries) {
      const output = await workspace.spawn("npm", ["pack", "--json", "--pack-destination", packDir], {
        cwd: path.join(workspace.workspaceRoot, "dist/pkgs", library),
      });
      const [{ filename }] = JSON.parse(output) as [{ filename: string }];
      tarballs.push(filename);
    }
    await workspace.writeJson(path.join(packDir, "publish.json"), { version, tag, tarballs });
    if (notes) await workspace.writeFile(path.join(packDir, StableRelease.notesFile), `${notes}\n`);
    Logger.info(`Packed ${libraries.join(", ")}@${version} for \`npm publish --tag ${tag}\` into ${packDir}`);
  }
  #getLocalRegistryAuthArgs(registryUrl?: string) {
    if (!registryUrl) return [];
    const { host, pathname } = new URL(getNpmRegistryUrl(registryUrl));
    const registryPath = pathname === "/" ? "/" : `${pathname.replace(/\/+$/, "")}/`;
    return [`--//${host}${registryPath}:_authToken=akan-local-registry`];
  }

  #normalizeAkanPackageJson<T extends { version: string }>(packageJson: T, packageName: string, version: string): T {
    const normalized = { ...packageJson, version } as T & {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
    for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const) {
      const dependencies = normalized[field];
      if (!dependencies) continue;
      normalized[field] = Object.fromEntries(
        Object.entries(dependencies).map(([dep, depVersion]) => [
          dep,
          dep !== packageName && this.#akanFrameworkPackages.has(dep) ? version : depVersion,
        ]),
      );
    }
    return normalized;
  }
}
