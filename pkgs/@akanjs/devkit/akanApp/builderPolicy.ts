import type { IncrementalBuilderStatus } from "../incrementalBuilder";

// A page load asks for several routes, but a builder that never returns must not grow the hold queue unbounded.
const HELD_BUILDER_REQUEST_LIMIT = 64;

export const BUILDER_MIN_RSS_RECYCLE_INTERVAL_MS = 30_000;

const BUILDER_TIGHT_RSS_REPORT_LIMIT = 2;

// Far enough above the ceiling that no purge would rescue it; recycle without waiting.
const BUILDER_RSS_HARD_MULTIPLE = 1.5;

// `recycling` too: a draining builder is alive and refuses; nothing brings a `stopped` one back, so it fails fast.
const RETURNING_BUILDER_STATUSES = new Set<IncrementalBuilderStatus>(["starting", "recycling", "restarting"]);
export const shouldHoldForReturningBuilder = ({
  status,
  heldCount,
  limit = HELD_BUILDER_REQUEST_LIMIT,
}: {
  status: IncrementalBuilderStatus;
  heldCount: number;
  limit?: number;
}): boolean => RETURNING_BUILDER_STATUSES.has(status) && heldCount < limit;

export type BuilderRssRecycleDecision = "unbounded" | "below-ceiling" | "build-failed" | "too-soon" | "recycle";

/** `Bun.build` never returns its native arenas, so recycling the builder is the only bound on its RSS. */
export const decideBuilderRssRecycle = ({
  rssBytes,
  ceilingBytes,
  buildFailed,
  msSinceLastRecycle,
  minIntervalMs = BUILDER_MIN_RSS_RECYCLE_INTERVAL_MS,
}: {
  rssBytes: number;
  ceilingBytes: number | null;
  buildFailed: boolean;
  msSinceLastRecycle: number | null;
  minIntervalMs?: number;
}): BuilderRssRecycleDecision => {
  if (!ceilingBytes) return "unbounded";
  if (rssBytes < ceilingBytes) return "below-ceiling";
  if (buildFailed) return "build-failed";
  if (msSinceLastRecycle !== null && msSinceLastRecycle < minIntervalMs) return "too-soon";
  return "recycle";
};

export type BuilderRssSettleDecision = "recycle-now" | "wait-and-recheck";

export const decideBuilderRssSettle = ({
  rssBytes,
  ceilingBytes,
  hardMultiple = BUILDER_RSS_HARD_MULTIPLE,
}: {
  rssBytes: number;
  ceilingBytes: number;
  hardMultiple?: number;
}): BuilderRssSettleDecision => (rssBytes >= ceilingBytes * hardMultiple ? "recycle-now" : "wait-and-recheck");

/** Warn only, never stop enforcing: dropping the ceiling is how a container gets OOM-killed. */
export const shouldWarnBuilderRssCeilingTight = (
  reportsSinceRecycle: number,
  limit = BUILDER_TIGHT_RSS_REPORT_LIMIT,
): boolean => reportsSinceRecycle >= limit;

/** Takes a fresh replacement's RSS: the floor every future replacement lands on. */
export const isRssCeilingUnreachable = (freshRssBytes: number | null, ceilingBytes: number | null): boolean =>
  freshRssBytes !== null && ceilingBytes !== null && freshRssBytes >= ceilingBytes;
