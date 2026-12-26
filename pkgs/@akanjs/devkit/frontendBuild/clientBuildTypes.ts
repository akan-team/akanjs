import type { ClientManifest, ClientManifestEntry, SsrManifest } from "akanjs/server/buildContract";
import type { BunPlugin } from "bun";
import type { App } from "../command";
import type { BuildTarget } from "./buildTarget";
import type { ClientBundleRoot } from "./clientRouteRoots";

export type { ClientManifest, ClientManifestEntry };

export type ClientBundleTarget = "browser" | "bun";

export const CLIENT_BUNDLE_NAMING = {
  entry: "[name]-[hash].[ext]",
  chunk: "chunks/[hash].[ext]",
  asset: "assets/[hash].[ext]",
} as const;

export interface DiscoverOptions {
  importsAs?: ReadonlyMap<string, ReadonlyMap<string, string | null>>;
}

export interface ClientEntryDiscovery {
  discover(seeds: string[], options?: DiscoverOptions): Promise<string[]>;
  invalidate?(files: string[]): void;
}

export interface BundleClientEntriesOptions {
  app: App;
  entries: string[];
  plugins?: BunPlugin[];
  outputSubdir?: string;
  /** Bun only injects the React Refresh transform; the browser runtime and update protocol are Akan's. */
  reactFastRefresh?: boolean;
}

export interface BundleClientEntriesInternalOptions extends BundleClientEntriesOptions {
  /** Module-resolution target. `"bun"` for the server-executed `client-ssr` bundle, `"browser"` otherwise. */
  target?: ClientBundleTarget;
  external?: readonly string[];
  externalSubpaths?: readonly string[];
  externalAliases?: Partial<Record<string, string>>;
  buildTarget?: BuildTarget;
  entryExports?: Partial<Record<string, readonly string[]>>;
  /** Where given, the bundle is entered through these, and `entries` are found again in the chunks they left. */
  roots?: readonly ClientBundleRoot[];
  /** The routes loading each entry: where given, the small files the same routes load are joined. */
  routesByEntry?: ReadonlyMap<string, readonly string[]>;
}

export interface BundleClientEntriesResult {
  manifest: ClientManifest;
  ssrManifest: SsrManifest;
  entryUrlsByAbsPath: Map<string, string>;
  entryOutputAbsByAbsPath: Map<string, string>;
  /** Every output an entry's exports are in: several where the bundle was entered through routes. */
  entryOutputsByAbsPath: Map<string, string[]>;
  entryDepsByAbsPath: Map<string, string[]>;
  /** Each entry's served URL and the chunks it imports statically, the entry first. */
  entryChunkUrlsByAbsPath: Map<string, string[]>;
  externalsByChunkUrl: Map<string, string[]>;
  /** By the module an `import()` names: the file it became and the ones that imports statically. */
  lateChunkUrlsByModule: Map<string, string[]>;
  /** Workspace-relative client reference id per absolute source entry. */
  clientReferenceIdByAbsPath: Map<string, string>;
  graph: ClientBundleGraph;
  /** Where the build keeps its metafiles: writes this bundle's again. */
  writeMetafile?: () => Promise<void>;
}

/** What one bundle linked, by absolute path: no import the bundle left external. */
export interface ClientBundleGraph {
  importsByModule: Map<string, ClientModuleImport[]>;
  /** With what each module loads by `import()` too: for what a page can show, not for what has to load in order. */
  shownByModule?: Map<string, ClientModuleImport[]>;
  /** The files whose `import()` waits for texts of their own, by the id it asks for them by. */
  lateTexts?: ReadonlyMap<string, string>;
  chunksByModule: Map<string, string[]>;
  /** Static imports only: a chunk loaded by `import()` runs after the chunk asking for it. */
  importsByChunk: Map<string, string[]>;
  /** What the bundler placed on its own: a file taken apart by export is several, one file in the maps above. */
  linked?: ClientLinkedInput[];
}

/** By client entry, the export names asked of it; null for all of them. */
export type AskedExports = ReadonlyMap<string, readonly string[] | null>;

export interface ClientLinkedInput {
  /** The bundler's own name of it: the parts of one file share their `module`, and import each other by this. */
  input: string;
  module: string;
  /** The inputs it imports, but for those it asks for with `import()`. */
  needs: string[];
  chunks: string[];
}

export interface ClientModuleImport {
  path: string;
  /** Asked for by `import()`, so it loads when that call runs. */
  lazy: boolean;
}

export type AkanConfig = Awaited<ReturnType<App["getConfig"]>>;
export type ScannedImport = {
  path: string;
  kind?: string;
  external?: boolean;
  /** With splitting, Bun names an `import()`'s chunk as `path`, marks it external, and gives the file here. */
  entryPoint?: string;
};
export type MetafileInput = { imports?: ScannedImport[] };
export type MetafileOutput = {
  bytes?: number;
  imports: ScannedImport[];
  entryPoint?: string;
  exports?: string[];
  inputs?: Record<string, { bytesInOutput?: number }>;
};

export interface OpaqueEntryAliases {
  entries: string[];
  originalByAlias: Map<string, string>;
  aliasDir: string;
  rootByAlias: Map<string, ClientBundleRoot>;
}
