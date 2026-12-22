import { isOff } from "../assetHeaders";

export class RouteCacheTracking {
  /** The names a comma-separated setting lists, where `default` is the built-in list and `off` is none. */
  static names(raw: string | undefined, defaults: readonly string[]): readonly string[] {
    const value = raw?.trim();
    if (!value) return defaults;
    if (isOff(value)) return [];
    return value
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name && name !== "*")
      .flatMap((name) => (name === "default" ? defaults : [name]));
  }

  static includes(names: readonly string[], name: string): boolean {
    return names.some((entry) => (entry.endsWith("*") ? name.startsWith(entry.slice(0, -1)) : name === entry));
  }
}
