import type { AkanRequestStore, AkanTheme } from "akanjs/fetch";
import type { ClientManifest } from "../artifact";
import type { ModulePreloadPlan } from "../artifact/modulePreloadPlan";
import type { ContentEncoding } from "../contentEncoding";
import type { SsrBootstrapData } from "./ssrInlineScripts";

/** @internal */
export interface SsrManifestEntry {
  id: string;
  chunks: string[];
  name: string;
  async?: boolean;
}

/** @internal */
export interface SsrManifest {
  moduleLoading: { prefix: string; crossOrigin?: string } | null;
  moduleMap: Record<string, Record<string, SsrManifestEntry>>;
}

export interface SsrChunkRegistryStats {
  ssrChunkRegistrySize: number;
  ssrChunkLoadCount: number;
  ssrChunkCacheHitCount: number;
  ssrChunkEvictionCount: number;
}

export interface SsrLateRedirect {
  type: "redirect";
  location: string;
  method: "replace" | "push";
  status: 303 | 307 | 308;
}

export type SsrLateControl = SsrLateRedirect | { type: "not-found" };

export interface RscTraceMetadata {
  navId?: string;
  pathname: string;
  routeId: string;
  cache: "hit" | "miss" | "bypass";
  cacheReason?: string;
  cacheKeyHash?: string;
  partial?: "full" | "candidate" | "patch" | "fallback";
  partialReason?: string;
  partialCommonPrefixLength?: number;
  patchStartIndex?: number;
  patchSegmentPath?: string;
  patchStartSegment?: string;
  patchHeadSafe?: boolean;
  patchHeadSnapshot?: string;
  routeState?: string;
  /** The route's `pageConfig.ssr` is not `"stream"`, carried here because the host never resolves pageConfig itself. */
  ssrBlocking?: boolean;
  /** The route's `pageConfig.ssr` is `"static"`. */
  ssrStatic?: boolean;
  /** The hash sources the route's heads declared with `scriptHashes()`, for the response's script policy. */
  scriptHashes?: string[];
}

export interface RscRenderOptions {
  clientManifest?: ClientManifest;
  signal?: AbortSignal;
  clientIp?: string | null;
  /** A Link prefetch through `/__rsc`, never taken from a header a document request could carry. */
  prefetch?: boolean;
  /** What the worker writes the bytes in, for a caller who hands them on as they are and never reads them. */
  encoding?: ContentEncoding;
}

/** The trace a render belongs to, beside its `requestId`, which only names the render to cancel or answer. */
export interface RscRenderTrace {
  traceparent?: string;
  traceLink?: string;
}

export interface SsrFromRscInput {
  request?: Request;
  requestStore?: AkanRequestStore;
  rscStream: ReadableStream<Uint8Array>;
  ssrManifest: SsrManifest;
  bootstrapModules?: string[];
  /** Modules a bootstrap module imports at load: preloaded in the head, never run as scripts. */
  modulePreloads?: string[];
  /** Preloads the chunks of each client reference the shell's flight names, with the runtime and their vendors. */
  modulePreloadPlan?: ModulePreloadPlan;
  bootstrapData?: Pick<
    SsrBootstrapData,
    "routeState" | "notFound" | "dictionaryUrl" | "importMapKey" | "drawnFor" | "signOuts"
  >;
  /** Dev only: script text that runs after the bootstrap, under the response's nonce. */
  devBootstrapInline?: string;
  /** The response's script nonce: React's own inline scripts carry it. */
  nonce?: string;
  // One React across route chunks: their externalized specifiers resolve to the base build's vendor entries.
  // Injected by a stream transform, not React children: the spec needs the import map before any module fetch.
  importmap?: Record<string, string>;
  theme?: AkanTheme;
  injectThemeInitScript?: boolean;
  lateControl?: Promise<SsrLateControl | null>;
  onCancel?: (reason?: unknown) => void;
  /**
   * Buffers until `stream.allReady` and writes every Suspense boundary in place (`pageConfig.ssr: "block"`);
   * `AKAN_SSR_WAIT_FOR_ALL_READY=1` forces it globally.
   */
  waitForAllReady?: boolean;
  /** Buffers like `waitForAllReady`, for a reader that runs no script. */
  inlineBoundaries?: boolean;
  /** Sends the HTML alone (`pageConfig.ssr: "static"`): no Flight payload, bootstrap module or preload. */
  withoutClient?: boolean;
}

export interface SsrDocumentOptions {
  nonce?: string;
  waitForAllReady?: boolean;
  inlineBoundaries?: boolean;
  onError: (error: unknown, phase?: string) => void;
}
