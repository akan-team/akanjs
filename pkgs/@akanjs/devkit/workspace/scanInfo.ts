import { createHash } from "node:crypto";
import path from "node:path";
import {
  type ModuleKind,
  type ModuleRole,
  moduleRoleOf,
  moduleRoles,
  type moduleRolesOf,
  type ModuleUiRole,
  moduleUiRoleOf,
  moduleUiRoles,
} from "akanjs/common";
import type {
  AppConfigResult,
  AppScanResult,
  FileConventionScanResult,
  LibConfigResult,
  LibScanResult,
  PkgScanResult,
  ScanResult,
} from "../akanConfig";
import type { AppExecutor, LibExecutor, PkgExecutor } from "../executors";
import type { WorkspaceExecutor } from "../executors/workspaceExecutor";
import { DevEnv } from "./devEnv";
import { LayoutCheck } from "./layoutCheck";
import { LocaleFiles, type LocaleTextsByLang } from "./localeFiles";
import { ModuleLayout } from "./moduleLayout";

//? Imported on use: sysExecutor.ts imports this file, so a static import would load a SysExecutor subclass first.
const loadLibExecutor = () => import("../executors/libExecutor");

type UiFileType = Lowercase<ModuleUiRole>;
type ScalarFileType = (typeof moduleRolesOf)["scalar"][number] | UiFileType;
type ServiceFileType = (typeof moduleRolesOf)["service"][number] | UiFileType;
type DatabaseFileType = ModuleRole | UiFileType;
const uiFileTypeOf = (role: ModuleUiRole) => role.toLowerCase() as UiFileType;
const databaseFileTypes: DatabaseFileType[] = [...moduleRoles, ...moduleUiRoles.map(uiFileTypeOf)];
const fileTypeOf = (filename: string): DatabaseFileType | null => {
  const uiRole = moduleUiRoleOf(filename);
  return uiRole ? uiFileTypeOf(uiRole) : moduleRoleOf(filename);
};
const scanGroupOf = { database: "databases", service: "services", scalar: "scalars" } as const;

// Lazy: the dependency scanner pulls in `typescript` (~65MB resident), which only scan and sync need.
const createDependencyScanner = async (exec: AppExecutor | LibExecutor | PkgExecutor) =>
  (await import("./dependencyScanner")).TypeScriptDependencyScanner.from(exec);

const getScanPath = (exec: AppExecutor | LibExecutor, relativePath: string) =>
  path.posix.join(`${exec.type}s`, exec.name, relativePath.split(path.sep).join("/"));

const assertScanConvention = async (exec: AppExecutor | LibExecutor) => {
  const violations = (await LayoutCheck.run({ type: exec.type, name: exec.name, root: exec.cwdPath })).map(
    (violation) => `${violation.path}: ${violation.hint}`,
  );
  //* A lib has no `getPageKeys`, so its own route files are validated here.
  if (exec.type === "lib")
    for (const { relativePath, reason } of await exec.getPageConventionViolations())
      violations.push(`${getScanPath(exec, relativePath)}: ${reason}`);
  if (violations.length > 0) {
    throw new Error(
      `[scan-convention]\n${violations
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        .map((violation) => `- ${violation}`)
        .join("\n")}`,
    );
  }
};

const scanKeyOf = (exec: { name: string; workspace: WorkspaceExecutor }) =>
  `${exec.workspace.workspaceRoot}\n${exec.name}`;

class ScanInfo {
  protected scanResult: ScanResult;
  protected readonly workspaceRoot: string;

  readonly name: string;
  readonly scalar = new Map<string, Set<ScalarFileType>>();
  readonly service = new Map<string, Set<ServiceFileType>>();
  readonly database = new Map<string, Set<DatabaseFileType>>();
  readonly file = Object.fromEntries(
    databaseFileTypes.map((type) => [
      type,
      { all: new Set(), databases: new Set(), services: new Set(), scalars: new Set() },
    ]),
  ) as {
    [key in DatabaseFileType]: {
      all: Set<string>;
      databases: Set<string>;
      services: Set<string>;
      scalars: Set<string>;
    };
  };

  static async getScanResult(exec: AppExecutor | LibExecutor) {
    const [akanConfig, scanner, pkgs, libs] = await Promise.all([
      exec.getConfig(),
      createDependencyScanner(exec),
      exec.workspace.getPkgs(),
      exec.workspace.getLibs(),
    ]);
    const { pkgDeps, libDeps, npmDeps, npmDevDeps } = await scanner.getMonorepoDependencies(exec.name, { pkgs, libs });
    const files: FileConventionScanResult = {
      constant: { databases: [], scalars: [] },
      dictionary: { databases: [], services: [], scalars: [] },
      document: { databases: [], scalars: [] },
      service: { databases: [], services: [] },
      signal: { databases: [], services: [] },
      store: { databases: [], services: [] },
      template: { databases: [], services: [], scalars: [] },
      unit: { databases: [], services: [], scalars: [] },
      util: { databases: [], services: [], scalars: [] },
      view: { databases: [], services: [], scalars: [] },
      zone: { databases: [], services: [], scalars: [] },
    };
    await assertScanConvention(exec);
    for (const { kind, name, files: filenames } of await ModuleLayout.foldersOf(exec.cwdPath))
      for (const filename of filenames) {
        const type = fileTypeOf(filename);
        if (type)
          (files[type] as { [key in (typeof scanGroupOf)[ModuleKind]]?: string[] })[scanGroupOf[kind]]?.push(name);
      }
    const routes = exec.type === "lib" ? [] : await (exec as AppExecutor).getPageKeys();
    const common = {
      name: exec.name,
      type: exec.type,
      repoName: exec.workspace.repoName,
      serveDomain: DevEnv.read(path.join(exec.workspace.workspaceRoot, ".env")).serveDomain,
      files,
      libDeps,
      pkgDeps,
      dependencies: npmDeps.filter((dep) => !isAkanFrameworkDependency(dep)),
      devDependencies: npmDevDeps.filter((dep) => !isAkanFrameworkDependency(dep)),
      routes,
    };
    //? `exec.type` and the resolved config class are correlated, which the union alone cannot express.
    const scanResult: AppScanResult | LibScanResult =
      "app" in akanConfig
        ? ({ ...common, akanConfig } satisfies AppScanResult)
        : ({ ...common, akanConfig } satisfies LibScanResult);
    return scanResult;
  }

  constructor(scanResult: ScanResult, workspaceRoot: string) {
    this.name = scanResult.name;
    this.scanResult = scanResult;
    this.workspaceRoot = workspaceRoot;
    const modulesOf = { databases: this.database, services: this.service, scalars: this.scalar } as {
      [key in "databases" | "services" | "scalars"]: Map<string, Set<DatabaseFileType>>;
    };
    for (const [key, groups] of Object.entries(scanResult.files) as [DatabaseFileType, { [kind: string]: string[] }][])
      for (const kind of ["databases", "services", "scalars"] as const)
        for (const name of groups[kind] ?? []) {
          modulesOf[kind].set(name, (modulesOf[kind].get(name) ?? new Set()).add(key));
          this.file[key].all.add(name);
          this.file[key][kind].add(name);
        }
  }
  getScanResult() {
    return this.scanResult;
  }
  getDatabaseModules() {
    return [...this.database.keys()];
  }
  getServiceModules() {
    return [...this.service.keys()];
  }
  getScalarModules() {
    return [...this.scalar.keys()];
  }

  protected takeLibDeps(libNames: Iterable<string>) {
    const known = new Set([this.name, ...this.scanResult.libDeps]);
    const added = [...new Set(libNames)].filter((libName) => !known.has(libName));
    if (!added.length) return;
    this.scanResult.libDeps.push(...added);
    this.#sortedLibs = null;
  }

  orderLibDeps() {
    const libIndices = LibInfo.getSortedLibIndices(this.workspaceRoot);
    const indexOf = (libName: string) => libIndices.get(libName) ?? libIndices.size;
    this.scanResult.libDeps.sort((a, b) => indexOf(a) - indexOf(b) || a.localeCompare(b));
  }

  #sortedLibs: string[] | null = null;
  protected sortedLibs(libDeps: string[]) {
    if (this.#sortedLibs) return this.#sortedLibs;
    const libIndices = LibInfo.getSortedLibIndices(this.workspaceRoot);
    this.#sortedLibs = libDeps.sort((libNameA, libNameB) => {
      const indexA = libIndices.get(libNameA);
      const indexB = libIndices.get(libNameB);
      if (indexA === undefined || indexB === undefined)
        throw new Error(`LibInfo not found: ${libNameA} or ${libNameB}`);
      return indexA - indexB;
    });
    return this.#sortedLibs;
  }
  protected sortedLibInfos(libDeps: string[]) {
    return new Map(
      this.sortedLibs(libDeps).map((libName) => {
        const libInfo = LibInfo.infosOf(this.workspaceRoot).get(libName);
        if (!libInfo) throw new Error(`LibInfo not found: ${libName}`);
        return [libName, libInfo];
      }),
    );
  }
}

export const isAkanFrameworkDependency = (dep: string) => dep === "akanjs" || dep.startsWith("akanjs/");
export interface MigrationScanEntry {
  id: string;
  checksum: string;
}

export class AppInfo extends ScanInfo {
  static readonly migrationDir = LayoutCheck.migrationDir;
  static readonly #migrationIdRe = /^\d{12}_[A-Za-z][A-Za-z0-9]*$/;
  readonly type = "app";
  readonly exec: AppExecutor;
  readonly akanConfig: AppConfigResult;
  readonly libDeps: string[];
  readonly migrations: MigrationScanEntry[];
  readonly localeTexts: LocaleTextsByLang;

  static readonly #appInfos = new Map<string, AppInfo>();
  static async fromExecutor(exec: AppExecutor, { refresh }: { refresh?: boolean } = {}) {
    const existingAppInfo = AppInfo.#appInfos.get(scanKeyOf(exec));
    if (existingAppInfo && !refresh) return existingAppInfo;
    const scanResult = await ScanInfo.getScanResult(exec);
    const libModule = await loadLibExecutor();
    const startedLibs = new Set<string>();
    await Promise.all(
      scanResult.libDeps.map((libName) =>
        LibInfo.fromExecutor(libModule.LibExecutor.from(exec, libName), { refresh, startedLibs }),
      ),
    );
    const appScanResult = scanResult as AppScanResult;
    const [libDeps, migrations, localeTexts] = await Promise.all([
      AppInfo.#getAllLibDeps(exec, scanResult.libDeps),
      AppInfo.scanMigrations(exec),
      LocaleFiles.read(exec.cwdPath, appScanResult.akanConfig.i18n.locales),
    ]);
    const appInfo = new AppInfo(exec, appScanResult, libDeps, migrations, localeTexts);
    appInfo.takeLibDeps(libDeps);
    AppInfo.#appInfos.set(scanKeyOf(exec), appInfo);
    return appInfo;
  }

  constructor(
    exec: AppExecutor,
    scanResult: AppScanResult,
    libDeps: string[],
    migrations: MigrationScanEntry[] = [],
    localeTexts: LocaleTextsByLang = {},
  ) {
    super(scanResult, exec.workspace.workspaceRoot);
    this.exec = exec;
    this.akanConfig = scanResult.akanConfig;
    this.libDeps = libDeps;
    this.migrations = migrations;
    this.localeTexts = localeTexts;
  }
  get defaultLocale() {
    return this.akanConfig.i18n.defaultLocale;
  }
  override getScanResult(): AppScanResult {
    return this.scanResult as AppScanResult;
  }

  setRoutes(routes: string[]) {
    (this.scanResult as AppScanResult).routes = routes;
  }

  //* Line endings and a BOM dropped: an editor or autocrlf would otherwise record another checksum for the same script.
  static async scanMigrations(exec: AppExecutor) {
    const files = (await exec.readdir(AppInfo.migrationDir)).filter(
      (file) => file.endsWith(".ts") && !/\.(test|spec|d)\.ts$/.test(file),
    );
    return await Promise.all(
      files.map(async (file) => {
        const id = file.slice(0, -".ts".length);
        if (!AppInfo.#migrationIdRe.test(id))
          throw new Error(
            `${AppInfo.migrationDir}/${file}: a migration is named <yyyyMMddHHmm>_<camelName>.ts; create one with \`akan create-migration\``,
          );
        const source = (await exec.readFile(`${AppInfo.migrationDir}/${file}`))
          .replace(/^\uFEFF/, "")
          .replaceAll("\r\n", "\n");
        return { id, checksum: createHash("sha256").update(source).digest("hex") };
      }),
    );
  }

  static async #getAllLibDeps(exec: AppExecutor, libDeps: string[], libSet = new Set<string>()) {
    const libModule = await loadLibExecutor();
    await Promise.all(
      libDeps.map(async (libName) => {
        if (libSet.has(libName)) return;
        libSet.add(libName);
        const libExecutor = libModule.LibExecutor.from(exec, libName);
        const libInfo = await LibInfo.fromExecutor(libExecutor);
        const libScanResult = libInfo.getScanResult();
        if (libScanResult.libDeps.length > 0) await AppInfo.#getAllLibDeps(exec, libScanResult.libDeps, libSet);
      }),
    );
    return [...libSet];
  }

  getLibs() {
    return this.sortedLibs(this.libDeps);
  }
  getLibInfos() {
    return this.sortedLibInfos(this.libDeps);
  }
}
export class LibInfo extends ScanInfo {
  readonly type = "lib";
  readonly exec: LibExecutor;
  readonly akanConfig: LibConfigResult;

  static readonly #infosByRoot = new Map<string, Map<string, LibInfo>>();
  static readonly #sortedLibIndicesByRoot = new Map<string, Map<string, number>>();
  static readonly #pendingScans = new Map<string, Promise<ScanResult>>();

  static infosOf(workspaceRoot: string) {
    const infos = LibInfo.#infosByRoot.get(workspaceRoot) ?? new Map<string, LibInfo>();
    LibInfo.#infosByRoot.set(workspaceRoot, infos);
    return infos;
  }

  static getSortedLibIndices(workspaceRoot: string) {
    const sorted = LibInfo.#sortedLibIndicesByRoot.get(workspaceRoot);
    if (sorted) return sorted;
    const depsByLib = new Map(
      [...LibInfo.infosOf(workspaceRoot)].map(
        ([libName, libInfo]) => [libName, libInfo.getScanResult().libDeps] as const,
      ),
    );
    const indices = new Map(LibInfo.orderOf(depsByLib).map((libName, index) => [libName, index]));
    LibInfo.#sortedLibIndicesByRoot.set(workspaceRoot, indices);
    return indices;
  }

  //? Lib scans finish in an order that differs from run to run, so the order comes from names and dependencies alone.
  static orderOf(depsByLib: ReadonlyMap<string, readonly string[]>): string[] {
    const ordered: string[] = [];
    const placed = new Set<string>();
    const place = (libName: string) => {
      if (placed.has(libName) || !depsByLib.has(libName)) return;
      placed.add(libName);
      for (const dependency of (depsByLib.get(libName) ?? []).toSorted((a, b) => a.localeCompare(b))) place(dependency);
      ordered.push(libName);
    };
    for (const libName of [...depsByLib.keys()].sort((a, b) => a.localeCompare(b))) place(libName);
    return ordered;
  }

  static async fromExecutor(
    exec: LibExecutor,
    { refresh, startedLibs = new Set<string>() }: { refresh?: boolean; startedLibs?: Set<string> } = {},
  ): Promise<LibInfo> {
    const { workspaceRoot } = exec.workspace;
    const infos = LibInfo.infosOf(workspaceRoot);
    const existingLibInfo = infos.get(exec.name);
    if (existingLibInfo && (!refresh || startedLibs.has(exec.name))) return existingLibInfo;
    startedLibs.add(exec.name);

    const scanResult = await LibInfo.#scanOnce(exec);
    const libModule = await loadLibExecutor();
    await Promise.all(
      scanResult.libDeps
        .filter((libName) => !startedLibs.has(libName))
        .map((libName) => LibInfo.fromExecutor(libModule.LibExecutor.from(exec, libName), { refresh, startedLibs })),
    );
    const libInfo = new LibInfo(exec, scanResult);
    infos.set(exec.name, libInfo);
    LibInfo.#closeDependencies(workspaceRoot);
    LibInfo.#sortedLibIndicesByRoot.delete(workspaceRoot);
    return libInfo;
  }

  static async #scanOnce(exec: LibExecutor): Promise<LibScanResult> {
    const key = scanKeyOf(exec);
    let pending = LibInfo.#pendingScans.get(key);
    if (!pending) {
      pending = ScanInfo.getScanResult(exec).finally(() => LibInfo.#pendingScans.delete(key));
      LibInfo.#pendingScans.set(key, pending);
    }
    const scanResult = (await pending) as LibScanResult;
    return { ...scanResult, libDeps: [...scanResult.libDeps] };
  }

  //? A scope's generated files import the libs of its libs, so its own imports name them only from a second scan on.
  static #closeDependencies(workspaceRoot: string) {
    const infos = LibInfo.infosOf(workspaceRoot);
    const reachOf = (libInfo: LibInfo, reached = new Set<string>()) => {
      for (const libName of libInfo.scanResult.libDeps) {
        if (reached.has(libName)) continue;
        reached.add(libName);
        const dependency = infos.get(libName);
        if (dependency) reachOf(dependency, reached);
      }
      return reached;
    };
    for (const libInfo of infos.values()) libInfo.takeLibDeps(reachOf(libInfo));
  }

  constructor(exec: LibExecutor, scanResult: LibScanResult) {
    super(scanResult, exec.workspace.workspaceRoot);
    this.exec = exec;
    this.akanConfig = scanResult.akanConfig;
  }
  override getScanResult(): LibScanResult {
    return this.scanResult as LibScanResult;
  }

  getLibs() {
    return this.sortedLibs(this.scanResult.libDeps);
  }
  getLibInfo(libName: string) {
    if (!this.getScanResult().libDeps.includes(libName)) return undefined;
    if (!this.getLibs().includes(libName)) throw new Error(`LibInfo is invalid: ${libName}`);
    return LibInfo.infosOf(this.workspaceRoot).get(libName);
  }
  getLibInfos() {
    return this.sortedLibInfos(this.scanResult.libDeps);
  }
}

export class PkgInfo {
  readonly exec: PkgExecutor;
  readonly name: string;
  #scanResult: PkgScanResult;

  static async scanExecutor(exec: PkgExecutor) {
    const [tsconfig, rootPackageJson] = await Promise.all([exec.getTsConfig(), exec.workspace.getPackageJson()]);
    const scanner = await createDependencyScanner(exec);
    const npmSet = new Set(Object.keys({ ...rootPackageJson.dependencies, ...rootPackageJson.devDependencies }));
    const workspacePathOf = (resolve: string) => resolve.replace(/^\.\//, "");
    const pkgPathSet = new Set(
      Object.keys(tsconfig.compilerOptions.paths ?? {})
        .filter((path) =>
          tsconfig.compilerOptions.paths?.[path]?.some((resolve) => workspacePathOf(resolve).startsWith("pkgs/")),
        )
        .map((path) => path.replace("/*", "")),
    );
    const [npmDepSet, pkgPathDepSet] = await scanner.getImportSets([npmSet, pkgPathSet]);
    const pkgDeps = [...pkgPathDepSet]
      .map((path) => {
        const pathSplitLength = path.split("/").length;
        return workspacePathOf(tsconfig.compilerOptions.paths?.[path]?.[0] ?? "*")
          .split("/")
          .slice(1, 1 + pathSplitLength)
          .join("/");
      })
      .filter((pkg) => pkg !== exec.name);
    return { name: exec.name, pkgDeps, dependencies: [...npmDepSet] };
  }

  static #pkgInfos = new Map<string, PkgInfo>();
  static async fromExecutor(exec: PkgExecutor, options: { refresh?: boolean } = {}) {
    const existingPkgInfo = PkgInfo.#pkgInfos.get(scanKeyOf(exec));
    if (existingPkgInfo && !options.refresh) return existingPkgInfo;

    const scanResult = await PkgInfo.scanExecutor(exec);
    const pkgInfo = new PkgInfo(exec, scanResult);
    PkgInfo.#pkgInfos.set(scanKeyOf(exec), pkgInfo);
    return pkgInfo;
  }
  constructor(exec: PkgExecutor, scanResult: PkgScanResult) {
    this.exec = exec;
    this.name = exec.name;
    this.#scanResult = scanResult;
  }
  getScanResult() {
    return this.#scanResult;
  }
}

export class WorkspaceInfo {
  constructor(
    public readonly appInfos: Map<string, AppInfo> = new Map(),
    public readonly libInfos: Map<string, LibInfo> = new Map(),
    public readonly pkgInfos: Map<string, PkgInfo> = new Map(),
  ) {}

  static #workspaceInfos = new Map<string, WorkspaceInfo>();
  static async fromExecutor(exec: WorkspaceExecutor, options: { refresh?: boolean } = {}) {
    const existingWorkspaceInfo = WorkspaceInfo.#workspaceInfos.get(exec.workspaceRoot);
    if (existingWorkspaceInfo && !options.refresh) return existingWorkspaceInfo;

    const [appNames, libNames, pkgNames] = await Promise.all([exec.getApps(), exec.getLibs(), exec.getPkgs()]);
    const [appModule, libModule, pkgModule] = await Promise.all([
      import("../executors/appExecutor"),
      loadLibExecutor(),
      import("../executors/pkgExecutor"),
    ]);
    const [appInfos, libInfos, pkgInfos] = await Promise.all([
      Promise.all(appNames.map(async (appName) => await appModule.AppExecutor.from(exec, appName).scan())),
      Promise.all(libNames.map(async (libName) => await libModule.LibExecutor.from(exec, libName).scan())),
      Promise.all(pkgNames.map(async (pkgName) => await pkgModule.PkgExecutor.from(exec, pkgName).scan())),
    ]);
    const workspaceInfo = new WorkspaceInfo(
      new Map(appInfos.map((app) => [app.exec.name, app as AppInfo])),
      new Map(libInfos.map((lib) => [lib.exec.name, lib as LibInfo])),
      new Map(pkgInfos.map((pkg: PkgInfo) => [pkg.exec.name, pkg])),
    );
    WorkspaceInfo.#workspaceInfos.set(exec.workspaceRoot, workspaceInfo);
    return workspaceInfo;
  }
}
