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
  /** For a remote picture; a stored one whose storage brings nothing for as long is left to the browser. */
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

/** @internal */
export type ResolvedAkanImageConfig = Required<AkanImageConfig>;

/** @internal */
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

/** @internal */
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

/** @internal */
export function getAkanImageWidths(config: Pick<AkanImageConfig, "deviceSizes" | "imageSizes">) {
  return [...new Set([...config.deviceSizes, ...config.imageSizes])].sort((a, b) => a - b);
}
