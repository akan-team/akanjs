import type { BuildPhase, HmrTrace } from "./artifact";

export const HMR_WS_PATH = "/_akan/hmr";
export const HMR_CLIENT_PARAM = "client";

export type HmrClientKind = "ssr" | "csr";

export interface HmrCssAsset {
  cssUrl: string;
  cssRelPath: string;
}

export type HmrSyncNavigationKind = "push" | "replace" | "back" | "pop";

export type HmrMessage =
  | {
      type: "hello";
      buildId: number;
      cssAssets?: Record<string, HmrCssAsset>;
      csrGeneration?: number;
      ssrGeneration?: number;
      ssrEpoch?: number;
      dictionaryStamp?: string;
      hmrRuntime?: string;
      /** When the process answering started: another one may answer what the page asks otherwise. */
      startedAt?: number;
      /** The phases failing now, each sent right after: a tab drops an error it holds for any other. */
      failingPhases?: string[];
    }
  | { type: "reload"; buildId: number }
  | {
      type: "csr-update";
      generation: number;
      url?: string;
      changedIds?: string[];
      reload?: boolean;
      reason?: string;
      trace?: HmrTrace;
    }
  | {
      type: "ssr-update";
      generation: number;
      url?: string;
      changedIds?: string[];
      reload?: boolean;
      reason?: string;
      trace?: HmrTrace;
    }
  | {
      type: "rsc-refresh";
      buildId: number;
      generation?: number;
      changedFiles?: string[];
      routeIds?: string[];
      trace?: HmrTrace;
    }
  | { type: "css-update"; cssAssets?: Record<string, HmrCssAsset> }
  | { type: "sync-navigation"; clientId: string; href: string; kind?: HmrSyncNavigationKind }
  | { type: "ok"; generation?: number }
  | {
      type: "build-status";
      status: "building" | "error" | "ok";
      generation: number;
      phase: BuildPhase;
      message?: string;
      files?: number;
    }
  /** A page that failed to render, at `path` as the browser asked for it. */
  | { type: "error"; message: string; path?: string };

export interface HmrClientReport {
  type: "client-report";
  kind: "error" | "rejection";
  message: string;
  stack?: string;
  href: string;
  client: HmrClientKind;
  platform?: string;
  target?: string;
}

export const hmrSocketPath = (client: HmrClientKind) =>
  client === "csr" ? `${HMR_WS_PATH}?${HMR_CLIENT_PARAM}=csr` : HMR_WS_PATH;
