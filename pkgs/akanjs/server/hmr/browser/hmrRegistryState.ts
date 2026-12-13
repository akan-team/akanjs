import { SSR_DEV_ROUTE_PREFIX } from "../csrDevManifest";
import { hmrHost } from "./hmrHost";

export const csrGenerationMoved = (generation: unknown) => {
  if (typeof generation !== "number") return false;
  const host = hmrHost();
  const current = host.__akan ? host.__akan.generation : host.__AKAN_CSR_GENERATION__;
  return typeof current === "number" && current !== generation;
};

// A new dev server builds its registry from scratch, restarting the generations a tab would compare.
export const ssrRegistryReplaced = (epoch: unknown) => {
  const own = hmrHost().__AKAN_SSR_EPOCH__;
  return typeof epoch === "number" && typeof own === "number" && own !== epoch;
};

// Certain, not assumed: a hello from a backend whose registry is not built yet names no epoch at all.
export const holdsSsrRegistry = (epoch: unknown) => typeof epoch === "number" && hmrHost().__AKAN_SSR_EPOCH__ === epoch;

// No manifest on disk means .akan was cleared (a new akan start, a config restart): the registry this tab holds is
// gone, the next starts over from generation 1, and its first build is announced to no tab. A new document waits for it.
export const ssrRegistryGone = (epoch: unknown) =>
  typeof hmrHost().__AKAN_SSR_EPOCH__ === "number" && typeof epoch !== "number";

// Behind only, counting patches still loading: a tab that booted from an app.js newer than the last update sent is
// ahead, not stale. A registry that has not started catches up in the shim, once it has.
export const catchUpSsrRegistry = (generation: unknown) => {
  const registry = hmrHost().__akan;
  if (typeof generation !== "number" || !registry || typeof registry.catchUp !== "function") return;
  if (registry.inspect && registry.inspect().target < generation) registry.catchUp(generation, SSR_DEV_ROUTE_PREFIX);
};

export const ssrBootFailedBefore = (generation: unknown, epoch?: unknown) => {
  const failed = hmrHost().__AKAN_SSR_BOOT_FAILED__;
  if (!failed || typeof generation !== "number") return false;
  return (
    generation > failed.generation ||
    (typeof epoch === "number" && typeof failed.epoch === "number" && epoch !== failed.epoch)
  );
};

export const ssrRegistryStartFailed = () => {
  const registry = hmrHost().__akan;
  return !!(registry && typeof registry.inspect === "function" && registry.inspect().failed);
};
