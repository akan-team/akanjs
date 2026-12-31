import type { AkanChangeMap, AkanGraph, FrameworkMap } from "akanjs/common";
import type { SsrManifest } from "../shared/ssrTypes";
import type { ClientManifest } from "./clientManifest";

// Sent over IPC by devkit's fs watcher.
/** @internal */
export type ChangeKind = "code" | "css" | "config" | "ignore";

/** @internal */
export interface ChangeBatch {
  files: string[];
  kinds: Set<Exclude<ChangeKind, "ignore">>;
  trace?: HmrTrace;
}

/** @internal Re-announces a recycled builder's artifact (not an edit); the host drops it when the hashed output did not move. */
export type BuilderStateReason = "builder-recycle";

/** @internal */
export interface CssPayload {
  cssAssets: Record<string, { cssUrl: string; cssRelPath: string }>;
  cssBase64ByUrl: Record<string, string>;
  generation?: number;
  changedFiles?: string[];
  reason?: BuilderStateReason;
}

/** @internal */
export type DevChangeRole = "server" | "client" | "shared" | "barrel" | "config" | "css";

/** @internal */
export type DevChangeAction =
  | "restart-backend"
  | "rebuild-client"
  | "rebuild-css"
  | "restart-dev-host"
  | "report-error";

/** @internal */
export interface DevChangePlan {
  generation: number;
  files: string[];
  generatedFiles: string[];
  roles: DevChangeRole[];
  actions: DevChangeAction[];
  reasonByFile: Record<string, string[]>;
  metadataFiles: string[];
  restartsBackend: boolean;
}

/** @internal */
export type BuildPhase = "scan" | "barrel" | "csr" | "ssr" | "pages" | "css" | "route" | "backend";

/** @internal */
export interface DevBuildStatus {
  generation: number;
  phase: BuildPhase;
  ok: boolean;
  files: string[];
  message?: string;
  /** The route a route build's status speaks for, or the role of the replica a gateway gave up on. */
  scope?: string;
}

/** @internal */
export type BuilderReq = {
  type: "build-route";
  id: number;
  routeId: string;
  seeds: string[];
  graphSeeds?: string[];
  knownEntries: string[];
  generation?: number;
};

/**
 * Only the dev host writes it, on a reply no builder answered (stopped, not started, gone mid-request); a builder's own
 * failure has none. Optional, so a dev host and a server released before it still talk to ones released after.
 * @internal
 */
export type BuilderFailureKind = "unavailable";

/** @internal */
export type BuilderRes =
  | { type: "build-route-res"; id: number; ok: true; data: BuildRouteResultPayload }
  | { type: "build-route-res"; id: number; ok: false; error: string; kind?: BuilderFailureKind };

/**
 * Sent by the first `/__csr` or `?csr=true` request (a device WebView in mobile dev) to arm the lazy dev CSR build.
 * `shell` asks once for the single-file build an MCP Apps view boots from, whatever the dev CSR mode, and arms nothing.
 * @internal
 */
export type BuilderCsrReq = { type: "build-csr"; id: number; reason: string; shell?: boolean };

/** @internal */
export type BuilderCsrRes =
  | { type: "build-csr-res"; id: number; ok: true }
  | { type: "build-csr-res"; id: number; ok: false; error: string; kind?: BuilderFailureKind };

/** @internal */
export interface BuildGraphPayload {
  workspaceRoot: string;
  graph: AkanGraph;
}

/** @internal */
export interface BuildChangesPayload {
  workspaceRoot: string;
  changes: AkanChangeMap | { error: string };
}

/** @internal `framework` is null when the workspace holds no framework source: neither `pkgs/akanjs` nor `node_modules/akanjs`. */
export interface BuildFrameworkPayload {
  workspaceRoot: string;
  framework: FrameworkMap | null;
}

/** @internal `changes` asks for the Change Map since `since`, or since HEAD forked from the default branch when it is null. */
export type BuilderGraphReq = {
  type: "build-graph";
  id: number;
  changes?: { since: string | null };
  framework?: boolean;
};

/** @internal */
export type BuilderGraphRes =
  | {
      type: "build-graph-res";
      id: number;
      ok: true;
      data: BuildGraphPayload | BuildChangesPayload | BuildFrameworkPayload;
    }
  | { type: "build-graph-res"; id: number; ok: false; error: string; kind?: BuilderFailureKind };

/** @internal Drain and exit (the only way bundler memory returns to the OS); draining, not killing, keeps a rebuild whole. */
export type BuilderControl = { type: "builder-shutdown"; reason: string };

/** @internal Epoch-ms marks a save picks up on its way to the page, so a slow update says which hop it waited in. */
export interface HmrTrace {
  eventAt?: number; // first fs event of the watcher window
  flushAt?: number; // the watcher handed the batch over
  batchAt?: number; // the builder started on it (after its queue)
  spawnAt?: number; // the build worker was spawned
  workerStartAt?: number; // the worker process started
  workerAt?: number; // the worker finished its imports
  patchAt?: number; // the update (CSR patch or pages bundle) was on disk
  sentAt?: number; // the build side sent the update
  broadcastAt?: number; // the backend sent it to the tabs
}

/** @internal */
export interface PagesBundlePayload {
  bundlePath: string;
  buildId: number;
  generation?: number;
  changedFiles?: string[];
  reason?: BuilderStateReason;
  trace?: HmrTrace;
  /** False when no changed file is one the server renders (a `"use client"` edit that kept its export names). */
  serverTouched?: boolean;
}

/** @internal `Bun.build` keeps native arenas `Bun.gc(true)` never frees (macOS returns none when idle): hence recycling. */
export interface BuilderMetrics {
  /** A peak sampled when the queues drain; stale within seconds on Linux, so the host re-reads RSS from the OS. */
  rssBytes: number;
  /** The builder's newest generation; a replacement builder continues from the last one its host saw. */
  generation: number;
  /** Work items completed since this builder spawned, so a host can require real work before recycling. */
  workCount: number;
}

/** @internal */
export interface CsrUpdatedPayload {
  generation: number;
  mode: "registry";
  reload: boolean;
  reason?: string;
  patchUrl?: string;
  changedIds?: string[];
  trace?: HmrTrace;
}

/** @internal A new generation of the SSR dev registry, where SSR pages load their client code from: a patch, or a reload. */
export interface SsrUpdatedPayload {
  generation: number;
  reload: boolean;
  reason?: string;
  patchUrl?: string;
  changedIds?: string[];
  trace?: HmrTrace;
  /** The save also changed what the server renders: the tabs get this patch with that batch's RSC refresh. */
  hold?: boolean;
  /** The watch batch this patch came from, which the `pages-updated` releasing it names as its generation. */
  batchGeneration?: number;
  epoch?: number;
  /** The registry's first build: no tab holds a module of it, so there is nothing to send them. */
  first?: boolean;
}

/** @internal */
export type BuilderEvent =
  // No builder sends `buildId`: readiness is the whole signal, and the build id travels with `pages-updated`.
  | { type: "builder-ready"; buildId?: string }
  | { type: "backend-ready"; pid: number }
  | {
      type: "invalidate";
      kinds: ("code" | "css" | "config")[];
      files: string[];
      generation?: number;
      devPlan: DevChangePlan;
    }
  | { type: "css-updated"; data: CssPayload }
  | { type: "pages-updated"; data: PagesBundlePayload }
  | { type: "csr-updated"; data: CsrUpdatedPayload }
  | { type: "ssr-updated"; data: SsrUpdatedPayload }
  | { type: "build-status"; data: DevBuildStatus }
  | { type: "builder-metrics"; data: BuilderMetrics }
  /** The boot builds settled (the SSR registry's, and CSR's when the env arms it): their workers are a boot's peak. */
  | { type: "boot-armed" };

/** @internal */
export type BuilderRequest = BuilderReq | BuilderCsrReq | BuilderGraphReq;

/** @internal */
export type BuilderResponse = BuilderRes | BuilderCsrRes | BuilderGraphRes;

/** @internal */
export type BuilderMessage = BuilderRequest | BuilderResponse | BuilderControl | BuilderEvent;

/** @internal */
export interface BuildRouteClientResult {
  manifestDelta: ClientManifest;
  ssrManifestDelta: SsrManifest;
  newEntries: string[];
  discoveredEntries?: string[];
  clientDeps: string[];
  clientDepsByEntry?: Record<string, string[]>;
  /** The newest save batch whose files its client-entry discovery had taken in when it started. */
  seenGeneration?: number;
  /** The dictionary groups the route can show, `null` when it needs every group. */
  dictionaryGroups?: string[] | null;
}

/** @internal */
export type BuildRouteResultPayload = Omit<BuildRouteClientResult, "ssrManifestDelta"> & {
  ssrManifestDelta: SsrManifest["moduleMap"];
  routeId?: string;
  generation?: number;
};
