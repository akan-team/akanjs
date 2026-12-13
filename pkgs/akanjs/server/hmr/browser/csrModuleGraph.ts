import type { ModuleRecord } from "./csrModuleRecord";

export interface OutdatedPlan {
  outdated: Set<string>;
  boundaries: Set<string>;
  accepted: Map<string, Set<string>>;
}

export const collectOutdated = (
  cache: ReadonlyMap<string, ModuleRecord>,
  roots: ReadonlySet<string>,
  start: string[],
): OutdatedPlan | { reload: string } => {
  const outdated = new Set<string>();
  const boundaries = new Set<string>();
  const accepted = new Map<string, Set<string>>();
  const queue = [...start];
  while (queue.length > 0) {
    const id = queue.shift() as string;
    if (outdated.has(id)) continue;
    const record = cache.get(id);
    if (!record) continue;
    outdated.add(id);
    if (record.hot.selfAccepted && !record.hot.invalidated) {
      boundaries.add(id);
      continue;
    }
    if (record.parents.size === 0) {
      if (!roots.has(id)) return { reload: `no component boundary above ${id}` };
      boundaries.add(id);
      continue;
    }
    for (const parentId of record.parents) {
      if (!cache.get(parentId)?.hot.acceptedDeps.has(id)) {
        queue.push(parentId);
        continue;
      }
      const deps = accepted.get(parentId) ?? new Set<string>();
      accepted.set(parentId, deps.add(id));
    }
  }
  for (const parentId of accepted.keys()) if (outdated.has(parentId)) accepted.delete(parentId);
  return { outdated, boundaries, accepted };
};

export const disposeModules = (
  cache: Map<string, ModuleRecord>,
  hotData: Map<string, Record<string, unknown>>,
  ids: Set<string>,
) => {
  for (const id of ids) {
    const record = cache.get(id);
    if (!record) continue;
    const data: Record<string, unknown> = {};
    for (const dispose of record.hot.disposers) dispose(data);
    hotData.set(id, data);
    cache.delete(id);
    for (const child of record.children) cache.get(child)?.parents.delete(id);
  }
};
