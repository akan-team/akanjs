import path from "node:path";
import { GlobalConfig, type WindowsTestTargetConfig } from "@akanjs/devkit/cloud";
import { assertPromptable, runner, type Workspace } from "@akanjs/devkit/commandDecorators";
import { PlatformTestRun } from "@akanjs/devkit/platformTest/PlatformTestRun";
import type { RemoteTestPlatform } from "@akanjs/devkit/platformTest/PlatformTestTarget";
import { confirm, input } from "@inquirer/prompts";
import { Logger } from "akanjs/common";
import { getNpmRegistryUrl, getPublishedVersions, npmRegistryArgs, npmRegistryEnv } from "../npmRegistry";
import { PackageRunner } from "../package/package.runner";

interface SettlePlatformTestsOptions {
  interactive: boolean;
  recordStreaks: boolean;
  checkDrift: boolean;
}

export interface AkanPublishOptions {
  registryUrl?: string;
  confirmPublish?: boolean;
  npmLogin?: boolean;
  tag?: string;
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
  async deployAkan(
    workspace: Workspace,
    akanPkgs: string[],
    { registryUrl, confirmPublish = true, npmLogin = true, tag: distTag, prerelease, packTo }: AkanPublishOptions = {},
  ) {
    if (prerelease != null && (prerelease === "latest" || !/^[a-z][a-z0-9-]*$/.test(prerelease)))
      throw new Error(`--prerelease takes a lowercase identifier other than latest, such as rc, not "${prerelease}"`);
    const registry = registryUrl ? getNpmRegistryUrl(registryUrl) : undefined;
    const akanPackageJson = (await workspace.readJson("pkgs/akanjs/package.json")) as { version: string };
    const [majorVersion, minorVersion, patchVersion, devPatchVersion] = akanPackageJson.version.split(".");
    const releaseVersion = `${majorVersion}.${minorVersion}.${patchVersion.split("-")[0]}`;
    const isOfficialRelease = !devPatchVersion && !prerelease;
    const prereleasePrefix = prerelease
      ? `${releaseVersion}-${prerelease}`
      : `${majorVersion}.${minorVersion}.${patchVersion}`;
    const targetVersionPrefix = isOfficialRelease ? `${majorVersion}.${minorVersion}` : prereleasePrefix;
    const tag = distTag ?? (isOfficialRelease ? "latest" : (prerelease ?? patchVersion.split("-").at(1) ?? "dev"));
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
    const nextVersion = `${targetVersionPrefix}.${latestPatch + 1}`;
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
      await this.#packForPublish(workspace, publishOrder, { packTo, tag, version: nextVersion });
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
    // No `npm login` for a local registry: it takes no registry argument and would prompt for npmjs.org credentials.
    if (!registry && npmLogin) {
      Logger.info("Logging in to npm...");
      await workspace.spawn("npm", ["login"], { stdio: "inherit" });
      Logger.info("Logged in to npm");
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
    if (!registry && isOfficialRelease) await this.releaseEditorExtension(workspace);
  }
  //? The VS Marketplace and Open VSX trust only the vscode-publish workflow's GitHub OIDC token, so a release asks CI to publish the commit it shipped.
  async releaseEditorExtension(workspace: Workspace) {
    const repo = "akan-team/akanjs";
    const bundled = [
      "pkgs/@akanjs/vscode",
      "pkgs/@akanjs/language",
      ":(exclude)pkgs/@akanjs/language/package.json",
      ":(exclude)pkgs/@akanjs/language/CHANGELOG.md",
      "pkgs/akanjs/common/akanNames.ts",
      "pkgs/akanjs/common/akanGraph.ts",
      "pkgs/akanjs/common/capitalize.ts",
      "apps/akan/public/icon-512x512.png",
      "bun.lock",
    ];
    try {
      if ((await workspace.spawn("git", ["status", "--porcelain", "--", ...bundled])).trim())
        throw new Error(
          "files the extension bundles have uncommitted changes, such as the version `changeset version` wrote",
        );
      const sha = (await workspace.spawn("git", ["rev-parse", "HEAD"])).trim();
      const onMain = (
        await workspace.spawn("gh", ["api", `repos/${repo}/compare/${sha}...main`, "--jq", ".status"])
      ).trim();
      if (onMain !== "identical" && onMain !== "ahead") throw new Error(`${sha.slice(0, 9)} is not on main`);
      await workspace.spawn("gh", [
        "workflow",
        "run",
        "vscode-publish.yml",
        "--repo",
        repo,
        "--ref",
        "main",
        "-f",
        `sha=${sha}`,
      ]);
      Logger.info(
        `CI is releasing the editor extension from ${sha.slice(0, 9)}: https://github.com/${repo}/actions/workflows/vscode-publish.yml`,
      );
    } catch (error) {
      Logger.warn(
        `The editor extension was not released: ${error instanceof Error ? error.message : String(error)}. Commit and push the release to main, then run from that commit \`gh workflow run vscode-publish.yml --repo ${repo} --ref main -f sha=$(git rev-parse HEAD)\``,
      );
    }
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
    { packTo, tag, version }: { packTo: string; tag: string; version: string },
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
