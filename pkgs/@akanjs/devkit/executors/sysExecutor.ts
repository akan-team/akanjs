import { lstat, readdir, readFile, rmdir, unlink } from "node:fs/promises";
import path from "node:path";
import {
  capitalize,
  generatedModuleUiIndexPattern,
  getPageSourceFileViolation,
  moduleFolderOf,
  moduleKindOfLibDir,
  moduleUiIndexOf,
} from "akanjs/common";
import { AkanAppConfig, AkanLibConfig, AkanWorkers } from "../akanConfig";
import {
  renderScopeAgentBlock,
  renderScopeAgentsMd,
  renderScopeClaudeMd,
  scanScopeRecipes,
  upsertAgentBlock,
} from "../guideline/agentsIndex";
import { CodegenLock } from "../workspace/codegenLock";
import { DictionaryTexts } from "../workspace/dictionaryTexts";
import { EnvSeed } from "../workspace/envSeed";
import { IgnoredLayerPaths, type IgnoredPath } from "../workspace/ignoredLayerPaths";
import { LibEnvFile } from "../workspace/libEnvFile";
import { LocaleFiles } from "../workspace/localeFiles";
import { ManifestDependencies } from "../workspace/manifestDependencies";
import { ModuleLayout } from "../workspace/moduleLayout";
import { AppInfo, isAkanFrameworkDependency, LibInfo } from "../workspace/scanInfo";
import type { FileContent } from "../workspace/types";
import { barrelFacetDirs } from "../workspace/workspaceLayout";
import type { AppExecutor } from "./appExecutor";
import { execEmoji, Executor } from "./executor";
import type { LibExecutor } from "./libExecutor";
import { WorkspaceExecutor } from "./workspaceExecutor";

export interface NamedExecutorOptions {
  workspace?: WorkspaceExecutor;
  name: string;
}
interface SysExecutorOptions extends NamedExecutorOptions {
  type: "app" | "lib";
}

export class SysExecutor extends Executor {
  workspace: WorkspaceExecutor;
  override name: string;
  type: "app" | "lib";
  override emoji: string;
  constructor({ workspace = WorkspaceExecutor.fromRoot(), name, type }: SysExecutorOptions) {
    super(name, `${workspace.workspaceRoot}/${type}s/${name}`);
    this.workspace = workspace;
    this.name = name;
    this.type = type;
    this.emoji = execEmoji[type];
  }
  #akanConfig: AkanAppConfig | AkanLibConfig | null = null;
  async getConfig({ refresh }: { refresh?: boolean } = {}) {
    if (this.#akanConfig && !refresh) return this.#akanConfig;
    this.#akanConfig =
      this.type === "app"
        ? await AkanAppConfig.from(this as unknown as AppExecutor)
        : await AkanLibConfig.from(this as unknown as LibExecutor);
    return this.#akanConfig;
  }
  async getModules() {
    const path = this.type === "app" ? `apps/${this.name}/lib` : `libs/${this.name}/lib`;
    return await this.workspace.getDirInModule(path, this.name);
  }
  async getPageConventionViolations(): Promise<{ relativePath: string; reason: string }[]> {
    if (!(await this.exists("page"))) return [];
    const violations: { relativePath: string; reason: string }[] = [];
    for (const entry of await this.getAllFiles("**/*", { cwd: this.getPath("page") })) {
      const relativePath = entry.split(path.sep).join("/");
      const reason = getPageSourceFileViolation(relativePath);
      if (reason) violations.push({ relativePath: `page/${relativePath}`, reason });
    }
    return violations;
  }

  static readonly #warnedIgnored = new Set<string>();
  async #warnIgnoredLayerPaths(written: SysExecutor[]) {
    const { workspaceRoot } = this.workspace;
    const keyOf = (found: IgnoredPath) => `${workspaceRoot}\n${IgnoredLayerPaths.lineOf(found)}`;
    const ignored = await IgnoredLayerPaths.of(workspaceRoot, ...written.map(({ cwdPath }) => cwdPath));
    const fresh = ignored.filter((found) => !SysExecutor.#warnedIgnored.has(keyOf(found)));
    for (const found of fresh) SysExecutor.#warnedIgnored.add(keyOf(found));
    for (const hint of IgnoredLayerPaths.hintsOf(fresh)) this.logger.warn(hint);
  }

  async #checkDictionaryTexts(scanInfo: AppInfo | LibInfo) {
    const app = scanInfo.type === "app" ? scanInfo : null;
    const files = app?.localeTexts ?? {};
    //? A dictionary that does not load stops a build with its own error: here it only leaves the app's files unchecked.
    const texts = await DictionaryTexts.read(this.cwdPath, this.workspace.workspaceRoot, files).catch((error) => {
      if (Object.keys(files).length) throw error;
      return null;
    });
    LocaleFiles.refuse(texts?.problems() ?? []);
    if (!texts) return;
    const warning = texts.warning({ isZoned: !app || !!app.akanConfig.i18n.timeZone });
    if (warning) this.logger.warn(warning);
    if (app) for (const lacking of texts.lacking(app.akanConfig.i18n, this.name)) this.logger.warn(lacking);
  }

  #scanInfo: AppInfo | LibInfo | null = null;
  hasScanInfo() {
    return this.#scanInfo !== null;
  }
  getScanInfo<AllowEmpty extends boolean = false>({
    allowEmpty,
  }: {
    allowEmpty?: AllowEmpty;
  } = {}): AllowEmpty extends true ? AppInfo | LibInfo | null : AppInfo | LibInfo {
    if (!this.hasScanInfo() && !allowEmpty) throw new Error("Scan info is not available");
    return this.#scanInfo as AllowEmpty extends true ? AppInfo | LibInfo | null : AppInfo | LibInfo;
  }
  async selectWorkers() {
    const scanInfo = this.#scanInfo ?? (await this.scan({ write: false }));
    const own = { owner: `${this.type}s/${this.name}/akan.config.ts`, workers: (await this.getConfig()).workers };
    const libWorkers = [...scanInfo.getLibInfos()].map(([lib, { akanConfig }]) => ({
      lib,
      workers: akanConfig.workers,
    }));
    return AkanWorkers.select(own, libWorkers, scanInfo.getLibs());
  }
  async #seedEnvFiles(): Promise<FileContent[]> {
    const envDir = path.join(this.cwdPath, "env");
    const missing = await new EnvSeed(envDir).missing();
    if (!missing.length) return [];
    const written = await Promise.all(
      missing.map(({ fileName, content }) =>
        this.writeFile(path.join(envDir, fileName), content, { overwrite: false, silent: true }),
      ),
    );
    for (const notice of EnvSeed.notices(missing)) this.logger.info(notice);
    return written;
  }
  //? `synced` is the app or lib whose sync this is: a lib's files are written by the sync of each app mounting it.
  async #syncClientPieces(scanInfo: AppInfo | LibInfo, synced: SysExecutor): Promise<FileContent[]> {
    const pieceDir = "lib/__client";
    const modulesOf = (info: AppInfo | LibInfo): string[] => [
      ...[...info.getLibInfos().values()].flatMap(modulesOf),
      ...info.getDatabaseModules(),
      ...info.getServiceModules(),
    ];
    const scope = `${this.type}s/${this.name}`;
    const scopesOf = (info: AppInfo | LibInfo, own: string): string[] => [
      ...[...info.getLibInfos().values()].flatMap((libInfo) => scopesOf(libInfo, `libs/${libInfo.name}`)),
      own,
    ];
    const { RuntimeNameTable } = await import("../routeAnalysis/runtimeNameTable");
    const { RuntimeConstantGraph } = await import("../routeAnalysis/runtimeConstantGraph");
    const table = await RuntimeNameTable.readScopes(this.workspace.workspaceRoot, [
      ...new Set(scopesOf(scanInfo, scope)),
    ]).catch((error: unknown) => {
      if (synced.type === "app")
        this.logger.warn(
          `[client-runtime] The modules of ${scope} could not be read (${error instanceof Error ? error.message : String(error)}), so no store file under ${scope}/${pieceDir} loads the upload module's descriptors first, and a page naming only that store has no upload action. Run \`akan sync ${this.name}\` again once that is fixed.`,
        );
      return null;
    });
    const constants = table ? RuntimeConstantGraph.ofDisk(this.workspace.workspaceRoot, table) : null;
    const written = (
      await Promise.all([
        this._applyTemplate({ basePath: pieceDir, template: "clientPiece/scope", scanInfo }),
        ...[...new Set(modulesOf(scanInfo))].map((model) =>
          this._applyTemplate({
            basePath: pieceDir,
            template: "clientPiece/module",
            scanInfo,
            dict: {
              model,
              Model: capitalize(model),
              descriptorsFirst: (table?.dependenciesOf(scope, model) ?? []).map(({ module }) => module).join(","),
            },
            options: {
              constants: constants?.fetchNeedsOf(model) ?? undefined,
              registration: constants?.modelOf(model) ?? undefined,
            },
          }),
        ),
        ...(constants
          ? [...scanInfo.getDatabaseModules(), ...scanInfo.getScalarModules()].map((model) =>
              this._applyTemplate({
                basePath: pieceDir,
                template: "clientPiece/constant",
                scanInfo,
                dict: { model, Model: capitalize(model) },
                options: constants.piecesBefore({ scope, module: model }),
              }),
            )
          : []),
      ])
    ).flat();
    const kept = new Set(written.map(({ filePath }) => path.basename(filePath)));
    const stale = (await this.readdir(pieceDir)).filter((file) => !kept.has(file));
    await Promise.all(stale.map((file) => this.remove(`${pieceDir}/${file}`)));
    return written;
  }
  #getScanTemplateTasks(scanInfo: AppInfo | LibInfo): (Promise<FileContent[]> | null)[] {
    return [
      this.#seedEnvFiles(),
      this._applyTemplate({ basePath: "env", template: "env", scanInfo }),
      this._applyTemplate({ basePath: "lib", template: "lib", scanInfo }),
      this._applyTemplate({ basePath: ".", template: "server.ts", scanInfo }),
      this._applyTemplate({ basePath: ".", template: "client.ts", scanInfo }),
      this.type === "lib" ? this._applyTemplate({ basePath: ".", template: "index.ts", scanInfo }) : null,
      ...barrelFacetDirs.map((facet) =>
        this._applyTemplate({
          basePath: facet,
          template: "facetIndex/index.ts",
          scanInfo,
          options: { exec: this, facet },
        }),
      ),
      ...[
        ...scanInfo.getDatabaseModules().map((model) => [model, `lib/${moduleFolderOf("database", model)}`]),
        ...scanInfo.getServiceModules().map((model) => [model, `lib/${moduleFolderOf("service", model)}`]),
        ...scanInfo.getScalarModules().map((model) => [model, `lib/${moduleFolderOf("scalar", model)}`]),
      ].map(([model, basePath]) =>
        this._applyTemplate({ basePath, template: "moduleRoot", scanInfo, dict: { model, Model: capitalize(model) } }),
      ),
    ];
  }
  //? Git keeps an ignored file when a merge or checkout takes a module's sources away, so the folder outlives them.
  async #removeLeftoverModuleIndexes() {
    const moduleDirs = [
      ...(await this.readdir("lib"))
        .filter((name) => !name.startsWith("__"))
        .map((name) => ({
          dir: `lib/${name}`,
          kind: moduleKindOfLibDir(name) ?? "database",
          name: name.replace(/^_/, ""),
        })),
      ...(await this.readdir("lib/__scalar")).map((name) => ({
        dir: `lib/__scalar/${name}`,
        kind: "scalar" as const,
        name,
      })),
    ];
    for (const { dir, kind, name } of moduleDirs) {
      const dirPath = path.join(this.cwdPath, dir);
      if (!(await lstat(dirPath).catch(() => null))?.isDirectory()) continue;
      const entries = await readdir(dirPath).catch(() => [] as string[]);
      if (!entries.includes("index.ts") || moduleUiIndexOf(kind, name, entries)) continue;
      //? `lib/*/index.ts` is git-ignored: one a person wrote there has no other copy, so only the generated shape goes.
      if (!generatedModuleUiIndexPattern.test(await readFile(path.join(dirPath, "index.ts"), "utf8"))) continue;
      if (entries.some((entry) => entry !== "index.ts" && entry !== ".DS_Store")) {
        await unlink(path.join(dirPath, "index.ts"));
        this.logger.info(
          `Removed ${this.type}s/${this.name}/${dir}/index.ts: no component file is left for it to export`,
        );
        continue;
      }
      await Promise.all(entries.map((entry) => unlink(path.join(dirPath, entry))));
      //? Not recursive: a file that landed since the listing keeps its folder.
      if (
        !(await rmdir(dirPath).then(
          () => true,
          () => false,
        ))
      )
        continue;
      this.logger.info(
        `Removed ${this.type}s/${this.name}/${dir}: its generated index.ts was all that was left of the module`,
      );
    }
  }
  async scan({
    refresh = false,
    write = true,
    writeLib = write,
  }: {
    refresh?: boolean;
    write?: boolean;
    writeLib?: boolean;
  } = {}): Promise<AppInfo | LibInfo> {
    if (this.#scanInfo && !refresh) return this.#scanInfo;
    const scanInfo =
      this.type === "app"
        ? await AppInfo.fromExecutor(this as unknown as AppExecutor, {
            refresh,
          })
        : await LibInfo.fromExecutor(this as unknown as LibExecutor, {
            refresh,
          });
    scanInfo.orderLibDeps();
    const libInfos = write && writeLib ? [...scanInfo.getLibInfos().values()] : [];
    const written = [this, ...libInfos.map((libInfo) => libInfo.exec)];
    if (write) await this.#warnIgnoredLayerPaths(written);
    //* Locked: `writeLib` rewrites dependency-lib barrels that other dev servers regenerate and watch too.
    if (write)
      await CodegenLock.run(this.workspace.workspaceRoot, `scan:${this.name}`, async () => {
        await Promise.all(written.map((e) => LibEnvFile.assertUnedited(e)));
        await Promise.all(written.map((e) => e.#removeLeftoverModuleIndexes()));
        await Promise.all(this.#getScanTemplateTasks(scanInfo));
        await this.writeJson(`akan.${this.type}.json`, scanInfo.getScanResult());
        await this.#updateDependencies(scanInfo);
        await Promise.all(libInfos.flatMap((libInfo) => libInfo.exec.#getScanTemplateTasks(libInfo)));
        //? A piece is shaped by each scope's generated `lib/cnst.ts`, which a new checkout has only once the above ran.
        await Promise.all([
          this.#syncClientPieces(scanInfo, this),
          ...libInfos.map((libInfo) => libInfo.exec.#syncClientPieces(libInfo, this)),
        ]);
        await this.syncAgentsIndex(scanInfo);
      });
    if (write) await this.#checkDictionaryTexts(scanInfo);
    this.#scanInfo = scanInfo;
    return scanInfo;
  }
  /** Rewrites only the marker block of the scoped AGENTS.md; content outside the markers belongs to the user. */
  async syncAgentsIndex(scanInfo?: AppInfo | LibInfo) {
    const info = scanInfo ?? (await this.scan({ write: false }));
    const scope = { type: this.type, name: this.name };
    const recipes = await scanScopeRecipes(this.workspace.workspaceRoot, scope, info.getScanResult().libDeps);
    const block = renderScopeAgentBlock(scope, recipes);
    const existing = (await this.exists("AGENTS.md")) ? await this.readFile("AGENTS.md") : null;
    await this.writeFile(
      "AGENTS.md",
      existing?.trim() ? upsertAgentBlock(existing, block) : renderScopeAgentsMd(scope, block),
    );
    // CLAUDE.md 는 얇은 포인터라 최초 1회만 깔아준다 — 사용자가 지우거나 고친 것을 되살리지 않는다.
    if (!(await this.exists("CLAUDE.md"))) await this.writeFile("CLAUDE.md", renderScopeClaudeMd(scope));
  }
  //* The root is the cached copy the dependency scan read, so a name it declares is judged by the same snapshot.
  async #updateDependencies(scanInfo: AppInfo | LibInfo) {
    const [rootPackageJson, packageJson] = await Promise.all([
      this.workspace.getPackageJson(),
      this.getPackageJson({ refresh: true }),
    ]);
    const { dependencies: runtime, devDependencies: typeOnly, akanConfig } = scanInfo.getScanResult();
    const kept = new Set([
      ...ManifestDependencies.keptBy(packageJson),
      ...akanConfig.externalLibs,
      ...akanConfig.trustedDependencies,
    ]);
    //? The scan leaves the framework out of its imports on purpose, so it is never a prune candidate.
    const isKept = (dep: string) => kept.has(dep) || isAkanFrameworkDependency(dep);
    const { dependencies, devDependencies, removed, unverifiable } = new ManifestDependencies(
      rootPackageJson,
      { runtime, typeOnly },
      isKept,
    ).realign(packageJson);
    const manifestPath = `${this.type}s/${this.name}/package.json`;
    if (removed.length)
      this.logger.info(
        `Removed from ${manifestPath}, declared by the root and imported nowhere: ${removed.join(", ")} (list one in akan.keepDependencies to keep it)`,
      );
    if (unverifiable.length)
      this.logger.warn(
        `${manifestPath} lists ${unverifiable.join(", ")}, which the root package.json does not declare, so sync cannot tell whether it is used; kept as is`,
      );
    await this.setPackageJson({ ...packageJson, dependencies, devDependencies });
  }

  async getFacetIndex(facet: string) {
    return await ModuleLayout.facetIndexOf(this.getPath(facet));
  }

  async getDatabaseModules() {
    return (await ModuleLayout.modulesOf(this.cwdPath, "database")).map(({ name }) => name);
  }

  //? By folder (`_mail`), unlike the bare names a scan gives: workflow inputs name a service module by its folder.
  async getServiceModules() {
    return (await ModuleLayout.modulesOf(this.cwdPath, "service")).map(({ folder }) => folder);
  }

  async getScalarModules() {
    return (await ModuleLayout.modulesOf(this.cwdPath, "scalar")).map(({ name }) => name);
  }

  override async applyTemplate(options: {
    basePath: string;
    template: string;
    dict?: { [key: string]: string };
    options?: { [key: string]: unknown };
    overwrite?: boolean;
  }): Promise<FileContent[]> {
    const scanInfo = await this.scan({ write: false });
    const fileContents = await super.applyTemplate({ ...options, scanInfo });
    await this.scan({ refresh: true });
    return fileContents;
  }
}
