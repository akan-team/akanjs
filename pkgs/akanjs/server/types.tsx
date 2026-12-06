import type { AkanWebConfig } from "akanjs";
import type { PromiseOrObject } from "akanjs/base";
import type { AkanI18nConfig } from "akanjs/common";
import type { WebsocketRoomCursor } from "akanjs/signal";
import type { ClientManifest } from "./artifact";
import type { SsrManifest } from "./ssrTypes";

export type WebsocketRoute = (
  ws: Bun.ServerWebSocket<unknown>,
  data: unknown[],
  event?: "message" | "subscribe" | "unsubscribe",
  request?: { since?: WebsocketRoomCursor },
) => PromiseOrObject<unknown>;

export type WebsocketRoutes = Record<string, WebsocketRoute>;

export type HttpRoutes = Bun.Serve.Options<unknown>["routes"];

export type LocalPublish = (roomId: string, data: object | object[] | Uint8Array | null) => void;

export interface SignalRouteOptions {
  globalPrefix?: false;
}

export type SignalRoutes = {
  routes: HttpRoutes;
  wsRoutes: WebsocketRoutes;
  routeOptions?: Record<string, SignalRouteOptions>;
};

export interface LocalFile {
  filename: string;
  mimetype: string;
  encoding: string;
  localPath: string;
}

export type AkanImageFormat = "image/avif" | "image/webp";

export interface AkanImagePattern {
  protocol?: "http" | "https";
  hostname?: string;
  port?: string;
  pathname?: string;
  search?: string;
}

export interface AkanImageConfig {
  deviceSizes: number[];
  imageSizes: number[];
  formats: AkanImageFormat[];
  qualities: number[];
  minimumCacheTTL: number;
  remotePatterns: AkanImagePattern[];
  localPatterns: Pick<AkanImagePattern, "pathname" | "search">[];
  dangerouslyAllowSVG: boolean;
  maximumRedirects: number;
  fetchTimeoutMs: number;
  maxRemoteBytes: number;
  /** Concurrent encodes; `0` sizes it from the CPUs the serving process sees, which the build machine's count is not. */
  maxConcurrency: number;
  /** Bytes the optimized-image cache may hold on disk before its oldest entries go; `0` keeps every entry. */
  maxCacheBytes?: number;
  /** Encodes that may wait for a free slot before a request is answered 503; `0` lets any number wait. */
  maxQueue?: number;
  /** A source over this many pixels is served as it is, never decoded. */
  maxInputPixels?: number;
  /** Fetch a remote pattern whose host resolves to a private, loopback or link-local address. */
  dangerouslyAllowLocalIP?: boolean;
}

export type ResolvedAkanImageConfig = Required<AkanImageConfig>;

export const defaultAkanImageConfig: ResolvedAkanImageConfig = {
  deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
  imageSizes: [32, 48, 64, 96, 128, 256, 384],
  formats: ["image/webp"],
  qualities: [75],
  minimumCacheTTL: 14400,
  remotePatterns: [],
  localPatterns: [{ pathname: "/**" }],
  dangerouslyAllowSVG: false,
  maximumRedirects: 3,
  fetchTimeoutMs: 7000,
  maxRemoteBytes: 25 * 1024 * 1024,
  maxConcurrency: 0,
  maxCacheBytes: 1024 ** 3,
  maxQueue: 256,
  maxInputPixels: 120_000_000,
  dangerouslyAllowLocalIP: false,
};

export function mergeAkanImageConfig(config: Partial<AkanImageConfig> = {}): ResolvedAkanImageConfig {
  return {
    ...defaultAkanImageConfig,
    ...config,
    deviceSizes: config.deviceSizes ?? defaultAkanImageConfig.deviceSizes,
    imageSizes: config.imageSizes ?? defaultAkanImageConfig.imageSizes,
    formats: config.formats ?? defaultAkanImageConfig.formats,
    qualities: config.qualities ?? defaultAkanImageConfig.qualities,
    remotePatterns: config.remotePatterns ?? defaultAkanImageConfig.remotePatterns,
    localPatterns: config.localPatterns ?? defaultAkanImageConfig.localPatterns,
    maxCacheBytes: config.maxCacheBytes ?? defaultAkanImageConfig.maxCacheBytes,
    maxQueue: config.maxQueue ?? defaultAkanImageConfig.maxQueue,
    maxInputPixels: config.maxInputPixels ?? defaultAkanImageConfig.maxInputPixels,
    dangerouslyAllowLocalIP: config.dangerouslyAllowLocalIP ?? defaultAkanImageConfig.dangerouslyAllowLocalIP,
  };
}

export function getAkanImageWidths(config: Pick<AkanImageConfig, "deviceSizes" | "imageSizes">) {
  return [...new Set([...config.deviceSizes, ...config.imageSizes])].sort((a, b) => a - b);
}

export type BaseBuildArtifact = {
  rscClientUrl: string;
  rscRuntimeClientManifest?: ClientManifest;
  rscRuntimeSsrManifest?: SsrManifest;
  vendorMap: Record<string, string>;
  pagesBundlePath: string;
  pagesBundleBuildId: number;
  cssAssets: Record<string, CssAsset>;
  /** Per locale; absent in an artifact older than the asset, whose pages carried their dictionary in the flight. */
  dictAssets?: Record<string, DictAsset>;
  /** A production build: the `DictAsset.routeParts.files` each route loads; a route left out loads `url`. */
  dictRoutes?: Record<string, number[]>;
  /** Development: the `DictAsset.routeParts.files` index of each group, one per file. */
  dictGroups?: Record<string, number>;
  domains: string[];
  subRoutes: { [key: string]: string[] };
  basePaths: string[];
  branches: string[];
  i18n: AkanI18nConfig;
  imageConfig: AkanImageConfig;
  deepLinkAssociations?: MobileDeepLinkAssociation[];
  /** Surfaces this artifact was built for; absent (an artifact older than the option) reads as both on. */
  web?: AkanWebConfig;
};

export const resolveWebConfig = (web: Partial<AkanWebConfig> | undefined): AkanWebConfig => ({
  ssr: web?.ssr ?? true,
  csr: web?.csr ?? true,
});

/**
 * Reads `AKAN_SSR` / `AKAN_CSR`: each is on unless set to `"false"` or `"0"`. With SSR off, CSR stays on only when
 * `AKAN_CSR` says `"true"` or `"1"`: `AKAN_SSR=false` alone has always meant an api-only server.
 */
export const getWebConfigFromEnv = (): AkanWebConfig => {
  const said = (name: string) => process.env[name]?.trim().toLowerCase();
  const off = (name: string) => said(name) === "false" || said(name) === "0";
  const on = (name: string) => said(name) === "true" || said(name) === "1";
  const ssr = !off("AKAN_SSR");
  return { ssr, csr: ssr ? !off("AKAN_CSR") : on("AKAN_CSR") };
};

export interface MobileDeepLinkAssociation {
  targetName: string;
  /** Null when the target names no id for the platform; that platform then gets no association. */
  iosAppId: string | null;
  androidAppId: string | null;
  domains: string[];
  iosTeamId?: string;
  androidSha256CertFingerprints?: string[];
}

export interface CssAsset {
  cssUrl: string;
  cssRelPath: string;
}

export interface DictAsset {
  url: string;
  relPath: string;
  /** What a browser downloads of the page file: its brotli sidecar's size, or the file's own when that is no smaller. */
  bytes?: number;
  /** The files this locale's dictionary left out, by name, loaded where a page shows them. */
  parts?: Record<string, { url: string; relPath: string }>;
  /** The page file cut into the files routes load; `table` names each group's file. Each file's `bytes` as above. */
  routeParts?: { table: { url: string; relPath: string }; files: { url: string; relPath: string; bytes?: number }[] };
}

export interface RenderState {
  buildId: number;
  cssAssets: Record<string, CssAsset>;
  cssBytesByUrl: Record<string, Uint8Array>;
  /** The newest CSR dev bundle generation; a CSR tab whose own generation differs has missed an update. */
  csrGeneration?: number;
  /** The newest SSR dev registry generation sent to the tabs; a tab whose registry differs has missed an update. */
  ssrGeneration?: number;
  /** When the SSR dev registry was last built whole; a tab booted from an earlier one reloads. */
  ssrEpoch?: number;
  /** The dictionary files served; a save replaces them through a backend restart, and a tab holding others refetches. */
  dictionaryStamp?: string;
}
