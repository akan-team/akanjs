import { CSR_DEV_KEPT_PATCHES } from "../csrDevManifest";
import { CsrDevRuntimeError } from "./csrDevRuntimeError";
import type {
  CsrAcceptCallback,
  CsrDevRuntimeApi,
  CsrDevRuntimeHost,
  CsrModuleFactory,
  CsrScriptElement,
  CsrUpdateMessage,
  LibraryStart,
  RefreshRuntime,
} from "./csrDevRuntimeTypes";
import { compiledFromEsm, csrModuleIdOf, providedNamespaceOf, reExport, toESM } from "./csrInterop";
import { collectOutdated, disposeModules, type OutdatedPlan } from "./csrModuleGraph";
import { ModuleRecord } from "./csrModuleRecord";
import { exportEntriesOf, isRefreshComponent, refreshFamilyOf } from "./csrRefreshBoundary";

export class CsrDevRegistry implements CsrDevRuntimeApi {
  static readonly #maxInvalidateRounds = 8;
  //? Past this many missed generations a reload is cheaper than applying each patch in turn; it is also as many patches
  //? as the artifact writer keeps, so none of them is fetched only to find it pruned.
  static readonly #maxCatchUp = CSR_DEV_KEPT_PATCHES;
  readonly #host: CsrDevRuntimeHost;
  #factories = new Map<string, CsrModuleFactory>();
  #waiters = new Map<string, (() => void)[]>();
  //? Modules RSDW required for a payload's client references: nothing in the registry imports them.
  #roots = new Set<string>();
  #started = false;
  #startFailed = false;
  //? Modules whose failure reached the page: the cache drops them, so an update defining one again re-runs nothing.
  #failed = new Set<string>();
  #library: { vendorFile?: string; epoch?: number } = {};
  #target = 0;
  #early: CsrUpdateMessage[] = [];
  #helperFactories = new Map<string, () => Record<string, unknown>>();
  #helperValues = new Map<string, Record<string, unknown>>();
  #cache = new Map<string, ModuleRecord>();
  #hotData = new Map<string, Record<string, unknown>>();
  #refresh: RefreshRuntime | null = null;
  #refreshTimer: unknown = null;
  #generation = 0;
  #executed: string[] = [];
  #patchQueue: Promise<void> = Promise.resolve();
  #settling: Promise<void> = Promise.resolve();
  #reloading = false;
  #markStarted: () => void = () => undefined;
  readonly #whenStarted = new Promise<void>((resolve) => {
    this.#markStarted = resolve;
  });
  readonly toESM = toESM;
  readonly compiledFromEsm = compiledFromEsm;
  readonly reExport = reExport;

  constructor(host: CsrDevRuntimeHost) {
    this.#host = host;
  }

  get generation() {
    return this.#generation;
  }

  define(id: string, factory: CsrModuleFactory) {
    this.#factories.set(id, factory);
    this.#settleWaiters([id]);
  }

  //? Bun repeats its interop helpers in every module; the bundle defines each distinct set once and modules share it.
  defineHelpers(hash: string, factory: () => Record<string, unknown>) {
    if (!this.#helperFactories.has(hash)) this.#helperFactories.set(hash, factory);
  }

  helpers(hash: string) {
    const cached = this.#helperValues.get(hash);
    if (cached) return cached;
    const factory = this.#helperFactories.get(hash);
    if (!factory) throw new CsrDevRuntimeError("helpersMissing", `[akan-csr] no helpers registered as ${hash}`);
    const value = factory();
    this.#helperValues.set(hash, value);
    return value;
  }

  start({ generation, refresh }: { generation: number; refresh: string }) {
    const script = this.#host.document.currentScript as CsrScriptElement | null;
    const entry = script?.dataset.akanCsrEntry;
    if (!entry)
      throw new CsrDevRuntimeError("entryMissing", "[akan-csr] the app script carries no data-akan-csr-entry");
    this.#generation = generation;
    this.#run(entry, () => {
      const runtime = this.#load(refresh).exports as RefreshRuntime;
      // Before the entry runs: react-dom looks for the DevTools hook once, when it is first evaluated.
      runtime.injectIntoGlobalHook(this.#host);
      this.#refresh = runtime;
    });
  }

  //? The page's own HMR script already put this refresh runtime into React's hook; a second inject would wrap it.
  startLibrary({ generation, refresh, bootstrap, vendorFile, epoch }: LibraryStart) {
    this.#library = { vendorFile, epoch };
    this.#generation = generation;
    this.#run(bootstrap, () => {
      this.#refresh = this.#load(refresh).exports as RefreshRuntime;
    });
  }

  //? An entry that throws leaves no module to patch, so any newer update then reloads onto the fixed code.
  #run(entry: string, loadRefresh: () => void) {
    try {
      loadRefresh();
      this.#load(entry);
    } catch (error) {
      this.#startFailed = true;
      throw error;
    } finally {
      this.#begin();
    }
  }

  provide(id: string, namespace: unknown) {
    if (this.#cache.has(id)) return;
    const record = new ModuleRecord(id, undefined);
    record.exports = providedNamespaceOf(namespace);
    this.#cache.set(id, record);
  }

  require(id: string) {
    this.#roots.add(id);
    return this.#surfaced(id, () => this.#load(id)).exports;
  }

  //? Recorded where a failure reaches the page: a require from the RSC payload, or a dynamic import, whose importer
  //? may still catch it. Never a synchronous require an importer wraps in a try (an optional dependency probed, as
  //? isomorphic packages do with a Node built-in's stub), and never a vendor or stub no save can fix.
  #surfaced<T>(id: string, load: () => T): T {
    try {
      const loaded = load();
      this.#failed.delete(id);
      return loaded;
    } catch (error) {
      const fixable = CsrDevRuntimeError.is(error, "moduleMissing") || !id.includes("node_modules/");
      if (!id.startsWith("stub:") && fixable) this.#failed.add(id);
      throw error;
    }
  }

  has(id: string) {
    return this.#cache.has(id) || this.#factories.has(id);
  }

  whenDefined(id: string) {
    if (this.has(id)) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      //? Failed like a throwing module: the update that finally defines it reloads the tab, which waits no more.
      const timer = this.#host.setTimeout(() => {
        this.#failed.add(id);
        reject(
          new CsrDevRuntimeError(
            "moduleMissing",
            `[akan-csr] no module registered as ${id}, and no update brought one`,
          ),
        );
      }, 20_000);
      const waiters = this.#waiters.get(id) ?? [];
      waiters.push(() => {
        this.#host.clearTimeout(timer);
        resolve();
      });
      this.#waiters.set(id, waiters);
    });
  }

  update(generation: number, factories: Record<string, CsrModuleFactory>) {
    if (generation <= this.#generation) return;
    if (generation !== this.#generation + 1) {
      this.#reload(`missed generation ${this.#generation + 1} before ${generation}`);
      return;
    }
    const ids = Object.keys(factories);
    for (const id of ids) this.#factories.set(id, factories[id]);
    this.#settleWaiters(ids);
    this.#generation = generation;
    //? Whatever required a module that threw (an RSC payload, a lazy route) holds its error, not a module to swap,
    //? and the fix may be in one of its dependencies: any update while one is broken reloads onto it.
    const [broken] = this.#failed;
    if (broken) {
      this.#reload(`${broken} failed to run, and generation ${generation} may fix it`);
      return;
    }
    this.#executed = [];
    const threw = (error: unknown) =>
      this.#reload(`generation ${generation} threw while applying: ${error instanceof Error ? error.message : error}`);
    let pending: Promise<void>[] = [];
    try {
      pending = this.#apply(ids.filter((id) => this.#cache.has(id)));
    } catch (error) {
      threw(error);
    }
    this.#host.__AKAN_CSR_LAST_UPDATE__ = { generation, executed: this.#executed.slice(), appliedAt: Date.now() };
    if (pending.length > 0) this.#settling = Promise.all(pending).then(() => this.#scheduleRefresh(), threw);
  }

  // For generated ESM: Bun renames a free `module` in an ESM file to a `module_<name>` it never defines.
  accept(ownerId: string, deps: string[], callback: CsrAcceptCallback) {
    const owner = this.#cache.get(ownerId);
    if (!owner)
      throw new CsrDevRuntimeError("acceptBeforeLoad", `[akan-csr] ${ownerId} accepts updates before it is loaded`);
    owner.hot.accept(deps, callback);
  }

  hot(message: CsrUpdateMessage) {
    //? An SSR page loads the registry after its WebSocket may already carry updates; they wait for the start.
    if (!this.#started) {
      this.#early.push(message);
      return;
    }
    //? A start that failed can be this generation's own: an app.js booted beside the vendor file of the build before.
    if (this.#startFailed && message.reload && message.generation >= this.#generation) {
      this.#reload(`the app failed to start, and generation ${message.generation} was rebuilt`);
      return;
    }
    if (message.generation <= this.#generation) return;
    if (message.reload || this.#startFailed) {
      this.#reload(
        this.#startFailed
          ? `the app failed to start, and generation ${message.generation} arrived`
          : (message.reason ?? "the dev server asked for a reload"),
      );
      return;
    }
    // Queued already: catchUp loaded it before the update itself came round.
    if (message.generation <= this.#target) return;
    const url = message.url;
    if (!url) {
      this.#reload(`generation ${message.generation} arrived without a patch`);
      return;
    }
    const generation = message.generation;
    this.#target = Math.max(this.#target, generation);
    //? The next patch waits for the last one's async accept callbacks, so the route table is never swapped twice at once.
    //? One queued behind a patch that failed to load is past the target it left, and waits for the reconnect instead:
    //? applied now, it would find its predecessor missing and reload the tab.
    this.#patchQueue = this.#patchQueue
      .then(() => (generation > this.#target ? undefined : this.#loadPatch(url)))
      .then(() => this.#settling);
  }

  //? For updates sent while the tab had no WebSocket (a backend restart drops them): every patch stays on disk under
  //? its generation, and a generation that was a reload or a whole build has none, so loading it reloads the tab.
  catchUp(generation: number, prefix: string) {
    if (!this.#started) return;
    const from = Math.max(this.#generation, this.#target) + 1;
    if (generation - from >= CsrDevRegistry.#maxCatchUp) {
      this.#reload(`missed ${generation - from + 1} updates while disconnected`);
      return;
    }
    for (let next = from; next <= generation; next += 1)
      this.hot({ generation: next, url: `${prefix}patch-${next}.js` });
  }

  inspect() {
    return {
      generation: this.#generation,
      target: Math.max(this.#generation, this.#target),
      started: this.#started,
      failed: this.#startFailed,
      failedModules: [...this.#failed],
      vendorFile: this.#library.vendorFile,
      epoch: this.#library.epoch,
      executed: this.#executed.slice(),
      modules: this.#cache.size,
    };
  }

  //? Updates that came before the start are queued only when it replays them: a refresh fetched first would name
  //? exports the running generation lacks, and RSDW keeps the undefined it resolved them to.
  whenSettled(): Promise<void> {
    if (!this.#started && this.#early.length > 0) return this.#whenStarted.then(() => this.whenSettled());
    return this.#patchQueue.then(() => this.#settling);
  }

  #begin() {
    this.#started = true;
    const early = this.#early;
    this.#early = [];
    for (const message of early) this.hot(message);
    this.#markStarted();
  }

  #settleWaiters(ids: string[]) {
    for (const id of ids) {
      const waiters = this.#waiters.get(id);
      if (!waiters) continue;
      this.#waiters.delete(id);
      for (const settle of waiters) settle();
    }
  }

  //? A navigation away cancels every load this document starts, and reloading from that error would cancel the
  //? navigation too: so a failed patch asks the server first. A cancelled probe means the page is leaving (or the
  //? server is gone) and the next document or the reconnect decides; an answer says whether a reload is due.
  #loadPatch(url: string, retried = false): Promise<void> {
    return new Promise<void>((resolve) => {
      const script = this.#host.document.createElement("script");
      script.src = url;
      script.onload = () => {
        script.remove();
        resolve();
      };
      script.onerror = () => {
        script.remove();
        const failed = () => {
          this.#reload(`patch ${url} failed to load`);
          resolve();
        };
        const probe = this.#host.fetch?.(url, { method: "HEAD", cache: "no-store" });
        if (!probe) return failed();
        probe.then(
          (response) => (response.ok && !retried ? resolve(this.#loadPatch(url, true)) : failed()),
          // Still owed: the reconnect's hello catches up from the generation this tab really holds.
          () => {
            this.#target = this.#generation;
            resolve();
          },
        );
      };
      this.#host.document.head.appendChild(script);
    });
  }

  #requireFrom(parentId: string) {
    return (specifier: string) => {
      const record = this.#load(csrModuleIdOf(specifier));
      this.#link(parentId, record);
      return record.exports;
    };
  }

  #link(parentId: string, record: ModuleRecord) {
    record.parents.add(parentId);
    this.#cache.get(parentId)?.children.add(record.id);
  }

  #load(id: string): ModuleRecord {
    const cached = this.#cache.get(id);
    if (cached) return cached;
    const factory = this.#factories.get(id);
    if (!factory) throw new CsrDevRuntimeError("moduleMissing", `[akan-csr] no module registered as ${id}`);
    const record = new ModuleRecord(id, this.#hotData.get(id));
    this.#cache.set(id, record);
    const requireFromHere = this.#requireFrom(id);
    const register = (type: unknown, localId: string) => this.#refresh?.register(type, `${id} ${localId}`);
    const signature = () => this.#refresh?.createSignatureFunctionForTransform() ?? ((type: unknown) => type);
    const importFromHere = (specifier: string) =>
      new Promise((resolve) => {
        resolve(toESM(this.#surfaced(csrModuleIdOf(specifier), () => requireFromHere(specifier))));
      });
    try {
      factory.call(record.exports, requireFromHere, record, record.exports, register, signature, importFromHere);
    } catch (error) {
      this.#cache.delete(id);
      throw error;
    }
    this.#executed.push(id);
    if (!id.startsWith("stub:") && !id.includes("node_modules/")) this.#afterExecute(record);
    return record;
  }

  #afterExecute(record: ModuleRecord) {
    const refresh = this.#refresh;
    if (!refresh) return;
    const previous = record.hot.data?.refresh as { boundary: boolean; signature: unknown[] } | undefined;
    const entries = exportEntriesOf(record.exports);
    for (const [key, value] of entries)
      if (isRefreshComponent(refresh, value)) refresh.register(value, `${record.id} %exports% ${key}`);
    const boundary =
      isRefreshComponent(refresh, record.exports) ||
      (entries.length > 0 && entries.every(([, value]) => isRefreshComponent(refresh, value)));
    if (!boundary) {
      if (previous?.boundary) record.hot.invalidate();
      return;
    }
    record.hot.accept();
    const signature = [
      refreshFamilyOf(refresh, record.exports),
      ...entries.flatMap(([key, value]) => [key, refreshFamilyOf(refresh, value)]),
    ];
    record.hot.dispose((data) => {
      data.refresh = { boundary: true, signature };
    });
    if (!previous) return;
    const changed =
      !previous.boundary ||
      previous.signature.length !== signature.length ||
      previous.signature.some((part, index) => part !== signature[index]);
    if (changed) record.hot.invalidate();
    else this.#scheduleRefresh();
  }

  #scheduleRefresh() {
    if (this.#refreshTimer !== null) this.#host.clearTimeout(this.#refreshTimer);
    this.#refreshTimer = this.#host.setTimeout(() => {
      this.#refreshTimer = null;
      this.#refresh?.performReactRefresh();
      if (this.#host.__AKAN_CSR_LAST_UPDATE__) this.#host.__AKAN_CSR_LAST_UPDATE__.refreshedAt = Date.now();
    }, 16);
  }

  #apply(changed: string[]): Promise<void>[] {
    const settling: Promise<void>[] = [];
    let pending = changed;
    for (let round = 0; pending.length > 0; round += 1) {
      if (round === CsrDevRegistry.#maxInvalidateRounds) {
        this.#reload("updates kept invalidating their boundaries");
        return [];
      }
      const plan = collectOutdated(this.#cache, this.#roots, pending);
      if ("reload" in plan) {
        this.#reload(plan.reload);
        return [];
      }
      const invalidated = this.#rerunBoundaries(plan);
      settling.push(...this.#runAcceptedDeps(plan.accepted));
      const parents = this.#parentsToBubble(invalidated);
      if (parents === null) return [];
      pending = parents;
    }
    return settling;
  }

  #rerunBoundaries(plan: OutdatedPlan): string[] {
    const parentsOf = new Map(
      [...plan.boundaries].map((id) => [id, [...(this.#cache.get(id)?.parents ?? [])]] as const),
    );
    disposeModules(this.#cache, this.#hotData, plan.outdated);
    //? A payload root's other exports reach no module outside the registry (the server holds references by name),
    //? so re-running it and refreshing its component families is the whole update even when it is no boundary.
    if ([...plan.boundaries].some((id) => this.#roots.has(id))) this.#scheduleRefresh();
    const invalidated: string[] = [];
    for (const id of plan.boundaries) {
      const record = this.#load(id);
      for (const parent of parentsOf.get(id) ?? []) this.#link(parent, record);
      if (record.hot.invalidated) invalidated.push(id);
    }
    return invalidated;
  }

  #parentsToBubble(invalidated: string[]): string[] | null {
    const pending: string[] = [];
    for (const id of invalidated) {
      const parents = [...(this.#cache.get(id)?.parents ?? [])];
      if (parents.length === 0 && this.#roots.has(id)) continue;
      if (parents.length === 0) {
        this.#reload(`${id} changed its exports and nothing above it can take the update`);
        return null;
      }
      pending.push(...parents);
    }
    return pending;
  }

  //? A parent that accepts a dependency stops the bubbling on that edge: the dependency re-runs and the parent is told,
  //? instead of re-running itself. That is how the dev entry takes a page module without rebooting the router.
  #runAcceptedDeps(accepted: Map<string, Set<string>>): Promise<void>[] {
    const settling: Promise<void>[] = [];
    for (const [parentId, deps] of accepted) {
      const parent = this.#cache.get(parentId);
      if (!parent) continue;
      const updatedBy = new Map<CsrAcceptCallback, string[]>();
      for (const dep of deps) {
        this.#link(parentId, this.#load(dep));
        const callback = parent.hot.acceptedDeps.get(dep);
        if (callback) updatedBy.set(callback, [...(updatedBy.get(callback) ?? []), dep]);
      }
      for (const [callback, updated] of updatedBy) {
        const result: unknown = callback(updated);
        if (result instanceof Promise) settling.push(result);
      }
    }
    if (accepted.size > 0) this.#scheduleRefresh();
    return settling;
  }

  #reload(reason: string) {
    if (this.#reloading) return;
    this.#reloading = true;
    this.#host.console.warn(`[akan-csr] full reload: ${reason}`);
    this.#host.location.reload();
  }
}
