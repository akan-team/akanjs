import type { PageEntry } from "../artifact/implicitRootLayout";
import type { DevRouteRuntime } from "./devRouteRuntime";
import type { VendorFileImports } from "./vendorFileImports";

export interface CsrDevNarrowedImport {
  names: string[];
  hash: string;
}

export interface CsrDevBarrelStamp {
  /** The mtime of each file and directory the barrel's analysis read, by id. */
  read: Record<string, number>;
  /** Each export name with the file it resolves to, hashed: what every importer's narrowing reads. */
  digest: string;
}

/** What a later whole build checks before it takes a module's files instead of compiling it again. */
export interface CsrDevModuleFiles {
  /** The hash of its factory's text, and the size of its source map: a write cut short left neither as recorded. */
  factory: string;
  map?: number;
  /** The npm files its factory holds the text of, by id, each with its mtime. */
  inlined?: Record<string, number>;
}

export interface CsrDevGraphModule {
  vendor: boolean;
  mtimeMs: number;
  hash: string;
  deps: string[];
  helpers?: string;
  narrowed?: Record<string, CsrDevNarrowedImport>;
  routed?: string;
  /** The app's `.json` files its factory holds, by id, each with its mtime: a save of one compiles the module again. */
  data?: Record<string, number>;
  /** Absent for a module every whole build compiles; see `CsrDevCompiledModule.untracked`. */
  files?: CsrDevModuleFiles;
}

export interface CsrDevGraph {
  version: 1;
  configKey: string;
  refresh: string;
  entries: Record<string, string>;
  modules: Record<string, CsrDevGraphModule>;
  resolution: Record<string, Record<string, string>>;
  /** Specifiers per importer id `resolution` holds from Bun's runtime resolver rather than the browser build. */
  runtimeResolved?: Record<string, string[]>;
  pending: string[];
  /** A build worker's failed round: the ids it built, and the files it failed in or named, by hash. */
  failed?: { roots: string[]; files: Record<string, string> };
  /** The stamp of the signal and dictionary sources the last whole build inlined; see `RegistryMetadataFingerprint`. */
  metadata?: string;
  barrels?: Record<string, CsrDevBarrelStamp>;
  /** The `DevRouteRuntime` digest every module's `routed` stamp was taken under. */
  routeTable?: string;
  /** The workspace, akanjs, Bun and compiler that made every module; see `KeptRegistryModules`. */
  toolchain?: string;
  /** What `RegistryInputStamps` read for each folder the modules were built under. */
  stamps?: Record<string, string>;
}

export interface CsrDevContext {
  pageEntries: PageEntry[];
  basePaths: string[];
  htmlBasePaths: string[];
  define: Record<string, string>;
  optimizeImports: string[];
  configKey: string;
  /** Null when the page already loads the React Refresh runtime (an SSR page's import map). */
  refreshFile: string | null;
  /** Bare specifiers the page already loads (an SSR page's import map): required as `vendor:<specifier>`, not compiled. */
  externals?: readonly string[];
  vendorFiles?: VendorFileImports;
  barrelImports?: readonly string[];
  /** What `akanjs/ui/modelRuntime` holds instead of its empty source, when the bootstrap loads only the page runtime. */
  modelRuntime?: string;
  /** Where pages load per module: what each client module imports, as the production build decides it. */
  routeRuntime?: DevRouteRuntime;
}

export interface CsrDevSharedHelpers {
  hash: string;
  definition: string;
}

export interface CsrDevCompiledModule {
  id: string;
  file: string;
  vendor: boolean;
  factory: string;
  helpers: CsrDevSharedHelpers | null;
  sourceMap?: string;
  deps: string[];
  mtimeMs: number;
  hash: string;
  narrowed?: Record<string, CsrDevNarrowedImport>;
  routed?: string;
  /** When the build that made it began. */
  startedAt: number;
  /** The npm files its factory holds the text of, by id, each with its mtime. */
  inlined?: Record<string, number>;
  data?: Record<string, number>;
  /** Its factory holds something the graph does not follow: what a macro returned, an asset's URL, a data file. */
  untracked?: boolean;
}

/** Module factories by id and helper definitions by hash, kept in memory so app.js is written without a pass over the disk. */
export interface CsrDevCode {
  modules: Map<string, string>;
  helpers: Map<string, string>;
}
