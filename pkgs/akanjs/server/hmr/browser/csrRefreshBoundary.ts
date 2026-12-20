import type { RefreshRuntime } from "./csrDevRuntimeTypes";

//? Bun's refresh transform wraps a hook-using arrow as `_s(() => ...)`, so Function.name is empty and
//? isLikelyComponentType says no: a function the transform registered through $RefreshReg$ is a component too.
//? Since Bun 1.5 the transform also registers a call given a function, whatever it returns: a route's
//? `export default page().render(() => …)` is an object, and counting it keeps the update from the route table.
//? An export may be a Proxy that throws until something registers it (akanjs clientRuntime): never a component.
export const isRefreshComponent = (refresh: RefreshRuntime | null, value: unknown) => {
  if (!refresh) return false;
  try {
    return (
      (typeof value === "function" && refresh.getFamilyByType(value) !== undefined) ||
      refresh.isLikelyComponentType(value)
    );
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
