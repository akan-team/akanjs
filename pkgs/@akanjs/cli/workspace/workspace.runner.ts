import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type Exec, runner, type Workspace } from "@akanjs/devkit/command";
import { collectRecipeSources, type RecipeSource, scanRecipes } from "@akanjs/devkit/context/recipeScanner";
import { LibExecutor, PkgExecutor, SysExecutor, WorkspaceExecutor } from "@akanjs/devkit/executors";
import {
  countBlocking,
  formatStyleContract,
  type StyleContractViolations,
} from "@akanjs/devkit/frontendBuild/styleContract";
import { ThemeValidator } from "@akanjs/devkit/frontendBuild/themeValidator";
import {
  collectScopeRecipeSources,
  extractAgentBlock,
  renderScopeAgentBlock,
} from "@akanjs/devkit/guideline/agentsIndex";
import { LintCheck } from "@akanjs/devkit/lint/lintCheck";
import { MaintainabilityContract } from "@akanjs/devkit/quality/maintainabilityContract";
import { MaintainabilityReport } from "@akanjs/devkit/quality/maintainabilityReport";
import type { WorkspaceSourceFiles } from "@akanjs/devkit/quality/workspaceSourceFiles";
import { FileSys } from "@akanjs/devkit/util/fileSys";
import { GitHooks } from "@akanjs/devkit/workspace/gitHooks";
import type { PackageJson } from "@akanjs/devkit/workspace/types";
import { Logger } from "akanjs/common";
import { Ed25519Key } from "akanjs/server/ed25519Key";
import { getLatestPackageVersion, getNpmRegistryUrl } from "../npmRegistry";
import { MaintainabilityPaths } from "../workflows/maintainabilityPaths";
import { WorkspaceDraft } from "./workspaceDraft";
import { WorkspaceInstall } from "./workspaceInstall";

//? No `tailwindcss`: the CLI compiles with its own copy, and an app's `@import "tailwindcss"` resolves to it.
const defaultWorkspacePeerDependencies = new Set([
  "chance",
  "react",
  "react-dom",
  "react-icons",
  "react-server-dom-webpack",
  "typescript",
]);
const defaultWorkspaceTypeDependencies = { "@types/react": "^19.3.4", "@types/react-dom": "^19.3.0" } as const;

/** High enough that a real cleanup pass sees every finding at once; `0` on the CLI lifts the cap entirely. */
export const defaultMaxDiagnostics = 200;

export type WorkspaceCommit =
  | { committed: true; repository: string; identity: { name: string; email: string } | null }
  | { committed: false; repository: string };

export class WorkspaceRunner extends runner("workspace") {
  static readonly fallbackGitIdentity = { name: "Akan.js", email: "noreply@akanjs.com" };

  //* The private key never reaches stdout: a terminal's scrollback and an agent's transcript both keep what it prints.
  async machineKeygen(workspace: Workspace, out: string) {
    const file = path.resolve(workspace.workspaceRoot, out);
    const { privatePem, publicKey } = Ed25519Key.generate();
    await mkdir(path.dirname(file), { recursive: true });
    try {
      await writeFile(file, privatePem, { mode: 0o600, flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST")
        throw new Error(`${file} exists; machine-keygen never overwrites a key. Name another file.`);
      throw error;
    }
    return { file, publicKey };
  }

  async generateAgentRules(
    workspace: Workspace,
    { overwrite = false, cursorRules = true }: { overwrite?: boolean; cursorRules?: boolean } = {},
  ) {
    const [appNames] = await workspace.getExecs();
    const dict = { repoName: workspace.repoName, appName: appNames[0] ?? "app" };
    const templates = [
      [".", "workspaceRoot/AGENTS.md.template"],
      [".", "workspaceRoot/CLAUDE.md.template"],
      ...(cursorRules ? [[".cursor/rules", "workspaceRoot/.cursor/rules/akan.mdc.template"]] : []),
    ];
    const created = [];
    for (const [basePath, template] of templates)
      created.push(...(await workspace.applyTemplate({ basePath, template, dict, overwrite })));
    return created;
  }

  async createWorkspace(
    repoName: string,
    appName: string,
    {
      dirname = ".",
      inPlace = false,
      init = true,
      akanVersion,
      registryUrl,
      owner = "",
      libs = [],
      bunDependency,
    }: {
      dirname?: string;
      inPlace?: boolean;
      init?: boolean;
      akanVersion: string;
      registryUrl?: string;
      owner?: string;
      libs?: string[];
      bunDependency?: string;
    },
  ) {
    const cwdPath = process.cwd();
    const workspaceRoot = inPlace ? path.resolve(cwdPath, dirname) : path.resolve(cwdPath, dirname, repoName);
    this.#refuseSharedFolder(workspaceRoot);
    const normalizedRegistryUrl = registryUrl ? getNpmRegistryUrl(registryUrl) : undefined;
    const rootTemplate = {
      basePath: ".",
      template: "workspaceRoot",
      dict: { repoName, appName, serveDomain: "localhost", owner },
      options: { bunFromNpm: !!bunDependency },
    };

    const workspace = WorkspaceExecutor.fromRoot({ workspaceRoot, repoName });
    //? `getPath` drops a path's leading folders that its root ends with; the filesystem root ends with none.
    const fsRoot = path.parse(workspaceRoot).root;
    const planned = await WorkspaceExecutor.fromRoot({ workspaceRoot: fsRoot, repoName }).applyTemplate({
      ...rootTemplate,
      dryRun: true,
    });
    const rootFiles = [
      ...planned.map((file) => path.relative(fsRoot, file.filePath).replaceAll(path.sep, "/")),
      ...(normalizedRegistryUrl ? [".npmrc"] : []),
    ];
    const writes = [...rootFiles, `apps/${appName}`, ...libs.map((libName) => `libs/${libName}`)];
    this.#refuseMisresolvedPaths(workspace, writes);
    const draft = await WorkspaceDraft.of(workspace);
    await this.#refuseToOverwrite(workspace, writes, draft);
    const templateSpinner = workspace.spinning(`Creating workspace template files in ${workspaceRoot}...`);
    const latestTypesBunVersion = await getLatestPackageVersion("@types/bun", "latest", normalizedRegistryUrl);
    await workspace.applyTemplate({ ...rootTemplate, overwrite: true });
    if (normalizedRegistryUrl) await workspace.writeFile(".npmrc", `registry=${normalizedRegistryUrl}/\n`);
    templateSpinner.succeed(`Workspace files created in ${workspaceRoot}`);
    const [rootPackageJson, peerDependencies] = await Promise.all([
      workspace.getPackageJson(),
      this.#getAkanPeerDependencies(),
    ]);
    const { typescript, ...dependencies } = peerDependencies;
    const packageJson: PackageJson = {
      ...rootPackageJson,
      ...(bunDependency
        ? {
            scripts: {
              ...rootPackageJson.scripts,
              build: `akan build ${appName}`,
              start: `cd dist/apps/${appName} && bun main.js`,
            },
          }
        : {}),
      dependencies: {
        ...rootPackageJson.dependencies,
        ...dependencies,
        akanjs: akanVersion,
        ...(bunDependency ? { bun: bunDependency } : {}),
      },
      devDependencies: {
        ...rootPackageJson.devDependencies,
        "@types/bun": latestTypesBunVersion,
        ...defaultWorkspaceTypeDependencies,
        "@akanjs/devkit": akanVersion,
        //? Without a local bin, `bunx akan` in the workspace fetches and runs the unrelated npm package named `akan`.
        "@akanjs/cli": akanVersion,
        ...(typescript ? { typescript } : {}),
      },
    };
    await workspace.setPackageJson(packageJson);
    await draft.save(rootFiles);

    if (init) {
      const installSpinner = workspace.spinning("Installing dependencies with bun...");
      try {
        await new WorkspaceInstall(workspace).create();
      } catch (error) {
        installSpinner.fail(
          `Dependencies were not installed from ${normalizedRegistryUrl ?? getNpmRegistryUrl()}. Run the same command again to go on from here`,
        );
        throw error;
      }
      installSpinner.succeed("Dependencies installed with bun");
    }

    return workspace;
  }

  async finishWorkspace(workspace: Workspace) {
    await new WorkspaceDraft(workspace).close();
  }

  #refuseSharedFolder(root: string) {
    const shared =
      root === path.resolve(os.homedir())
        ? "your home folder"
        : path.dirname(root) === root
          ? "a filesystem root"
          : null;
    if (!shared) return;
    throw new Error(
      `${root} is ${shared}, and a workspace there would commit every file below it and write its agent and MCP ` +
        "settings over your global ones. Create the workspace in a folder of its own.",
    );
  }

  #refuseMisresolvedPaths(workspace: WorkspaceExecutor, paths: string[]) {
    const root = workspace.workspaceRoot;
    const misresolved = paths
      .filter((target) => workspace.getPath(target) !== path.join(root, target))
      .sort((a, b) => a.localeCompare(b));
    if (!misresolved.length) return;
    throw new Error(
      `Akan would write ${misresolved.join(", ")} to the wrong place in ${root}, since it drops a path's leading ` +
        "folders when the workspace folder's path ends with them. Create the workspace in a folder with another name.",
    );
  }

  async #refuseToOverwrite(workspace: WorkspaceExecutor, paths: string[], draft: WorkspaceDraft) {
    const occupied: string[] = [];
    for (const target of paths)
      if ((await workspace.exists(target)) && !(await draft.holds(target))) occupied.push(target);
    if (!occupied.length) return;
    occupied.sort((a, b) => a.localeCompare(b));
    if (draft.isOpen)
      throw new Error(
        `The creation of ${workspace.workspaceRoot} stopped halfway, and ${occupied.join(", ")} came in or changed ` +
          "after the files it can write again. Delete what holds nothing of yours, move the rest away, and run this again.",
      );
    throw new Error(
      `${workspace.workspaceRoot} already holds ${occupied.join(", ")}, which a new workspace would overwrite. ` +
        "Move them out of the way, or create the workspace in an empty folder.",
    );
  }

  //? A repository nested in one that tracks its folder leaves the outer one a gitlink instead of the files, and a
  //? commit in the outer one would land on the user's branch, so there the scaffold commits nothing.
  async commitWorkspace(workspace: Workspace): Promise<WorkspaceCommit> {
    const root = workspace.workspaceRoot;
    const outer = (await WorkspaceRunner.#git(root, ["rev-parse", "--show-toplevel"]))?.trim();
    //? An outer `app/*` ignores every file in the folder but not the folder, so ask about a file the scaffold writes.
    if (outer && (await WorkspaceRunner.#git(root, ["check-ignore", "-q", path.join(root, "package.json")])) === null)
      return { committed: false, repository: path.resolve(outer) };
    const identity = (await workspace.knowsGitAuthor()) ? undefined : WorkspaceRunner.fallbackGitIdentity;
    const created = !existsSync(path.join(root, ".git"));
    if (created) await GitHooks.makeExecutable(root);
    await workspace.commit("Initial commit", { init: true, ...(identity ? { identity } : {}) });
    if (created) await GitHooks.wire(root);
    return { committed: true, repository: root, identity: identity ?? null };
  }

  static async #git(cwd: string, args: string[]) {
    try {
      //? Without `env`, Bun.spawn passes the env Bun started with, not the live one `workspace.commit`'s git gets.
      const proc = Bun.spawn(["git", ...args], { cwd, env: process.env, stdout: "pipe", stderr: "ignore" });
      const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      return code === 0 ? stdout : null;
    } catch {
      return null;
    }
  }

  async #getAkanPeerDependencies(): Promise<Record<string, string>> {
    const [packageJson, cliPackageJson] = await Promise.all([this.#getAkanPackageJson(), this.#getCliPackageJson()]);
    const dependencyVersions = {
      ...packageJson.dependencies,
      ...packageJson.peerDependencies,
      ...cliPackageJson.dependencies,
    };
    return Object.fromEntries(
      Object.entries(dependencyVersions).filter(([dependency]) => defaultWorkspacePeerDependencies.has(dependency)),
    );
  }

  async #getCliPackageJson(): Promise<PackageJson> {
    const found = await this.#findPackageJson("@akanjs/cli", [
      path.join(import.meta.dir, "../package.json"),
      path.join(import.meta.dir, "package.json"),
      path.join(path.dirname(Bun.main), "package.json"),
    ]);
    return found ?? { name: "@akanjs/cli", version: "0.0.0", description: "@akanjs/cli" };
  }

  async #getAkanPackageJson(): Promise<PackageJson> {
    const ancestors: string[] = [];
    for (let current = import.meta.dir, depth = 0; depth < 6; depth++) {
      ancestors.push(path.join(current, "package.json"));
      if (path.dirname(current) === current) break;
      current = path.dirname(current);
    }
    const found = await this.#findPackageJson("akanjs", [
      path.join(import.meta.dir, "../../../akanjs/package.json"),
      path.join(process.cwd(), "pkgs/akanjs/package.json"),
      path.join(path.dirname(Bun.main), "node_modules/akanjs/package.json"),
      ...ancestors,
    ]);
    if (!found) throw new Error(`[workspace] failed to locate akanjs package.json from ${import.meta.dir}`);
    return found;
  }

  async #findPackageJson(name: string, candidates: string[]): Promise<PackageJson | null> {
    try {
      candidates.unshift(Bun.resolveSync(`${name}/package.json`, import.meta.dir));
    } catch {
      // Source builds can run before the package is linked into node_modules.
    }
    for (const packageJsonPath of candidates) {
      if (!(await Bun.file(packageJsonPath).exists())) continue;
      const packageJson = await FileSys.readJson<PackageJson>(packageJsonPath);
      if (packageJson.name === name) return packageJson;
    }
    return null;
  }

  async lint(exec: Exec, workspace: Workspace, options: { fix?: boolean; maxDiagnostics?: number } = {}) {
    await this.lintMany([exec], workspace, options);
  }

  //? The rules that need types are left to `akan verify` and CI: they load the whole project's types, which the
  //? commit hook and an editor save should not wait for.
  async lintMany(
    execs: Exec[],
    workspace: Workspace,
    { fix = true, maxDiagnostics = defaultMaxDiagnostics }: { fix?: boolean; maxDiagnostics?: number } = {},
  ) {
    await LintCheck.run({
      root: workspace.workspaceRoot,
      targets: execs.map((exec) => exec.cwdPath),
      write: fix,
      typeAware: false,
      maxDiagnostics,
      color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR,
      print: (text) => Logger.rawLog(text),
    });
    await Promise.all(
      execs.map(async (exec) => {
        await this.#enforceStyleContract(exec);
        await this.#enforceRecipeGate(exec);
        await this.#enforceAgentsIndex(exec);
        await this.#enforceMaintainability(exec, fix);
      }),
    );
  }

  /** The gates `lint` stops at one by one, run to the end so a caller can report every breach at once. */
  async lintGateFailures(exec: Exec, fix: boolean, sources?: WorkspaceSourceFiles) {
    const messages: string[] = [];
    for (const gate of [
      () => this.#enforceStyleContract(exec),
      () => this.#enforceRecipeGate(exec),
      () => this.#enforceAgentsIndex(exec),
    ])
      await gate().catch((error: unknown) => messages.push(error instanceof Error ? error.message : String(error)));
    if (!(exec instanceof SysExecutor) && !(exec instanceof PkgExecutor)) return { messages, maintainability: [] };
    const contract = await this.maintainabilityContractOf(exec, sources);
    const failures = await contract.enforce({ fix });
    const lostBaseline = failures.length ? await contract.lostBaselineNote() : null;
    if (lostBaseline) messages.push(lostBaseline);
    const maintainability = MaintainabilityReport.entriesOf(
      contract.sysPath,
      failures,
      WorkspaceRunner.#maintainabilityCommandsOf(exec),
    );
    return { messages, maintainability };
  }

  async maintainabilityContractOf(exec: SysExecutor | PkgExecutor, sources?: WorkspaceSourceFiles) {
    if (exec instanceof PkgExecutor)
      return new MaintainabilityContract(exec.workspace.workspaceRoot, { type: "pkg", name: exec.name }, [], sources);
    const libNames = new Set<string>();
    const visit = async (sys: SysExecutor) => {
      for (const libName of (await sys.scan({ write: false })).getScanResult().libDeps) {
        if (libNames.has(libName)) continue;
        libNames.add(libName);
        await visit(LibExecutor.from(exec, libName));
      }
    };
    await visit(exec);
    const scope = { type: exec.type, name: exec.name };
    return new MaintainabilityContract(exec.workspace.workspaceRoot, scope, [...libNames], sources);
  }

  // Agents trust the committed index, so a silent drift from the sources becomes a loud diagnostic here.
  async #enforceAgentsIndex(exec: Exec) {
    if (!(exec instanceof SysExecutor)) return;
    const scope = { type: exec.type, name: exec.name };
    const scanInfo = await exec.scan({ write: false });
    const sources = await collectScopeRecipeSources(
      exec.workspace.workspaceRoot,
      scope,
      scanInfo.getScanResult().libDeps,
    );
    const expected = renderScopeAgentBlock(scope, scanRecipes(sources));
    const existing = (await exec.exists("AGENTS.md")) ? await exec.readFile("AGENTS.md") : null;
    const actual = existing ? extractAgentBlock(existing) : null;
    if (actual === expected.trim()) return;
    throw new Error(
      `[agentsIndex] The recipe index in ${scope.type}s/${scope.name}/AGENTS.md is stale: it differs from the recipe ` +
        `sources. Run \`akan sync ${scope.name}\` to regenerate it.`,
    );
  }

  // A breach fails unless akan.baseline.json records it, and that file only shrinks from the default branch's copy.
  async #enforceMaintainability(exec: Exec, fix: boolean) {
    if (!(exec instanceof SysExecutor) && !(exec instanceof PkgExecutor)) return;
    const contract = await this.maintainabilityContractOf(exec);
    const failures = await contract.enforce({ fix });
    if (!failures.length) return;
    const report = contract.describe(failures, WorkspaceRunner.#maintainabilityCommandsOf(exec));
    throw new Error([report, await contract.lostBaselineNote()].filter(Boolean).join("\n"));
  }

  //? The workflows that replace a breach scaffold app and lib modules; none splits a package's code.
  static #maintainabilityCommandsOf(exec: SysExecutor | PkgExecutor) {
    return exec instanceof PkgExecutor ? {} : new MaintainabilityPaths().commandsOf(exec.name);
  }

  // A look with nothing to pick (no 2+ value axis, no boolean flag) is not a recipe, only an indirection.
  async #enforceRecipeGate(exec: Exec) {
    const cwdPath = exec.cwdPath;
    if (!cwdPath) return;
    const uiDir = path.join(cwdPath, "ui");
    const sources: RecipeSource[] = [
      ...(await collectRecipeSources(uiDir, "ui/Recipe")),
      ...(await collectRecipeSources(uiDir, "ui/recipe", "recipe")),
    ];
    if (sources.length === 0) return;
    const offenders = scanRecipes(sources).filter(
      (recipe) =>
        !Object.values(recipe.variants).some(
          (values) => values.length >= 2 || (values.length === 1 && values[0] === "true"),
        ),
    );
    if (offenders.length === 0) return;
    throw new Error(
      `[recipeGate] variant-less recipe(s): ${[...new Set(offenders.map((recipe) => recipe.name))].join(", ")}\n` +
        "A look with nothing to pick is not a recipe: promote one that has its own markup to a component, and keep " +
        "a skin passed into another component's className as a shared class constant.",
    );
  }

  // Contrast only: the vocabulary closure is the akan lint rules' job, but contrast is arithmetic no lint pattern expresses.
  async #enforceStyleContract(exec: Exec) {
    const cwdPath = exec.cwdPath;
    if (!cwdPath) return;
    const stylesCssPath = path.join(cwdPath, "page", "styles.css");
    if (!(await Bun.file(stylesCssPath).exists())) return;
    const violations: StyleContractViolations = {
      theme: new ThemeValidator().validate(await Bun.file(stylesCssPath).text()),
    };
    const blocking = countBlocking(violations);
    if (blocking === 0) return;
    throw new Error(
      `[themeValidator] ${blocking} blocking contrast violation(s):\n${formatStyleContract(violations)}\n\n` +
        "Raise the foreground/background contrast of these theme token values to the WCAG threshold.",
    );
  }
  async writeTopLevelEnv(workspace: Workspace, devProjectId: string) {
    await workspace.writeFile(
      ".env",
      `AKAN_WORKSPACE_ID=${devProjectId}

# organization configuration, no need to change
AKAN_PUBLIC_REPO_NAME=${workspace.repoName}

# serve domain, it changes the domain of the server.
AKAN_PUBLIC_SERVE_DOMAIN=try.akanjs.com

# development branch, debug, develop, main, etc. mainly it changes databases.
AKAN_PUBLIC_ENV=local

# local, cloud, edge it changes the connection point of the clients.
AKAN_PUBLIC_OPERATION_MODE=local

# log level, debug, info, warn, error
AKAN_PUBLIC_LOG_LEVEL=debug
`,
    );
  }
}
