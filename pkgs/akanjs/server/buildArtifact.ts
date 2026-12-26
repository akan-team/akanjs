import type { AkanWebConfig } from "akanjs";
import type { AkanI18nConfig } from "akanjs/common";
import type { ClientManifest } from "./artifact";
import type { AkanImageConfig } from "./imageConfig";
import type { SsrManifest } from "./shared/ssrTypes";

/** @internal */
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

/** @internal */
export const resolveWebConfig = (web: Partial<AkanWebConfig> | undefined): AkanWebConfig => ({
  ssr: web?.ssr ?? true,
  csr: web?.csr ?? true,
});

/**
 * Reads `AKAN_SSR` / `AKAN_CSR`: each is on unless set to `"false"` or `"0"`. With SSR off, CSR stays on only when
 * `AKAN_CSR` says `"true"` or `"1"`: `AKAN_SSR=false` alone has always meant an api-only server.
 * @internal
 */
export const getWebConfigFromEnv = (): AkanWebConfig => {
  const said = (name: string) => process.env[name]?.trim().toLowerCase();
  const off = (name: string) => said(name) === "false" || said(name) === "0";
  const on = (name: string) => said(name) === "true" || said(name) === "1";
  const ssr = !off("AKAN_SSR");
  return { ssr, csr: ssr ? !off("AKAN_CSR") : on("AKAN_CSR") };
};

/** @internal */
export interface MobileDeepLinkAssociation {
  targetName: string;
  /** Null when the target names no id for the platform; that platform then gets no association. */
  iosAppId: string | null;
  androidAppId: string | null;
  domains: string[];
  iosTeamId?: string;
  androidSha256CertFingerprints?: string[];
}

/** @internal */
export interface CssAsset {
  cssUrl: string;
  cssRelPath: string;
  /** Of each font face split by letters, the URL its declaration hashes to and the URL of the file to preload. */
  splitFontSrcs?: Record<string, string>;
}

/** @internal */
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

/** @internal */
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
