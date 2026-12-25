import path from "node:path";
import { type Pkg, runner, type Workspace } from "@akanjs/devkit/command";
import { PkgExecutor } from "@akanjs/devkit/executors";
import { MaintainabilityBaseline } from "@akanjs/devkit/quality/maintainabilityBaseline";
import { FileSys } from "@akanjs/devkit/util/fileSys";
import { PackageExportsMap } from "@akanjs/devkit/workspace/packageExportsMap";
import type { PackageJson } from "@akanjs/devkit/workspace/types";
import { Logger } from "akanjs/common";
import { $ } from "bun";
import { TestFilePaths } from "./testFilePaths";

export class PackageRunner extends runner("package") {
  static readonly publishableAkanPackages = [
    "akanjs",
    "@akanjs/cli",
    "@akanjs/code",
    "@akanjs/devkit",
    "@akanjs/language",
    "create-akan-workspace",
  ] as const;
  // Embedded into the dist, so naming them as dependencies would point a consumer at a missing registry entry.
  //? @akanjs/devkit ships its source and embeds nothing; it reaches native types through `akanjs/native/*`.
  static readonly #bundledRuntimeDependencies: Record<string, string[]> = {
    "@akanjs/cli": ["@akanjs/devkit", "@akanjs/native"],
    akanjs: ["use-agentic", "@akanjs/native"],
    "create-akan-workspace": ["@akanjs/cli", "@akanjs/devkit"],
  };
  static readonly #unpublishedPackages = [
    ...new Set(Object.values(PackageRunner.#bundledRuntimeDependencies).flat()),
  ].filter((name) => !(PackageRunner.publishableAkanPackages as readonly string[]).includes(name));

  async version(workspace: Workspace | null, { log = true }: { log?: boolean } = {}) {
    const pkgJson =
      process.env.USE_AKANJS_PKGS === "true"
        ? await FileSys.readJson<PackageJson>(`${workspace?.workspaceRoot ?? process.cwd()}/pkgs/akanjs/package.json`)
        : await this.#getInstalledPackageJson();
    const version = pkgJson.name === "akanjs" ? pkgJson.version : (pkgJson.dependencies?.akanjs ?? pkgJson.version);
    if (log) Logger.rawLog(`akanjs@${version}`);
    return version;
  }

  async #getInstalledPackageJson(): Promise<PackageJson> {
    const packageJsonCandidates = [
      `${path.dirname(Bun.main)}/package.json`,
      `${process.cwd()}/node_modules/akanjs/package.json`,
    ];
    try {
      packageJsonCandidates.unshift(Bun.resolveSync("akanjs/package.json", path.dirname(Bun.main)));
    } catch {
      // The bundled CLI can still report the matching runtime version from its own package.json dependency.
    }
    for (const packageJsonPath of packageJsonCandidates) {
      if (!(await Bun.file(packageJsonPath).exists())) continue;
      const packageJson = await FileSys.readJson<PackageJson>(packageJsonPath);
      if (packageJson.name === "akanjs" || packageJson.name === "@akanjs/cli") return packageJson;
    }
    throw new Error(`[package] failed to locate akanjs package.json from ${path.dirname(Bun.main)}`);
  }
  async createPackage(workspace: Workspace, pkgName: string) {
    const workspaceRootPath = ["pkgs", ...pkgName.split("/")].map(() => "..").join("/");
    await workspace.applyTemplate({
      basePath: `pkgs/${pkgName}`,
      template: "pkgRoot",
      dict: { pkgName, workspaceRootPath },
    });
    await workspace.setPkgTsPaths(pkgName);
  }
  async removePackage(pkg: Pkg) {
    await pkg.workspace.removeDir(`pkgs/${pkg.name}`);
    await pkg.workspace.unsetPkgTsPaths(pkg.name);
  }
  async scanSync(pkg: Pkg) {
    return await pkg.scan();
  }
  async buildPackage(pkg: Pkg) {
    //? Loaded before the dist is cleared: building @akanjs/cli runs from that dist, and a chunk imported afterwards is gone.
    const { TypeScriptDependencyScanner } = await import("@akanjs/devkit/workspace/dependencyScanner");
    await $`rm -rf ${pkg.dist.cwdPath}`;
    await pkg.dist.mkdir(pkg.dist.cwdPath);
    const scanner = await TypeScriptDependencyScanner.from(pkg);
    const { npmDeps, npmDevDeps, missingDeps } = await scanner.getPackageBuildDependencies(pkg.name);
    // The pi packages are pinned here: neither pi-coding-agent's own dependency ranges nor our `overrides` reach a
    // consumer's install, and a published dependency is the only pin its resolver honours.
    const packageRuntimeDependencies: Record<string, string[]> = {
      "@akanjs/devkit": ["tailwind-scrollbar"],
      "@akanjs/code": [
        "@earendil-works/pi-agent-core",
        "@earendil-works/pi-ai",
        "@earendil-works/pi-codemode",
        "@earendil-works/pi-mcp",
        "@earendil-works/pi-schema",
        "@earendil-works/pi-tui",
      ],
    };
    const packageRuntimeDevDependencies: Record<string, string[]> = { akanjs: ["@types/bun"] };
    if (pkg.name === "@akanjs/cli") {
      const devkitPackageJson = await pkg.workspace.readJson("pkgs/@akanjs/devkit/package.json");
      packageRuntimeDependencies[pkg.name] = [
        ...Object.keys(((devkitPackageJson as PackageJson).dependencies ?? {}) as Record<string, string>),
        "tailwind-scrollbar",
      ].filter((dep) => dep !== "akanjs" && dep !== "@akanjs/devkit" && dep !== "@akanjs/language");
    }
    const bundledRuntimeDeps = new Set(PackageRunner.#bundledRuntimeDependencies[pkg.name] ?? []);
    const forcedRuntimeDeps = packageRuntimeDependencies[pkg.name] ?? [];
    const forcedRuntimeDevDeps = packageRuntimeDevDependencies[pkg.name] ?? [];
    const [rootPackageJson, pkgJson] = await Promise.all([pkg.workspace.getPackageJson(), pkg.getPackageJson()]);
    const optionalPeerDeps = new Set(
      Object.entries(pkgJson.peerDependenciesMeta ?? {})
        .filter(([, meta]) => meta.optional)
        .map(([dep]) => dep),
    );
    const isShipped = (dep: string) => !optionalPeerDeps.has(dep) && !bundledRuntimeDeps.has(dep);
    const packageRuntimeDeps = [...new Set([...npmDeps, ...forcedRuntimeDeps])].filter(isShipped);
    const packageRuntimeDevDeps = [...new Set([...npmDevDeps, ...forcedRuntimeDevDeps])].filter(isShipped);
    const rootDeps = {
      ...rootPackageJson.overrides,
      ...rootPackageJson.dependencies,
      ...rootPackageJson.devDependencies,
    };
    const missingForcedDeps = forcedRuntimeDeps.filter((dep) => !rootDeps[dep]);
    const missingForcedDevDeps = forcedRuntimeDevDeps.filter((dep) => !rootDeps[dep]);
    const requiredMissingDeps = missingDeps.filter((dep) => !optionalPeerDeps.has(dep));
    const allMissingDeps = [...new Set([...requiredMissingDeps, ...missingForcedDeps, ...missingForcedDevDeps])].sort();
    if (allMissingDeps.length > 0)
      throw new Error(`Missing dependency versions in root package.json: ${allMissingDeps.join(", ")}`);

    const hasBuildFile = await Bun.file(`${pkg.cwdPath}/build.ts`).exists();
    if (hasBuildFile) {
      await pkg.workspace.spawn(process.execPath, [`${pkg.cwdPath}/build.ts`], {
        env: {
          ...process.env,
          ...(pkg.name === "akanjs" ? { AKAN_BUILD_DECLARATION_DIAGNOSTICS: "error" } : {}),
        },
        stdio: "inherit",
      });
      await pkg.updateDistPackageJsonDependencies(packageRuntimeDeps, packageRuntimeDevDeps);
    } else {
      await pkg.dist.cp(pkg.cwdPath, pkg.dist.cwdPath);
      await $`rm -rf ${pkg.dist.cwdPath}/local ${pkg.dist.cwdPath}/akan.baseline.json ${pkg.dist.cwdPath}/CHANGELOG.md ${pkg.dist.cwdPath}/bunfig.toml`;
      await TestFilePaths.prune(pkg.dist.cwdPath, pkgJson.exports);
      await Promise.all([
        pkg.generateDistPackageJson(packageRuntimeDeps, packageRuntimeDevDeps),
        pkg.generateTsconfigJson(),
      ]);
    }
    await this.#copyPackageTexts(pkg);
  }

  /** Dist files worth scanning for imports; `.d.ts` is excluded as type-only. */
  static readonly #scannableDistFiles = "**/*.{ts,tsx,js,jsx,mjs,cjs}";
  /** Matches the tail of the text preceding a specifier when that specifier is actually imported. */
  static readonly #importPosition = /(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*|\bimport\s+)$/;

  static #splitSpecifier(specifier: string) {
    const segments = specifier.split("/");
    const name = specifier.startsWith("@") ? segments.slice(0, 2).join("/") : segments[0];
    const subpath = specifier.slice(name.length).replace(/^\//, "");
    return { name, subpath: subpath ? `./${subpath}` : "." };
  }

  // Tests and `__fixtures__` hold specifiers as data, and comment lines name subpaths in prose: all skipped.
  async #collectDistImports(distPath: string, specifierSource: string) {
    const specifierPattern = new RegExp(`["'](${specifierSource})["']`, "g");
    const glob = new Bun.Glob(PackageRunner.#scannableDistFiles);
    const imports = new Map<string, Set<string>>();
    for await (const scanned of glob.scan({ cwd: distPath })) {
      const relative = scanned.split(path.sep).join("/");
      if (relative.includes("node_modules/") || relative.endsWith(".d.ts")) continue;
      if (/\.(test|spec)\.[a-z]+$/.test(relative) || relative.includes("__fixtures__/")) continue;
      const source = await Bun.file(`${distPath}/${relative}`).text();
      for (const line of source.split("\n")) {
        const trimmed = line.trimStart();
        if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
        for (const match of line.matchAll(specifierPattern)) {
          if (!PackageRunner.#importPosition.test(line.slice(0, match.index))) continue;
          const importers = imports.get(match[1]) ?? new Set<string>();
          imports.set(match[1], importers.add(relative));
        }
      }
    }
    return imports;
  }
  async #collectDistAkanImports(distPath: string, packageNames: Iterable<string>) {
    const alternatives = [...new Set(packageNames)].map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return await this.#collectDistImports(distPath, `(?:${alternatives.join("|")})(?:/[^"'\\s]*)?`);
  }

  // Exports targets match exactly (no extension appended, no `index.ts` probed), and tsconfig `paths` hide a miss
  // inside the monorepo, so only resolving against the built manifest catches an unreachable subpath.
  async #verifyDistExportsReachable(pkg: Pkg, peerExportsMaps: Map<string, PackageExportsMap>) {
    const exportsMaps = new Map(peerExportsMaps).set(pkg.name, await PackageExportsMap.from(pkg.dist.cwdPath));
    const imports = await this.#collectDistAkanImports(pkg.dist.cwdPath, exportsMaps.keys());
    const failures: string[] = [];
    for (const [specifier, importers] of imports) {
      const { name, subpath } = PackageRunner.#splitSpecifier(specifier);
      const exportsMap = exportsMaps.get(name);
      if (!exportsMap) continue; // that package was not built in this run, so its manifest is unknown
      const [unreachable] = exportsMap.findUnreachable([subpath]);
      if (!unreachable) continue;
      const reason = unreachable.target
        ? `its exports map yields ${unreachable.target}, which is not a file`
        : "no exports entry matches it";
      const files = [...importers].sort();
      const shown = files.slice(0, 3).join(", ") + (files.length > 3 ? ` (+${files.length - 3} more)` : "");
      failures.push(`  ${specifier} — ${reason}; imported by ${shown}`);
    }
    if (!failures.length) return;
    throw new Error(
      `[package] ${pkg.name} dist imports ${failures.length} subpath(s) no consumer can resolve:\n` +
        `${failures.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join("\n")}\n` +
        `Import a named entry instead, or add one: a file needs "./dir/name": "./dir/name.ts" and a directory ` +
        `facet "./name": "./name/index.ts". A wildcard would publish every file behind it.`,
    );
  }

  // A type-only import counts too: a package that ships its source is typechecked by its consumer.
  async #verifyDistImportsPublished(pkg: Pkg) {
    const imports = await this.#collectDistAkanImports(pkg.dist.cwdPath, PackageRunner.#unpublishedPackages);
    if (!imports.size) return;
    const failures = [...imports].map(([specifier, importers]) => {
      const files = [...importers].sort();
      const shown = files.slice(0, 3).join(", ") + (files.length > 3 ? ` (+${files.length - 3} more)` : "");
      return `  ${specifier} — imported by ${shown}`;
    });
    throw new Error(
      `[package] ${pkg.name} dist imports ${failures.length} specifier(s) of a package that is never published:\n` +
        `${failures.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join("\n")}\n` +
        "Reach it through a published package that embeds it (akanjs/native/api for @akanjs/native/api), or embed it " +
        "in this package's build.",
    );
  }

  async #verifyDistImportsShipped(pkg: Pkg, exportsField: unknown) {
    const imports = await this.#collectDistImports(pkg.dist.cwdPath, `\\.{1,2}(?:/[^"'\\s]*)?`);
    const failures = [...imports].flatMap(([specifier, importers]) =>
      [...importers]
        .map((importer) => ({
          importer,
          target: path.posix.join(path.posix.dirname(importer), specifier),
        }))
        .filter(({ target }) => !target.startsWith("..") && TestFilePaths.has(target, exportsField))
        .map(({ importer, target }) => `  ${importer} imports ${target}`),
    );
    if (!failures.length) return;
    throw new Error(
      `[package] ${pkg.name} dist imports ${failures.length} test file(s), which are left out of the package:\n` +
        `${failures.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join("\n")}\n` +
        "Move what the importer needs into a file that is not a test, a fixture or a helper under test/.",
    );
  }

  async verifyDistPackage(
    pkg: Pkg,
    {
      peerExportsMaps = new Map<string, PackageExportsMap>(),
    }: { peerExportsMaps?: Map<string, PackageExportsMap> } = {},
  ): Promise<{ name: string; version: string; files: number; size: number }> {
    const distPackageJsonPath = `${pkg.dist.cwdPath}/package.json`;
    if (!(await Bun.file(distPackageJsonPath).exists())) {
      throw new Error(`[package] dist package not found for ${pkg.name}. Run build-package first.`);
    }
    const pkgJson = await FileSys.readJson<PackageJson>(distPackageJsonPath);
    if (pkgJson.name !== pkg.name) {
      throw new Error(`[package] dist package name mismatch: expected ${pkg.name}, got ${pkgJson.name ?? "(missing)"}`);
    }
    if (!pkgJson.version) throw new Error(`[package] dist package version is missing for ${pkg.name}`);
    if (pkgJson.publishConfig?.access !== "public") {
      throw new Error(`[package] ${pkg.name} must publish with publishConfig.access=public`);
    }
    for (const readme of ["README.md", "README.ko.md"])
      if (!(await Bun.file(`${pkg.dist.cwdPath}/${readme}`).exists()))
        throw new Error(`[package] ${readme} is missing from dist package ${pkg.name}`);
    const { license } = pkgJson;
    if (license && license !== "UNLICENSED" && !(await Bun.file(`${pkg.dist.cwdPath}/LICENSE`).exists()))
      throw new Error(
        `[package] ${pkg.name} is ${String(license)} and its dist carries no LICENSE; the build copies the one at the workspace root`,
      );
    const binEntries =
      typeof pkgJson.bin === "string" ? [pkgJson.bin] : Object.values((pkgJson.bin ?? {}) as Record<string, string>);
    if (binEntries.some((binPath) => binPath.endsWith(".ts"))) {
      throw new Error(`[package] ${pkg.name} dist bin entries must not point at TypeScript sources`);
    }
    if (pkg.name === "akanjs") {
      const exports = pkgJson.exports as Record<string, unknown> | undefined;
      const rootExport = exports?.["."] as { types?: string } | undefined;
      if (!rootExport?.types?.startsWith("./types/")) {
        throw new Error("[package] akanjs dist exports must point type declarations at ./types");
      }
    }
    await this.#verifyDistExportsReachable(pkg, peerExportsMaps);
    await this.#verifyDistImportsPublished(pkg);
    await this.#verifyDistImportsShipped(pkg, pkgJson.exports);
    const packOutput = await pkg.workspace.spawn("npm", ["pack", "--dry-run", "--json", pkg.dist.cwdPath], {
      cwd: pkg.workspace.workspaceRoot,
    });
    const [packResult] = JSON.parse(packOutput) as Array<{ files?: { path?: string }[]; size?: number }>;
    const packedPaths = (packResult?.files ?? []).map((file) => file.path ?? "");
    const localFiles = packedPaths.filter((filePath) => filePath.startsWith("local/"));
    if (localFiles.length > 0)
      throw new Error(`[package] ${pkg.name} would publish ${localFiles.length} test-run files under local/`);
    const baselines = packedPaths.filter(
      (filePath) => path.posix.basename(filePath) === MaintainabilityBaseline.fileName,
    );
    if (baselines.length > 0)
      throw new Error(`[package] ${pkg.name} would publish its workspace's lint baseline: ${baselines.join(", ")}`);
    const changelogs = packedPaths.filter((filePath) => path.posix.basename(filePath) === "CHANGELOG.md");
    if (changelogs.length > 0)
      throw new Error(
        `[package] ${pkg.name} would publish a changelog, which is kept in the repository: ${changelogs.join(", ")}`,
      );
    const testFiles = packedPaths.filter((filePath) => TestFilePaths.has(filePath, pkgJson.exports));
    if (testFiles.length > 0)
      throw new Error(
        `[package] ${pkg.name} would publish ${testFiles.length} test or fixture file(s), which only its own suite reads: ` +
          `${testFiles.slice(0, 5).join(", ")}${testFiles.length > 5 ? ` (+${testFiles.length - 5} more)` : ""}. ` +
          "A scaffold's files under templates/ are exempt, and so is test/ once `exports` names a file in it.",
      );
    if (pkg.name === "akanjs" && packedPaths.includes("ARCHITECTURE.md"))
      throw new Error("[package] akanjs would publish ARCHITECTURE.md, a contributor document kept in the repository");
    return {
      name: pkg.name,
      version: pkgJson.version,
      files: packResult?.files?.length ?? 0,
      size: packResult?.size ?? 0,
    };
  }

  async syncArchitecture(workspace: Workspace) {
    const { FrameworkGraph } = await import("@akanjs/devkit/docs/frameworkGraph");
    const architecture = await FrameworkGraph.architecture(workspace.workspaceRoot);
    if (!architecture) throw new Error(`${FrameworkGraph.architectureFile} is only kept in the akanjs repository`);
    const { file, current, next, unknownClasses, map } = architecture;
    if (next !== current) await Bun.write(file, next);
    const problems = [
      ...unknownClasses.map((name) => `\`${name}\` is cited outside the generated part but is no framework class`),
      ...map.missing.map((channel) => `channel ${channel} was not found`),
      ...map.cycles.map((cycle) => `facets ${cycle.join(", ")} load values from each other`),
    ];
    if (problems.length) throw new Error(`${FrameworkGraph.architectureFile}:\n${problems.join("\n")}`);
    return { file: FrameworkGraph.architectureFile, changed: next !== current };
  }

  async verifyAkanPublishPackages(workspace: Workspace) {
    const pkgs = PackageRunner.publishableAkanPackages.map((pkgName) => PkgExecutor.from(workspace, pkgName));
    // Built up front so each package can resolve specifiers that point at its siblings, not just itself.
    const peerExportsMaps = new Map<string, PackageExportsMap>();
    for (const pkg of pkgs) {
      if (!(await Bun.file(`${pkg.dist.cwdPath}/package.json`).exists())) continue;
      peerExportsMaps.set(pkg.name, await PackageExportsMap.from(pkg.dist.cwdPath));
    }
    const results = [];
    for (const pkg of pkgs) results.push(await this.verifyDistPackage(pkg, { peerExportsMaps }));
    return results;
  }

  async #copyPackageTexts(pkg: Pkg) {
    await Promise.all([
      ...["README.md", "README.ko.md"].map((fileName) => pkg.cp(fileName, `${pkg.dist.cwdPath}/${fileName}`)),
      pkg.workspace.cp("LICENSE", `${pkg.dist.cwdPath}/LICENSE`),
    ]);
  }

  async updateWorskpaceRootPackageJson(workspace: Workspace, rootPackageJson: PackageJson) {
    const templatePath = "pkgs/@akanjs/devkit/templates/workspaceRoot/package.json.template";
    const pkgJsonTemplate = (await workspace.readJson(templatePath)) as PackageJson;
    const { dependencies = {}, devDependencies = {} } = pkgJsonTemplate;
    const newRootPackageJson = {
      ...pkgJsonTemplate,
      dependencies: Object.fromEntries(
        Object.entries(dependencies).map(([key, value]) => [key, rootPackageJson.dependencies?.[key] ?? value]),
      ),
      devDependencies: Object.fromEntries(
        Object.entries(devDependencies).map(([key, value]) => [key, rootPackageJson.devDependencies?.[key] ?? value]),
      ),
    };
    await workspace.writeJson(templatePath, newRootPackageJson);
  }
}
