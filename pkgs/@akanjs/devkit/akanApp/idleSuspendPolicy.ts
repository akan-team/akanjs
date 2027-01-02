const DEV_IDLE_SUSPEND_MS = 300_000;

// A wake that immediately suspends again would flap around whatever woke it.
const DEV_IDLE_MIN_UPTIME_MS = 30_000;

//? `setTimeout` fires at once past it.
const MAX_TIMER_MS = 2 ** 31 - 1;

export type IdleSuspendDecision =
  | "disabled"
  | "already-suspended"
  | "builder-not-ready"
  | "backend-not-ready"
  | "build-failed"
  | "restart-pending"
  | "too-soon"
  | "suspend";

/** A red build means a save is imminent, and a wake would boot straight back into the same error. */
export const decideIdleSuspend = ({
  enabled,
  suspended,
  builderReady,
  backendReady,
  buildFailed,
  restartPending,
  msSinceWake,
  minUptimeMs = DEV_IDLE_MIN_UPTIME_MS,
}: {
  enabled: boolean;
  suspended: boolean;
  builderReady: boolean;
  backendReady: boolean;
  buildFailed: boolean;
  restartPending: boolean;
  msSinceWake: number | null;
  minUptimeMs?: number;
}): IdleSuspendDecision => {
  if (!enabled) return "disabled";
  if (suspended) return "already-suspended";
  if (!builderReady) return "builder-not-ready";
  if (!backendReady) return "backend-not-ready";
  if (buildFailed) return "build-failed";
  if (restartPending) return "restart-pending";
  if (msSinceWake !== null && msSinceWake < minUptimeMs) return "too-soon";
  return "suspend";
};

/** `undefined` env means the default is on; any non-positive value turns idle suspend off. */
export const resolveIdleSuspendMs = (raw: string | undefined): number | null => {
  if (raw === undefined || raw === "") return DEV_IDLE_SUSPEND_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.min(Math.round(parsed), MAX_TIMER_MS);
};
