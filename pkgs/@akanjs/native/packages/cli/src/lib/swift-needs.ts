import type { IosManifest, ResolvedPlugin } from "./project.ts";

export interface SwiftPackageNeed {
  /** The package's Git repository. */
  url: string;
  /** One exact version, a tag of it. */
  version: string;
  /** The libraries of the package that the plugin links. */
  products: string[];
}

export interface XcframeworkNeed {
  /** A ZIP that holds one or more XCFrameworks. */
  url: string;
  sha256: string;
}

/** @internal The outside libraries of a plugin's `ios` entry. They reach an app through its lock. */
export interface SwiftNeeds {
  swiftPackages?: SwiftPackageNeed[];
  xcframeworks?: XcframeworkNeed[];
}

export const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** The address without the ending that Git hosts take or leave, so that two plugins can write it either way. */
export const packageAddress = (url: string) => url.replace(/\/$/, "").replace(/\.git$/, "");

export const productKey = ({ url, version }: SwiftPackageNeed, product: string) =>
  `${packageAddress(url)} ${version} ${product}`;

function addressProblem(url: unknown): string | null {
  const at = typeof url === "string" && URL.canParse(url) ? new URL(url) : null;
  const plain = typeof url === "string" && /^https:\/\/[\w.:/~%+@-]+$/.test(url);
  if (!at || !plain || at.protocol !== "https:" || at.username || at.password)
    return `${JSON.stringify(url)} must be an https address without a user name, a query or a hash`;
  return null;
}

function packageProblem(need: unknown): string | null {
  const { url, version, products, ...rest } = (need ?? {}) as Record<string, unknown>;
  const problem = addressProblem(url);
  if (problem) return problem;
  if (typeof version !== "string" || !VERSION.test(version)) return `${url} needs one exact version, such as "2.30.0"`;
  if (
    !Array.isArray(products) ||
    !products.length ||
    !products.every((p) => typeof p === "string" && /^[\w.+-]+$/.test(p))
  )
    return `${url} needs "products", the libraries of the package the plugin uses`;
  if (Object.keys(rest).length) return `${url} has unknown keys: ${Object.keys(rest).join(", ")}`;
  return null;
}

function xcframeworkProblem(need: unknown): string | null {
  const { url, sha256, ...rest } = (need ?? {}) as Record<string, unknown>;
  const problem = addressProblem(url);
  if (problem) return problem;
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) return `${url} needs its "sha256", 64 hex digits`;
  if (Object.keys(rest).length) return `${url} has unknown keys: ${Object.keys(rest).join(", ")}`;
  return null;
}

/** @internal What is wrong with ios.swiftPackages and ios.xcframeworks of a plugin's manifest. */
export function swiftProblems(entry: { swiftPackages?: unknown; xcframeworks?: unknown }): string[] {
  const each = (key: "swiftPackages" | "xcframeworks", problem: (need: unknown) => string | null): string[] => {
    const list = entry[key];
    if (list === undefined) return [];
    if (!Array.isArray(list)) return [`ios.${key} must be a list`];
    return list.flatMap((need: unknown) => {
      const found = problem(need);
      return found ? `ios.${key}: ${found}` : [];
    });
  };
  return [...each("swiftPackages", packageProblem), ...each("xcframeworks", xcframeworkProblem)];
}

export const iosOf = ({ manifest }: ResolvedPlugin): Partial<IosManifest> =>
  manifest.ios && typeof manifest.ios === "object" ? manifest.ios : {};

export const packagesOf = (plugins: ResolvedPlugin[]) => plugins.flatMap((plugin) => iosOf(plugin).swiftPackages ?? []);
export const xcframeworksOf = (plugins: ResolvedPlugin[]) =>
  plugins.flatMap((plugin) => iosOf(plugin).xcframeworks ?? []);
