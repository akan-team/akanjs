import type { RestartPolicy } from "akanjs/common";

export const UNAVAILABLE_REDIS_HOST = "redis-tunnel-unavailable.invalid";

export const redisTunnelPolicy = ({
  environment,
  databaseMode,
}: {
  environment: string;
  databaseMode?: string;
}): "none" | "optional" | "required" =>
  environment === "local" ? "none" : databaseMode === "single" ? "optional" : "required";

export const backendRecoveryPolicy: RestartPolicy = { min: 1_000, max: 30_000, maxAttempts: 5 };

/** The gateway reports backend failures with `generation: -1`; the host assigns its own counter then. */
export const normalizeBackendReportedGeneration = (generation: number): number | undefined =>
  generation >= 0 ? generation : undefined;

export const generationValue = (generation: number | undefined): number => generation ?? -1;

export type BackendLifecycleState = "starting" | "ready" | "restart-pending" | "stopping" | "recovering" | "stopped";

/** Reported, not scraped: in interleaved child output "this app is up" reads like any line mentioning it. */
export type DevHostState = "starting" | "ready" | "restarting" | "recovering" | "suspended" | "failed" | "stopped";

export interface DevHostStateEvent {
  app: string;
  state: DevHostState;
  detail?: string;
}

/** Sent once: the app serves and its boot builds have settled, which is what the next boot wave waits for. */
export interface DevHostBootEvent {
  app: string;
  booted: true;
}

export type DevHostEvent = DevHostStateEvent | DevHostBootEvent;

const devHostStateByBackendState = {
  starting: "starting",
  ready: "ready",
  "restart-pending": "restarting",
  recovering: "recovering",
  stopping: "stopped",
  stopped: "stopped",
} as const satisfies { [key in BackendLifecycleState]: DevHostState };

/** `stopped` is both a planned shutdown and an exhausted crash loop; `gaveUp` maps the latter to `failed`. */
export const devHostStateOf = (state: BackendLifecycleState, gaveUp: boolean): DevHostState =>
  state === "stopped" && gaveUp ? "failed" : devHostStateByBackendState[state];

export const shouldQueueBuildStatusReplay = (backendReady: boolean, pendingReplayCount: number): boolean =>
  !backendReady || pendingReplayCount > 0;
