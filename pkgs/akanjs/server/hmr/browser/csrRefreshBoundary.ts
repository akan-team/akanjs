import type { RefreshRuntime } from "./csrDevRuntimeTypes";

//? Bun's refresh transform wraps a hook-using arrow as `_s(() => ...)`, so Function.name is empty and
//? isLikelyComponentType says no: a type the transform registered through $RefreshReg$ is a component too.
//? An export may be a Proxy that throws until something registers it (akanjs clientRuntime): never a component.
export const isRefreshComponent = (refresh: RefreshRuntime | null, value: unknown) => {
  if (!refresh) return false;
  try {
    return refresh.getFamilyByType(value) !== undefined || refresh.isLikelyComponentType(value);
  } catch {
    return false;
  }
};

export const refreshFamilyOf = (refresh: RefreshRuntime | null, value: unknown) => {
  try {
    return refresh?.getFamilyByType(value);
  } catch {
    return undefined;
  }
};

export const exportEntriesOf = (exports: unknown): [string, unknown][] => {
  if (exports == null || (typeof exports !== "object" && typeof exports !== "function")) return [];
  return Object.keys(exports)
    .filter((key) => key !== "__esModule")
    .map((key) => {
      try {
        return [key, (exports as Record<string, unknown>)[key]];
      } catch {
        return [key, undefined];
      }
    });
};
