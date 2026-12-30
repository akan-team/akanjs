import { existsSync } from "node:fs";
import { cp as cpEntry, lstat, mkdir, readdir as readDirEntries, realpath, rm, stat, symlink } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { AkanPlugin, AkanSyncContext } from "akanjs";
import {
  isRouteSourceFile,
  parseRouteModuleKey,
  trimSlashes,
  validatePageSourceFile,
  validateSubRoutePageKey,
} from "akanjs/common";
import { SSR_DEV_DIRNAME } from "akanjs/server/hmr/csrDevManifest";
import { ListenPort } from "akanjs/server/lifecycle/listenPort";
import { AkanAppConfig, AkanWorkers } from "../akanConfig";
import { AkanConfigKeys } from "../akanConfig/akanConfigKeys";
import { AppTimeZone } from "../akanConfig/appTimeZone";
import { getRootBoundarySegments, isRootBoundarySegments } from "../artifact/implicitRootLayout";
import { AppPublicEnv } from "../frontendBuild/appPublicEnv";
import type { RouteSourceInfo } from "../routeAnalysis/routeSourceValidator";
import { DateLocales } from "../transforms/dateLocales";
import { MacroStandIn } from "../transforms/macroStandIn";
import { CliError } from "../util/cliError";
import { FileSys } from "../util/fileSys";
import { BuildData } from "../workspace/buildData";
import { BuildLock } from "../workspace/buildLock";
import { DevEnv } from "../workspace/devEnv";
import type { AppInfo } from "../workspace/scanInfo";
import { execEmoji, Executor } from "./executor";
import { LibExecutor } from "./libExecutor";
import { type NamedExecutorOptions, SysExecutor } from "./sysExecutor";
import { WorkspaceExecutor } from "./workspaceExecutor";

export interface PageRoot {
  /** App-relative location of the route files, i.e. the symlink for a synced lib. */
  dir: string;
  /** Where the files actually live, which is what a file watcher reports. */
  realDir: string;
  /** Prefix that turns a `dir`-relative path into an app page key (empty for the app's own `page`). */
  keyPrefix: string;
}

export interface AppRouteSource {
  key: string;
  absPath: string;
  info: RouteSourceInfo;
}

export class AppExecutor extends SysExecutor {
  // Lazy: the validator pulls in `typescript` (~65MB resident).
  static #routeSourceValidator: typeof import("../routeAnalysis/routeSourceValidator").RouteSourceValidator | null =
    null;
  static async #getRouteSourceValidator() {
    AppExecutor.#routeSourceValidator ??= (await import("../routeAnalysis/routeSourceValidator")).RouteSourceValidator;
    return AppExecutor.#routeSourceValidator;
  }
  dist: Executor;
  override emoji = execEmoji.app;
  constructor({ workspace, name }: NamedExecutorOptions) {
    super({ workspace, name, type: "app" });
    this.dist = new Executor(`dist/${name}`, `${this.workspace.workspaceRoot}/dist/apps/${name}`);
  }
  static from(executor: SysExecutor | WorkspaceExecutor, name: string) {
    return new AppExecutor({ workspace: executor instanceof WorkspaceExecutor ? executor : executor.workspace, name });
  }
  #verifyBuild: boolean = false;
  //? `akan verify` builds apart: dist/apps/<app> may hold the full build someone is about to start or deploy.
  useVerifyDist() {
    this.dist = new Executor(`dist/verify/${this.name}`, `${this.workspace.workspaceRoot}/dist/verify/${this.name}`);
    this.#verifyBuild = true;
  }
  //* Not dev output: the downloaded `bin` sources, and caches whose entries name the akanjs and Bun that wrote them.
  //* `generated` holds what a build running beside this start compiles, `typecheck` what makes the next check short.
  static readonly #keptOnStart = [
    ...["cache", "generated", "typecheck"],
    //* The modules the first client build takes unchanged (`KeptRegistryModules`). The manifest beside them goes: with
    //* it a tab would load the last server's code.
    ...["graph.json", "modules"].map((name) => path.join("artifact", SSR_DEV_DIRNAME, name)),
  ].map((name) => path.join(".akan", name));
  //* Native builds moved to dist/native/<app>; the old folder may hold a signed release nobody uploaded yet.
  static readonly #legacyNative = path.join(".akan", "native");
  //* The server a desktop build stages, which `akan start` may take only from a build that is over.
  static readonly #desktopStage = path.join(".akan", "desktop");
  async #removeDevOutput(dir = ".akan") {
    const entries = await readDirEntries(this.getPath(dir)).catch(() => [] as string[]);
    await Promise.all(
      entries.map(async (name) => {
        const entry = path.join(dir, name);
        if (entry === AppExecutor.#legacyNative) {
          this.logger.warn(
            `apps/${this.name}/.akan/native holds native builds from before they moved to dist/native/${this.name}: upload any release waiting in its updates folders, then delete it.`,
          );
          return;
        }
        if (entry === AppExecutor.#desktopStage) {
          await BuildLock.runIfFree(this, async () => void (await this.removeDir(entry)));
          return;
        }
        if (AppExecutor.#keptOnStart.includes(entry)) return await this.#removeStaleTemps(entry);
        if (AppExecutor.#keptOnStart.some((kept) => kept.startsWith(`${entry}${path.sep}`) && this.#has(kept)))
          return await this.#removeDevOutput(entry);
        await this.removeDir(entry);
      }),
    );
  }
  #has(file: string): boolean {
    return existsSync(this.getPath(file));
  }
  //* A start killed between an atomic write and its rename leaves the `.tmp`; a younger one may be another start's.
  static readonly #staleTempMs = 60_000;
  async #removeStaleTemps(dir: string) {
    const root = this.getPath(dir);
    const names = await readDirEntries(root, { recursive: true }).catch(() => [] as string[]);
    await Promise.all(
      names
        .filter((name) => name.endsWith(".tmp"))
        .map(async (name) => {
          const file = path.join(root, name);
          const stats = await stat(file).catch(() => null);
          if (stats?.isFile() && Date.now() - stats.mtimeMs > AppExecutor.#staleTempMs) await rm(file, { force: true });
        }),
    );
  }
  getEnv() {
    return DevEnv.read().env;
  }
  /** `AKAN_DEV_PORT` pins it, else `PORT`; the derived port moves whenever an app directory appears or disappears. */
  async getDevPort() {
    for (const name of ["AKAN_DEV_PORT", "PORT"]) {
      const pinned = ListenPort.of(process.env[name], 0);
      if (ListenPort.isOne(pinned)) return pinned;
      if (pinned !== 0)
        throw new CliError(
          "refused",
          `${name}=${process.env[name]} is no port ${this.name} can run on. Set it to a whole number from 1 to ${ListenPort.highest}, or leave it out.`,
        );
    }
    const appNames = (await this.workspace.getApps()).sort((a, b) => a.localeCompare(b));
    const appIndex = Math.max(appNames.indexOf(this.name), 0);
    const derived = ListenPort.standard + appIndex + DevEnv.read().portOffset;
    if (ListenPort.isOne(derived)) return derived;
    throw new CliError(
      "refused",
      `PORT_OFFSET=${process.env.PORT_OFFSET} leaves ${this.name} no port from 1 to ${ListenPort.highest}: it is added to ${ListenPort.standard + appIndex}. Set a smaller one, or the port itself with AKAN_DEV_PORT.`,
    );
  }
  #commandEnv(): Record<string, string> {
    const { portOffset, repoName, serveDomain } = DevEnv.read();
    const PORT = (8282 + portOffset).toString();
    return {
      AKAN_PUBLIC_REPO_NAME: repoName,
      AKAN_PUBLIC_SERVE_DOMAIN: serveDomain,
      ...AppPublicEnv.ofApp(this.name),
      AKAN_WORKSPACE_ROOT: this.workspace.workspaceRoot,
      NODE_NO_WARNINGS: "1",
      PORT,
      AKAN_PUBLIC_CLIENT_PORT: PORT,
      ...(portOffset ? { AKAN_PUBLIC_SERVER_PORT: PORT } : {}),
    };
  }
  getCommandEnv(env: Record<string, string> = {}): Record<string, string> {
    return {
      ...process.env,
      ...this.#commandEnv(),
      ...(this.#akanConfig ? AppExecutor.#configEnvOf(this.#akanConfig) : {}),
      ...env,
    };
  }
  async getDatabaseModeEnv() {
    const akanConfig = await this.getConfig();
    return {
      AKAN_DATABASE_MODE: akanConfig.resolveDatabaseMode(),
      AKAN_DATABASE_MODES: akanConfig.database.modes.join(","),
    };
  }
  async getConfigEnv() {
    return AppExecutor.#configEnvOf(await this.getConfig());
  }
  static #configEnvOf(akanConfig: AkanAppConfig) {
    return { ...AppPublicEnv.ofConfig(akanConfig), ...AppTimeZone.env(akanConfig.i18n) };
  }
  async publishCommandEnv(type: "build" | "start", { image }: { image?: Record<string, string> } = {}) {
    const akanConfig = await this.getConfig();
    const databaseEnv = await this.getDatabaseModeEnv();
    const config = { ...AppPublicEnv.ofRoutes(akanConfig), ...AppPublicEnv.ofConfig(akanConfig) };
    const devPort = type === "start" ? (await this.getDevPort()).toString() : undefined;
    const command = {
      ...this.#commandEnv(),
      AKAN_COMMAND_TYPE: type,
      ...databaseEnv,
      //? Bun auto-loads `.env`, so NODE_ENV=production can arrive unexported and send the dev server to the production
      //? route cache. Set on `process.env` because the builder runs here and bakes NODE_ENV into its bundles.
      ...(devPort
        ? { NODE_ENV: "development", PORT: devPort, AKAN_PUBLIC_CLIENT_PORT: devPort, AKAN_PUBLIC_SERVER_PORT: devPort }
        : {}),
    };
    const publicEnv = AppPublicEnv.resolve({
      process: process.env,
      pin: DevEnv.publicEnvPin,
      command,
      image,
      config,
      // Ports and the operation mode are dropped: `define` would bake them in and outrank the container's own values.
      dropped: type === "build" ? AppPublicEnv.buildDropped : [],
    });
    const env = { ...AppPublicEnv.without(process.env), ...AppPublicEnv.without(command), ...publicEnv };
    //? `build` runs its phases in this process and `start` its host, which reads the route and database keys here.
    if (type === "build") {
      for (const key of Object.keys(AppPublicEnv.of(process.env))) if (!(key in publicEnv)) delete process.env[key];
      Object.assign(process.env, env);
    } else Object.assign(process.env, config, databaseEnv, { NODE_ENV: "development" });
    this.#publicEnv = publicEnv;
    return { env, publicEnv };
  }
  async prepareCommand(type: "build" | "start", published?: { env: Record<string, string> }) {
    const refusal = MacroStandIn.refusalOf(this.workspace.workspaceRoot);
    if (refusal) throw new CliError("refused", refusal);
    const akanConfig = await this.getConfig();
    const { env } = published ?? (await this.publishCommandEnv(type));
    if (this.hasScanInfo()) AkanWorkers.publish(await this.selectWorkers());
    const dateNotice = DateLocales.notice(akanConfig.i18n.locales);
    if (dateNotice) this.logger.warn(dateNotice);
    const unread = AkanConfigKeys.unreadPublicEnv(akanConfig.publicEnv, `apps/${this.name}/akan.config.ts`);
    if (unread) this.logger.warn(unread);
    if (type === "build") {
      //* `scanSync` read the route set unfiltered; drop the cache so build phases re-read it without dev-only routes.
      this.#excludeDevOnlyPages = true;
      this.#pageKeys = null;
      const leftData = await BuildData.clearAround(this.dist);
      if (leftData.length) this.logger.info(BuildData.notice(this.name, leftData));
      //? A verify build stops before anything reads these copies; the font optimizer falls back to the app's `public/`.
      if (!this.#verifyBuild) {
        await Promise.all([this.dist.mkdir("private"), this.dist.mkdir("public")]);
        //* Lib assets are symlinks, which neither the docker context nor the release tarball follows out of dist.
        //* Only the web router reads `public/`, so an api-only build leaves it out.
        await Promise.all([
          this.cp("private", `${this.dist.cwdPath}/private`, { dereference: true }),
          ...(akanConfig.web.ssr ? [this.cp("public", `${this.dist.cwdPath}/public`, { dereference: true })] : []),
        ]);
      }
    } else {
      await this.#removeDevOutput();
      //? `akan start` keeps the full dev surface: the incremental builder is also the file watcher.
      if (!akanConfig.web.ssr || !akanConfig.web.csr)
        this.logger.verbose(
          `akan.config.ts disables web.${!akanConfig.web.ssr ? "ssr" : "csr"}; \`akan start\` still serves it, \`akan build\` will not`,
        );
    }
    return { env };
  }
  #publicEnv: Readonly<Record<string, string>> | null = null;
  getPublicEnv(): Readonly<Record<string, string>> {
    this.#publicEnv ??= AppPublicEnv.resolve({ process: process.env, pin: DevEnv.publicEnvPin });
    return this.#publicEnv;
  }

  #akanConfig: AkanAppConfig | null = null;
  override async getConfig({ refresh }: { refresh?: boolean } = {}) {
    if (this.#akanConfig && !refresh) return this.#akanConfig;
    this.#akanConfig = await AkanAppConfig.from(this, { bustImportCache: refresh });
    return this.#akanConfig;
  }

  #pageKeys: string[] | null = null;
  #routeSources: AppRouteSource[] = [];
  #excludeDevOnlyPages = false;
  async getPageKeys({ refresh }: { refresh?: boolean } = {}): Promise<string[]> {
    if (this.#pageKeys && !refresh) return this.#pageKeys;
    const akanConfig = await this.getConfig();
    const glob = new Bun.Glob("**/*");
    const pageKeys: string[] = [];
    const owners = new Map<string, { absPath: string; fromLib: boolean }>();
    const devOnlyKeys = new Set<string>();
    const devOnlyDirs: string[] = [];
    const pageRoots = await this.getPageRoots();
    const routeSources: AppRouteSource[] = [];
    const refused: string[] = [];
    const libKeyPrefixes = pageRoots.map((root) => root.keyPrefix).filter(Boolean);
    for (const root of pageRoots) {
      if (!(await FileSys.dirExists(root.dir))) continue;
      for await (const rel of glob.scan({
        cwd: root.dir,
        absolute: false,
        onlyFiles: true,
      })) {
        const segments = rel.split(path.sep);
        if (segments.some((s) => s === "node_modules")) continue;
        const posix = `${root.keyPrefix}${segments.join("/")}`;
        //* A lib folder that is a copy rather than a link (the Windows fallback) is walked into from `page` too.
        if (!root.keyPrefix && libKeyPrefixes.some((prefix) => posix.startsWith(prefix))) continue;
        const absPath = path.join(root.dir, ...segments);
        validatePageSourceFile(posix, { filePath: absPath });
        if (!isRouteSourceFile(posix)) continue;
        const key = `./${posix}`;
        validateSubRoutePageKey(key, akanConfig.basePaths, {
          appName: this.name,
          filePath: absPath,
        });
        const parsed = parseRouteModuleKey(key);
        if (parsed.isInternalRootLayout) {
          throw new Error(`[route-convention] __root_layout is reserved for Akan.js generated root layout: ${absPath}`);
        }
        const fromLib = !!root.keyPrefix;
        const routeId = `${parsed.kind}:${parsed.pattern}`;
        const owner = owners.get(routeId);
        //* App-owned routes may collide (two groups, one pattern); a synced lib cannot see the other side.
        if (owner && (owner.fromLib || fromLib)) {
          throw new Error(
            `[route-convention] duplicate ${parsed.kind} route "${parsed.pattern}" in app "${this.name}":\n- ${owner.absPath}\n- ${absPath}`,
          );
        }
        if (!owner) owners.set(routeId, { absPath, fromLib });
        const layoutSegments = getRootBoundarySegments(key);
        const isRootLayout = layoutSegments !== null && isRootBoundarySegments(layoutSegments, akanConfig.basePaths);
        const routeSource = await Bun.file(absPath).text();
        const validator = await AppExecutor.#getRouteSourceValidator();
        if (parsed.kind === "overrides") validator.validateOverridesSourceExports(routeSource, absPath);
        else {
          const read = validator.tryRouteSourceExports(routeSource, absPath, parsed.kind, {
            rootLayout: isRootLayout,
            pattern: parsed.pattern,
          });
          if ("refusal" in read) {
            const shown = path.relative(this.workspace.workspaceRoot, absPath).split(path.sep).join("/");
            refused.push(read.refusal.replaceAll(absPath, () => shown));
            continue;
          }
          const { info } = read;
          routeSources.push({ key, absPath, info });
          if (info.devOnly) {
            devOnlyKeys.add(key);
            //* A dev-only layout takes its whole subtree, or its pages would ship without their chrome.
            if (parsed.kind === "layout") devOnlyDirs.push(key.replace(/[^/]+$/, ""));
          }
        }
        pageKeys.push(key);
      }
    }
    //? All at once: an app that moves its pages to a new convention would otherwise learn of them one sync at a time.
    if (refused.length) throw new Error(refused.sort().join("\n"));
    pageKeys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    this.#routeSources = routeSources.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    this.#pageKeys = this.#excludeDevOnlyPages ? this.#dropDevOnlyPages(pageKeys, devOnlyKeys, devOnlyDirs) : pageKeys;
    return this.#pageKeys;
  }
  /** Each page and layout file `getPageKeys` read, with what its chain declares; overrides files are not listed. */
  async getRouteSources({ refresh }: { refresh?: boolean } = {}): Promise<AppRouteSource[]> {
    await this.getPageKeys({ refresh });
    return this.#routeSources;
  }
  #dropDevOnlyPages(pageKeys: string[], devOnlyKeys: Set<string>, devOnlyDirs: string[]): string[] {
    if (!devOnlyKeys.size) return pageKeys;
    const isDevOnly = (key: string) => devOnlyKeys.has(key) || devOnlyDirs.some((dir) => key.startsWith(dir));
    const dropped = pageKeys.filter(isDevOnly);
    this.verbose(`[route] excluded ${dropped.length} dev-only route file(s) from the build: ${dropped.join(", ")}`);
    return pageKeys.filter((key) => !isDevOnly(key));
  }
  /** Lib roots are the `syncPages` symlinks, listed because neither Bun's glob nor TS `include` crosses one. */
  async getPageRoots(): Promise<PageRoot[]> {
    const akanConfig = await this.getConfig();
    const pageDir = `${this.cwdPath}/page`;
    const roots: PageRoot[] = [{ dir: pageDir, realDir: pageDir, keyPrefix: "" }];
    for (const parent of AppExecutor.#pageLibParents(akanConfig.basePaths)) {
      const libsDir = `${pageDir}/${parent}${AppExecutor.#pageLibsDir}`;
      const entries = await readDirEntries(libsDir).catch(() => [] as string[]);
      for (const entry of entries.sort()) {
        const dir = `${libsDir}/${entry}`;
        if (!(await FileSys.dirExists(dir))) continue;
        roots.push({ dir, realDir: await realpath(dir), keyPrefix: `${parent}${AppExecutor.#pageLibsDir}/${entry}/` });
      }
    }
    return roots;
  }
  setPageKeys(pageKeys: string[]) {
    this.#pageKeys = pageKeys;
  }

  static readonly #pageLibsDir = "(libs)";
  static #pageLibParents(basePaths: Iterable<string>): string[] {
    const parents = [...basePaths].map((basePath) => `${basePath}/`);
    return parents.length ? parents : [""];
  }
  /** Whether the linked page set changed, which makes the app's route keys stale. */
  async syncPages(libDeps: string[]): Promise<boolean> {
    const akanConfig = await this.getConfig();
    const parents = AppExecutor.#pageLibParents(akanConfig.basePaths);
    const appLibs = await this.#resolvePageLibs(akanConfig.syncPageLibs, libDeps);
    const libsOf = new Map<string, string[]>();
    for (const parent of parents) {
      const basePath = parent.slice(0, -1);
      const routeLibs = akanConfig.routes.find(
        (route) => route.syncPageLibs !== undefined && trimSlashes(route.basePath ?? "") === basePath,
      )?.syncPageLibs;
      libsOf.set(parent, routeLibs === undefined ? appLibs : await this.#resolvePageLibs(routeLibs, libDeps, basePath));
    }
    //* Not `getPageRoots`: it drops links whose target is gone, exactly the ones a sync must clean up.
    const linked = (
      await Promise.all(
        parents.map(async (parent) => {
          const libsDir = `${this.cwdPath}/page/${parent}${AppExecutor.#pageLibsDir}`;
          const entries = await readDirEntries(libsDir).catch(() => [] as string[]);
          return entries.map((entry) => `${parent}${AppExecutor.#pageLibsDir}/${entry}/`);
        }),
      )
    ).flat();
    const wanted = [...libsOf].flatMap(([parent, libs]) =>
      libs.map((lib) => `${parent}${AppExecutor.#pageLibsDir}/(${lib})/`),
    );
    //* A copy — the Windows fallback when a junction is refused — does not follow its lib, so only links are current.
    const isLink = async (key: string) =>
      (await lstat(`${this.cwdPath}/page/${key.slice(0, -1)}`).catch(() => null))?.isSymbolicLink() ?? false;
    if (linked.sort().join(",") === wanted.sort().join(",") && (await Promise.all(linked.map(isLink))).every(Boolean))
      return false;
    await Promise.all(
      parents.map((parent) => this.removeDir(`${this.cwdPath}/page/${parent}${AppExecutor.#pageLibsDir}`)),
    );
    for (const [parent, libs] of libsOf) {
      if (!libs.length) continue;
      const libsDir = `${this.cwdPath}/page/${parent}${AppExecutor.#pageLibsDir}`;
      await this.mkdir(libsDir);
      await Promise.all(
        libs.map((lib) =>
          AppExecutor.#linkLibAsset(`${this.workspace.workspaceRoot}/libs/${lib}/page`, `${libsDir}/(${lib})`),
        ),
      );
    }
    this.#pageKeys = null;
    return true;
  }
  async #resolvePageLibs(syncPageLibs: string[] | boolean, libDeps: string[], basePath?: string): Promise<string[]> {
    if (!syncPageLibs) return [];
    const owner = basePath === undefined ? `app "${this.name}"` : `app "${this.name}"'s route "${basePath}"`;
    const hasPageDir = async (lib: string) =>
      await FileSys.dirExists(`${this.workspace.workspaceRoot}/libs/${lib}/page`);
    if (syncPageLibs === true) {
      const libs: string[] = [];
      for (const lib of libDeps) if (await hasPageDir(lib)) libs.push(lib);
      return libs;
    }
    for (const lib of syncPageLibs) {
      if (!libDeps.includes(lib))
        throw new Error(
          `[syncPageLibs] ${owner} lists lib "${lib}" but the app does not depend on it (deps: ${libDeps.join(", ") || "none"})`,
        );
      if (!(await hasPageDir(lib)))
        throw new Error(`[syncPageLibs] ${owner} lists lib "${lib}" but libs/${lib}/page does not exist`);
    }
    return [...syncPageLibs];
  }
  async syncAssets(libDeps: string[]) {
    await Promise.all((["public", "private"] as const).map((facet) => this.#syncLibAssets(facet, libDeps)));
  }
  async #syncLibAssets(facet: "public" | "private", libDeps: string[]) {
    const libLinkPath = `${this.cwdPath}/${facet}/libs`;
    await this.removeDir(libLinkPath);
    const targetDeps = [] as string[];
    for (const dep of libDeps) {
      if (await this.exists(`${this.workspace.workspaceRoot}/libs/${dep}/${facet}`)) targetDeps.push(dep);
    }
    if (!targetDeps.length) return;
    await this.mkdir(libLinkPath);
    await Promise.all(
      targetDeps.map((dep) =>
        AppExecutor.#linkLibAsset(`${this.workspace.workspaceRoot}/libs/${dep}/${facet}`, `${libLinkPath}/${dep}`),
      ),
    );
  }
  static async #linkLibAsset(targetPath: string, linkPath: string) {
    //* Relative, so it survives a remount (containers, CI); a Windows junction needs an absolute target.
    const isWindows = process.platform === "win32";
    try {
      const target = isWindows ? targetPath : path.relative(path.dirname(linkPath), targetPath);
      await symlink(target, linkPath, isWindows ? "junction" : "dir");
    } catch (error) {
      if (!isWindows) throw error;
      await mkdir(linkPath, { recursive: true });
      await cpEntry(targetPath, linkPath, { recursive: true, dereference: true, force: true });
    }
  }
  async scanSync({ refresh = false, write = true }: { refresh?: boolean; write?: boolean } = {}) {
    const scanInfo = (await this.scan({
      refresh,
      write,
      writeLib: write,
    })) as AppInfo;
    if (write) await this.syncAssets(scanInfo.getScanResult().libDeps);
    //* `scan` read the routes off the page tree this sync may be about to change, so re-read them.
    if (write && (await this.syncPages(scanInfo.getScanResult().libDeps))) {
      scanInfo.setRoutes(await this.getPageKeys({ refresh: true }));
      await this.writeJson("akan.app.json", scanInfo.getScanResult());
    }
    if (write) await this.#runPluginSyncAssets();
    return scanInfo;
  }
  async #runPluginSyncAssets() {
    const plugins = await this.collectPlugins();
    if (!plugins.some((plugin) => plugin.syncAssets)) return;
    const ctx = this.#makeSyncContext();
    for (const plugin of plugins) await plugin.syncAssets?.(ctx);
  }
  #makeSyncContext(): AkanSyncContext {
    return {
      appName: this.name,
      appPath: this.cwdPath,
      executor: this,
      getPath: (rel) => this.getPath(rel),
      fileExists: (rel) => FileSys.fileExists(this.getPath(rel)),
      readFile: (rel) => this.readFile(rel),
      writeFile: async (rel, content, opts) => {
        await this.writeFile(rel, content, opts);
      },
      readEnvClient: async () => {
        const envClientPath = path.join(this.cwdPath, "env", "env.client.ts");
        if (!(await FileSys.fileExists(envClientPath))) return null;
        try {
          const envUrl = pathToFileURL(envClientPath);
          envUrl.searchParams.set("t", String(Date.now()));
          const envModule = (await import(envUrl.href)) as { env?: Record<string, unknown> };
          return envModule.env ?? null;
        } catch {
          return null;
        }
      },
    };
  }
  async collectPlugins(): Promise<AkanPlugin[]> {
    const scanInfo = (await this.scan({ write: false })) as AppInfo;
    const libDeps = scanInfo.getLibs();
    const appConfig = await this.getConfig();
    const collected: AkanPlugin[] = [...appConfig.plugins];
    for (const libName of libDeps) {
      const libConfig = await LibExecutor.from(this, libName)
        .getConfig()
        .catch(() => null);
      if (libConfig) collected.push(...libConfig.plugins);
    }
    const seen = new Set<string>();
    return collected.filter((plugin) => {
      if (seen.has(plugin.name)) return false;
      seen.add(plugin.name);
      return true;
    });
  }
}
