export interface RefreshRuntime {
  injectIntoGlobalHook(host: object): void;
  register(type: unknown, id: string): void;
  performReactRefresh(): unknown;
  createSignatureFunctionForTransform(): (type: unknown, ...rest: unknown[]) => unknown;
  isLikelyComponentType(value: unknown): boolean;
  getFamilyByType(value: unknown): unknown;
}

export type CsrAcceptCallback = (updated: string[]) => void;

export interface CsrHotContext {
  readonly data: Record<string, unknown> | undefined;
  accept(deps?: string | string[], callback?: CsrAcceptCallback): void;
  dispose(callback: (data: Record<string, unknown>) => void): void;
  invalidate(): void;
}

export interface CsrModuleRecord {
  readonly id: string;
  exports: unknown;
  readonly hot: CsrHotContext;
}

export type CsrModuleFactory = (
  this: unknown,
  require: (specifier: string) => unknown,
  module: CsrModuleRecord,
  exports: unknown,
  $RefreshReg$: (type: unknown, localId: string) => void,
  $RefreshSig$: () => (type: unknown, ...rest: unknown[]) => unknown,
  __akanImport: (specifier: string) => Promise<unknown>,
) => void;

export interface CsrUpdateMessage {
  generation: number;
  url?: string | null;
  reload?: boolean;
  reason?: string;
}

export interface CsrDevRuntimeApi {
  readonly generation: number;
  define(id: string, factory: CsrModuleFactory): void;
  defineHelpers(hash: string, factory: () => Record<string, unknown>): void;
  helpers(hash: string): Record<string, unknown>;
  start(options: { generation: number; refresh: string }): void;
  /** No entry to run: an SSR page requires the modules its RSC payload names, after the bootstrap has run. */
  startLibrary(options: LibraryStart): void;
  /** Registers a module the page already loaded outside the registry (an import map vendor). */
  provide(id: string, namespace: unknown): void;
  require(id: string): unknown;
  has(id: string): boolean;
  /** Settles once a patch defines `id`: the RSC payload can name a module whose patch is still on its way. */
  whenDefined(id: string): Promise<void>;
  /** Settles once every update handed to `hot` so far is applied, its accept callbacks included. */
  whenSettled(): Promise<void>;
  update(generation: number, factories: Record<string, CsrModuleFactory>): void;
  accept(ownerId: string, deps: string[], callback: CsrAcceptCallback): void;
  hot(message: CsrUpdateMessage): void;
  /** Loads every patch after the newest generation handed to `hot` up to `generation`, from `<prefix>patch-<n>.js`. */
  catchUp(generation: number, prefix: string): void;
  toESM(mod: unknown, isNodeMode?: number): unknown;
  /** Marks what Bun compiled from an ES module, given back as it is. */
  compiledFromEsm<Exports extends object>(exports: Exports): Exports;
  reExport(target: object, mod: unknown, secondTarget?: object): object | undefined;
  /** `target` is the newest generation handed to `hot`, applied or still loading. */
  inspect(): {
    generation: number;
    target: number;
    started: boolean;
    failed: boolean;
    /** Modules that threw when required: the next update reloads the tab onto them. */
    failedModules: string[];
    executed: string[];
    modules: number;
    /** What the library app.js was built with; undefined for a CSR page. */
    vendorFile?: string;
    epoch?: number;
  };
}

export interface LibraryStart {
  generation: number;
  refresh: string;
  bootstrap: string;
  vendorFile?: string;
  epoch?: number;
}

export interface CsrScriptElement {
  src: string;
  dataset: Record<string, string | undefined>;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  remove(): void;
}

export interface CsrDevRuntimeHost {
  __akan?: CsrDevRuntimeApi;
  __AKAN_CSR_LAST_UPDATE__?: { generation: number; executed: string[]; appliedAt?: number; refreshedAt?: number };
  document: {
    currentScript: unknown;
    head: { appendChild(node: unknown): unknown };
    createElement(tagName: "script"): CsrScriptElement;
  };
  location: { reload(): void };
  console: { warn(...args: unknown[]): void };
  fetch?(url: string, init: { method: string; cache: "no-store" }): Promise<{ ok: boolean }>;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
