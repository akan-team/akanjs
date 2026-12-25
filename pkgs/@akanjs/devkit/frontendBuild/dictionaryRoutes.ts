import { readFileSync } from "node:fs";
import path from "node:path";
import type { DictionaryTextKind } from "akanjs/client/dictionaryTextGroup";
import { Glob } from "bun";
import type { App } from "../command";
import { type DictionaryKeyRead, DictionaryKeys } from "../routeAnalysis/dictionaryKeys";
import { DictionaryTextKinds } from "../routeAnalysis/dictionaryTextKinds";
import type { TranslatorPass, TranslatorTakers } from "../routeAnalysis/translatorPasses";
import { ModelReference } from "../transforms/modelReference";
import { RouteRuntime } from "../transforms/routeRuntime";
import { StoreBootstrap } from "../transforms/storeBootstrap";
import type { ClientEntryDiscovery, ClientModuleImport } from "./clientBuildTypes";
import { DictionaryAssetBuilder } from "./dictionaryAssetBuilder";
import { DictionaryConstants } from "./dictionaryConstants";
import { RouteHandoffs } from "./routeHandoffs";

export interface DictionaryRouteUnread {
  file: string;
  line?: number;
  why: string;
}

export interface DictionaryRouteRead {
  //? Every group the route's client modules can show, a superset: names no dictionary holds are dropped when packed.
  groups: string[];
  api: boolean;
  //? Set when the route's keys could not all be read: `groups` then holds every module's labels (`everyModule`), or
  //? nothing where any text at all can show, and the route loads the whole page dictionary.
  whole: DictionaryRouteUnread | null;
  //? Every key that could not be read, not only the first: a route is cut once none is left.
  unread: DictionaryRouteUnread[];
  //? The files it opens by `import()` whose texts come with them, read apart: `groups` holds none of theirs.
  late?: string[];
  //? Whether any of its files can put a text on the screen: `groups` holds too much where none can.
  shows: boolean;
}

export interface DictionaryRouteInput {
  entries: readonly string[];
  serverModules?: readonly string[];
  references?: readonly string[];
}

interface RouteReading {
  names: Set<string>;
  modules: Set<string>;
  kinds: Set<DictionaryTextKind>;
  api: boolean;
  whole: DictionaryRouteUnread | null;
  isEveryModule: boolean;
  isAnyText: boolean;
  unread: DictionaryRouteUnread[];
  late: Set<string>;
  shows: boolean;
  passed: { file: string; fileName: string; pass: TranslatorPass }[];
  takers: Map<string, TranslatorTakers>;
}

//? Development's graph links the whole runtime, so a file importing it is asked which module pieces it would load.
export type DictionaryPiecesOf = (absPath: string, source: string) => { perModule: boolean; pieces: string[] } | null;

export interface DictionaryRoutesOptions {
  importsByModule: ReadonlyMap<string, readonly ClientModuleImport[]>;
  constants: DictionaryConstants;
  piecesOf?: DictionaryPiecesOf;
  //? The descriptions some code of the app passes along as a key instead of translating it: what data can name.
  descriptionsInData?: () => readonly string[];
  //? The files whose `import()` waits for their own texts: where one is opened late, its texts are not the opener's.
  lateTexts?: { has: (file: string) => boolean };
}

const scoped = /^(?:apps|libs)\/[^/]+\//;
const piece = /^((?:apps|libs)\/[^/]+)\/lib\/__client\/([^/_.][^/.]*)\.(st|fetch|ref)(?:\.ts)?$/;
const wholeRuntime = /^(?:apps|libs)\/[^/]+\/lib\/(?:st|useClient)\.ts$/;
//? Its error keys are thrown, so the browser learns of one from a failed call, not from a prop.
const descriptionKey = /desc["'`]/;
const srvkit = /^(?:apps|libs)\/[^/]+\/srvkit\//;
const noTexts = /\.(?:constant|dictionary|document|service|signal)\.ts$/;
const generated = /^(?:apps|libs)\/[^/]+\/(?:lib\/[^/]+\.ts$|client\.ts$|server\.ts$|\.akan\/)/;
//? Every page shows the framework's own texts: buttons, empty states, confirmations, validation messages.
const frameworkGroups = ["base"];
const maxAliases = 8;
const { everyModule, named } = DictionaryTextKinds;

export class DictionaryRoutes {
  readonly #workspaceRoot: string;
  readonly #options: DictionaryRoutesOptions;
  readonly #reads = new Map<string, { source: string; read: DictionaryKeyRead }>();

  constructor(workspaceRoot: string, options: DictionaryRoutesOptions) {
    this.#workspaceRoot = workspaceRoot;
    this.#options = options;
  }

  static get frameworkGroups(): readonly string[] {
    return frameworkGroups;
  }

  static async forApp(
    workspaceRoot: string,
    appScope: string,
    options: Omit<DictionaryRoutesOptions, "constants">,
    runtime?: RouteRuntime | null,
  ): Promise<DictionaryRoutes> {
    const table = runtime === undefined ? await RouteRuntime.read(workspaceRoot, appScope).catch(() => null) : runtime;
    const scopes = table?.table.layers.map(({ scope }) => scope) ?? [appScope];
    const appScopes = [...new Set([appScope, ...scopes])];
    const constants = await DictionaryConstants.read(workspaceRoot, appScopes);
    let known: string[] | undefined;
    const descriptionsInData = () => (known ??= DictionaryRoutes.#descriptionsInData(workspaceRoot, appScopes));
    return new DictionaryRoutes(workspaceRoot, { descriptionsInData, ...options, constants });
  }

  static #descriptionsInData(workspaceRoot: string, scopes: readonly string[]): string[] {
    const groups = new Set<string>();
    for (const scope of scopes)
      for (const rel of new Glob("{common,lib,page,srvkit,ui,webkit}/**/*.{ts,tsx}").scanSync({
        cwd: path.join(workspaceRoot, scope),
      })) {
        if (rel.endsWith(".dictionary.ts") || generated.test(`${scope}/${rel}`)) continue;
        const source = readFileSync(path.join(workspaceRoot, scope, rel), "utf8");
        if (!descriptionKey.test(source)) continue;
        const { propNames, propKinds } = DictionaryKeys.read(source, `${scope}/${rel}`);
        for (const name of propNames) if (DictionaryTextKinds.isOf(name, "desc")) groups.add(name);
        if (propKinds.includes("desc")) groups.add(named(everyModule, "desc"));
      }
    return [...groups];
  }

  //? Development reads a route as it builds, from the SSR bundle standing in for the browser's, whose graph links the
  //? whole runtime; the constants are read again each time, as saving one restarts no builder.
  static async ofBuiltRoute(
    app: App,
    route: {
      seeds: string[];
      entries: readonly string[];
      importsByModule: ReadonlyMap<string, readonly ClientModuleImport[]>;
      discovery: ClientEntryDiscovery;
    },
  ): Promise<string[] | null> {
    const { workspaceRoot } = app.workspace;
    const unbuilt = route.entries.find((entry) => !route.importsByModule.has(path.resolve(entry)));
    if (unbuilt) {
      const fileName = path.relative(workspaceRoot, unbuilt).split(path.sep).join("/");
      app.verbose(`[dictionary] the route loads the whole page dictionary: this builder has not bundled ${fileName}`);
      return null;
    }
    const appScope = `apps/${app.name}`;
    const runtime = await RouteRuntime.read(workspaceRoot, appScope).catch(() => null);
    const piecesOf: DictionaryPiecesOf | undefined = runtime
      ? (absPath, source) => runtime.transform(source, absPath)
      : undefined;
    const reader = await DictionaryRoutes.forApp(
      workspaceRoot,
      appScope,
      { importsByModule: route.importsByModule, ...(piecesOf ? { piecesOf } : {}) },
      runtime,
    );
    const { discovery } = route;
    const serverModules =
      "serverModules" in discovery && typeof discovery.serverModules === "function"
        ? await (discovery.serverModules as (seeds: string[]) => Promise<string[]>)(route.seeds)
        : [];
    const handoffs = await DictionaryRoutes.#handoffsOf(app, runtime);
    const entries = await DictionaryRoutes.handedEntries(route.entries, serverModules, handoffs);
    const read = reader.read({ entries, serverModules });
    if (read.whole)
      app.verbose(`[dictionary] the route loads the whole page dictionary: ${DictionaryRoutes.pinned(read.whole)}`);
    return read.whole ? null : read.groups;
  }

  //? Development's root layout imports every model's reference; production keeps those a server module hands over.
  static async handedEntries(
    entries: readonly string[],
    serverModules: string[],
    handoffs: RouteHandoffs | null,
  ): Promise<readonly string[]> {
    if (!handoffs) return entries;
    const { referenceFiles } = await handoffs.read(serverModules);
    return [...new Set([...entries.filter((entry) => !ModelReference.isFile(entry)), ...referenceFiles])];
  }

  static async #handoffsOf(app: App, runtime: RouteRuntime | null): Promise<RouteHandoffs | null> {
    if (!runtime || (await StoreBootstrap.scopeOf(app)) !== "page") return null;
    const { workspaceRoot } = app.workspace;
    return new RouteHandoffs(workspaceRoot, runtime, await ModelReference.filesOf(workspaceRoot, `apps/${app.name}`));
  }

  static pinned({ file, line, why }: DictionaryRouteUnread): string {
    return `${file}${line ? `:${line}` : ""} ${why}`;
  }

  read({ entries, serverModules = [], references = [] }: DictionaryRouteInput): DictionaryRouteRead {
    const names = new Set<string>(frameworkGroups);
    const modules = new Set<string>(references);
    const kinds = new Set<DictionaryTextKind>();
    const route: RouteReading = {
      names,
      modules,
      kinds,
      api: false,
      whole: null,
      isEveryModule: false,
      isAnyText: false,
      unread: [],
      late: new Set(),
      shows: serverModules.length > 0,
      passed: [],
      takers: new Map(),
    };
    const queue = entries.map((entry) => path.resolve(entry));
    const visited = new Set<string>();
    for (let file = queue.pop(); file !== undefined && !route.isAnyText; file = queue.pop()) {
      if (visited.has(file)) continue;
      visited.add(file);
      const fileName = this.#fileNameOf(file);
      const pieceOf = fileName.match(piece);
      if (pieceOf?.[2]) {
        modules.add(pieceOf[2]);
        route.shows = true;
      }
      if (wholeRuntime.test(fileName)) {
        if (this.#options.piecesOf) continue;
        route.whole ??= { file: fileName, why: "loads every module's client runtime" };
        route.isEveryModule = true;
        route.shows = true;
      }
      if (noTexts.test(fileName)) continue;
      if (scoped.test(fileName) && !pieceOf && !generated.test(fileName))
        this.#readClient(file, fileName, route, queue);
      for (const { path: imported, lazy } of this.#options.importsByModule.get(file) ?? [])
        if (lazy && this.#options.lateTexts?.has(imported)) this.#leaveLate(imported, route);
        else queue.push(imported);
    }
    this.#readPassed(route);
    for (const file of serverModules) {
      if (route.isAnyText) break;
      const fileName = this.#fileNameOf(file);
      if (!scoped.test(fileName) || noTexts.test(fileName) || generated.test(fileName)) continue;
      const read = this.#readOf(file, fileName)?.read;
      if (read?.anyModule) DictionaryRoutes.#showsAnyText(route, fileName, read.anyModule);
      const isAdapter = srvkit.test(fileName);
      for (const name of read?.propNames ?? []) if (!isAdapter || DictionaryTextKinds.isLabels(name)) names.add(name);
      if (!isAdapter) for (const kind of read?.propKinds ?? []) kinds.add(kind);
    }
    const { unread } = route;
    const { shows } = route;
    const late = route.late.size ? { late: [...route.late].sort() } : {};
    if (route.isAnyText) return { groups: [], api: route.api, whole: route.whole, unread, shows, ...late };
    const { constants } = this.#options;
    for (const module of modules) for (const group of constants.reachOf(module)) names.add(group);
    if (route.isEveryModule || unread.length > 0) names.add(everyModule);
    if (unread.length > 0) {
      names.add(named(everyModule, "error"));
      for (const name of this.#options.descriptionsInData?.() ?? [named(everyModule, "desc")]) names.add(name);
    }
    const labels = [...names].filter(DictionaryTextKinds.isLabels);
    for (const kind of kinds) for (const name of labels) names.add(named(name, kind));
    if (route.api) names.add(DictionaryAssetBuilder.apiGroup);
    return { groups: [...names].sort(), api: route.api, whole: route.whole, unread, shows, ...late };
  }

  #readClient(file: string, fileName: string, route: RouteReading, queue: string[]) {
    const known = this.#readOf(file, fileName);
    if (!known) return;
    const { read, source } = known;
    for (const unread of read.unread) DictionaryRoutes.#showsUnreadKey(route, { file: fileName, ...unread });
    for (const pass of read.passed) route.passed.push({ file, fileName, pass });
    route.takers.set(file, read.takers);
    route.shows ||= read.shows;
    if (read.anyModule) DictionaryRoutes.#showsAnyText(route, fileName, read.anyModule);
    for (const name of read.names) route.names.add(name);
    for (const kind of read.anyKinds) route.kinds.add(kind);
    for (const name of read.classNames)
      for (const group of this.#options.constants.groupsOfClass(name)) route.modules.add(group);
    route.api ||= read.api;
    const { piecesOf } = this.#options;
    const readsWhole = (this.#options.importsByModule.get(file) ?? []).some(({ path: imported }) =>
      wholeRuntime.test(this.#fileNameOf(imported)),
    );
    if (!piecesOf || !readsWhole) return;
    const routed = piecesOf(file, source);
    if (routed && !routed.perModule) {
      route.whole ??= { file: fileName, why: "needs every module's client runtime" };
      route.isEveryModule = true;
    }
    for (const loaded of routed?.pieces ?? []) {
      const [, scope, module, role] = loaded.match(piece) ?? [];
      if (!scope || !module) continue;
      route.modules.add(module);
      route.shows = true;
      if (role === "st")
        for (const dir of [module, `_${module}`])
          queue.push(path.join(this.#workspaceRoot, scope, "lib", dir, `${module}.store.ts`));
    }
  }

  //? The opener may hand it a translator: whether it takes one is told by its own exports.
  #leaveLate(file: string, route: RouteReading) {
    route.late.add(file);
    const takers = this.#readOf(file, this.#fileNameOf(file))?.read.takers;
    if (takers) route.takers.set(file, takers);
  }

  static #showsUnreadKey(route: RouteReading, unread: DictionaryRouteUnread) {
    if (route.unread.length === 0) route.whole = unread;
    route.unread.push(unread);
  }

  //? A function a file hands its translator to is one of the route's own files, so the keys it shows are read there,
  //? once it takes it under the name read as a translator.
  #readPassed(route: RouteReading) {
    for (const { file, fileName, pass } of route.passed) {
      const { line, text, to, at } = pass;
      if (this.#isTaken(route.takers, file, to, at)) continue;
      const why = `${text}, and no file it imports exports ${to} with a parameter named \`l\` there`;
      DictionaryRoutes.#showsUnreadKey(route, { file: fileName, line, why });
    }
  }

  //? The nearest files exporting the name, past the barrels between: another page's function may be named the same.
  #isTaken(takers: ReadonlyMap<string, TranslatorTakers>, from: string, to: string, at: string, depth = 0): boolean {
    if (depth > maxAliases) return false;
    const { importsByModule } = this.#options;
    const seen = new Set([from]);
    for (let level = [from]; level.length;) {
      level = level
        .flatMap((file) => (importsByModule.get(file) ?? []).map(({ path: imported }) => imported))
        .filter((file) => !seen.has(file) && !!seen.add(file));
      const found = level.flatMap((file) => {
        const taker = Object.hasOwn(takers.get(file) ?? {}, to) ? takers.get(file)?.[to] : undefined;
        return taker ? [{ file, taker }] : [];
      });
      if (found.length)
        return found.every(({ file, taker }) =>
          "same" in taker ? this.#isTaken(takers, file, taker.same, at, depth + 1) : taker.at.includes(at),
        );
    }
    return false;
  }

  static #showsAnyText(route: RouteReading, file: string, why: string) {
    route.whole = { file, why };
    route.isAnyText = true;
  }

  #readOf(file: string, fileName: string) {
    let source: string;
    try {
      source = readFileSync(file, "utf8");
    } catch {
      return null;
    }
    const known = this.#reads.get(file);
    if (known?.source === source) return known;
    const { constants } = this.#options;
    const staticKeys = (className: string, member: string) => constants.staticKeysOf(className, member);
    const next = { source, read: DictionaryKeys.read(source, fileName, staticKeys) };
    this.#reads.set(file, next);
    return next;
  }

  #fileNameOf(absPath: string) {
    return path.relative(this.#workspaceRoot, absPath).split(path.sep).join("/");
  }
}
