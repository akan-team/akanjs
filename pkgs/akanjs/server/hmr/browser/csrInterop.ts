const modulePrefix = "akan-module:";

export const csrModuleIdOf = (specifier: string) =>
  specifier.startsWith(modulePrefix) ? specifier.slice(modulePrefix.length) : specifier;

//? A module Bun compiled from ESM and a package written as CommonJS can both carry __esModule. Without a default, the
//? first has none to import, and the second is its own default, as where Bun runs it.
const compiled = new WeakSet<object>();

export const compiledFromEsm = <Exports extends object>(exports: Exports): Exports => {
  compiled.add(exports);
  return exports;
};

export const toESM = (mod: unknown, _isNodeMode?: number): unknown => {
  //? Bun marks every external as format-unknown and passes isNodeMode, and Node's "default is module.exports" rule
  //? would hand the importer of a module compiled from ESM the whole namespace.
  if (compiled.has(mod as object)) return mod;
  if ((mod as { __esModule?: boolean } | null)?.__esModule && Object.prototype.hasOwnProperty.call(mod, "default"))
    return mod;
  const namespace: Record<string, unknown> = {};
  Object.defineProperty(namespace, "default", { value: mod, enumerable: true });
  if (mod == null || (typeof mod !== "object" && typeof mod !== "function")) return namespace;
  for (const key of Object.getOwnPropertyNames(mod)) {
    if (key === "default" || key === "__esModule") continue;
    Object.defineProperty(namespace, key, { get: () => (mod as Record<string, unknown>)[key], enumerable: true });
  }
  return namespace;
};

//? Bun's own __reExport copies the non-enumerable __esModule marker as an enumerable key.
export const reExport = (target: object, mod: unknown, secondTarget?: object): object | undefined => {
  const keys =
    mod != null && (typeof mod === "object" || typeof mod === "function") ? Object.getOwnPropertyNames(mod) : [];
  for (const to of secondTarget ? [target, secondTarget] : [target]) {
    for (const key of keys) {
      //? `Object.hasOwn` needs Safari 15.4; native shells run older WebViews.
      if (key === "default" || key === "__esModule" || Object.prototype.hasOwnProperty.call(to, key)) continue;
      Object.defineProperty(to, key, { get: () => (mod as Record<string, unknown>)[key], enumerable: true });
    }
  }
  return secondTarget;
};

//? Seen as a compiled ESM module: named exports read through, and `default` stays the package's own default.
export const providedNamespaceOf = (namespace: unknown): Record<string, unknown> => {
  const view: Record<string, unknown> = {};
  Object.defineProperty(view, "__esModule", { value: true });
  if (namespace != null && (typeof namespace === "object" || typeof namespace === "function"))
    for (const key of Object.keys(namespace))
      Object.defineProperty(view, key, {
        get: () => (namespace as Record<string, unknown>)[key],
        enumerable: true,
      });
  return compiledFromEsm(view);
};
