import { DevBuildRecovery } from "akanjs/server/artifact/devBuildRecovery";
import type { BuilderMessage, BuildPhase, DevBuildStatus } from "akanjs/server/buildContract";
import { generationValue } from "./devHostState";

export const shouldMarkBuildPhaseRecovered = (
  previousByPhase: ReadonlyMap<BuildPhase, DevBuildStatus>,
  status: DevBuildStatus,
): boolean => DevBuildRecovery.recovers(previousByPhase.get(status.phase), status);

/** An ok that recovers nothing leaves the failure standing, for hello and for whatever waits on a clean build. */
export const shouldKeepBuildFailure = (
  previousByPhase: ReadonlyMap<BuildPhase, DevBuildStatus>,
  status: DevBuildStatus,
): boolean =>
  status.ok &&
  previousByPhase.get(status.phase)?.ok === false &&
  !shouldMarkBuildPhaseRecovered(previousByPhase, status);

export const createBackendBuildStatus = ({
  generation,
  ok,
  files = [],
  message,
}: {
  generation: number;
  ok: boolean;
  files?: string[];
  message?: string;
}): DevBuildStatus => ({
  generation,
  phase: "backend",
  ok,
  files,
  message,
});

export const shouldReplaceLastGoodMessage = (
  current:
    | Extract<BuilderMessage, { type: "pages-updated" }>
    | Extract<BuilderMessage, { type: "css-updated" }>
    | undefined,
  next: Extract<BuilderMessage, { type: "pages-updated" }> | Extract<BuilderMessage, { type: "css-updated" }>,
): boolean => !current || generationValue(next.data.generation) >= generationValue(current.data.generation);

/** Failing statuses arrive before their generation's invalidate; recycling on one strands the dev server. */
export const hasBuildFailureForGeneration = (
  statusByPhase: ReadonlyMap<BuildPhase, DevBuildStatus>,
  generation: number | undefined,
): boolean => {
  if (typeof generation !== "number") return false;
  for (const status of statusByPhase.values()) {
    //? Not a route's: a replacement builder or a restarted dev host boots without building one, so it cannot hit it.
    //? Nor a backend's, whose failures the host numbers itself: the same number is no sign of the same save.
    if (status.phase === "route" || status.phase === "backend") continue;
    if (!status.ok && status.generation === generation) return true;
  }
  return false;
};

//? Not a route's: a broken route builds again on its next request, which wakes a suspended builder anyway.
export const hasAnyBuildFailure = (statusByPhase: ReadonlyMap<BuildPhase, DevBuildStatus>): boolean =>
  [...statusByPhase.values()].some((status) => !status.ok && status.phase !== "route");

/** Both identities are content hashes (`pages-[hash].js`, `<name>-[hash].css`), unchanged by a clean recycle. */
export const shouldRelayRecycledFrontendState = (
  current:
    | Extract<BuilderMessage, { type: "pages-updated" }>
    | Extract<BuilderMessage, { type: "css-updated" }>
    | undefined,
  next: Extract<BuilderMessage, { type: "pages-updated" }> | Extract<BuilderMessage, { type: "css-updated" }>,
): boolean => {
  if (!current || current.type !== next.type) return true;
  if (current.type === "pages-updated" && next.type === "pages-updated")
    return current.data.bundlePath !== next.data.bundlePath;
  if (current.type === "css-updated" && next.type === "css-updated")
    return JSON.stringify(current.data.cssAssets) !== JSON.stringify(next.data.cssAssets);
  return true;
};

export const buildStatusReplaySequence = (
  pendingReplay: readonly DevBuildStatus[],
  latestByPhase: ReadonlyMap<BuildPhase, DevBuildStatus>,
): DevBuildStatus[] => [...pendingReplay, ...latestByPhase.values()];
