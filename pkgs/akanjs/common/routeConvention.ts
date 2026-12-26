import { RouteConventionError } from "./routeConventionError";
import { trimSlashes, trimTrailingSlashes } from "./trimSlashes";

const ROUTE_SOURCE_RE = /^\.\/(.+)\.(tsx|ts|jsx|js)$/;
const SOURCE_EXT_RE = /\.(tsx|ts|jsx|js)$/;
const RESERVED_ROUTE_FILES = new Set(["_layout", "_index", "_overrides"]);
const INTERNAL_ROOT_LAYOUT_LEAF = "__root_layout";
const IMPLICIT_LOCALE_SEGMENT = "[lang]";
// Leaves that attach to their own directory node instead of creating a child route segment.
const DIRECTORY_SCOPED_LEAVES = new Set(["_layout", "_index", "_overrides"]);

/** @internal */
export type RouteModuleKind = "page" | "layout" | "overrides";

/** @internal */
export const PAGE_ROUTE_EXPORTS: ReadonlySet<string> = new Set([
  "default",
  "pageConfig",
  "head",
  "generateHead",
  "Loading",
  "guard",
]);
/** @internal */
export const LAYOUT_ROUTE_EXPORTS: ReadonlySet<string> = new Set([...PAGE_ROUTE_EXPORTS, "NotFound", "Error"]);
/** @internal Root-layout exports the generated root layout defines itself: it reads none of them from an app's root layout. */
export const GENERATED_ROOT_LAYOUT_EXPORTS: ReadonlySet<string> = new Set(["McpAppRoot", "LevelBoundary"]);
/** @internal */
export const ROOT_LAYOUT_ROUTE_EXPORTS: ReadonlySet<string> = new Set([
  ...LAYOUT_ROUTE_EXPORTS,
  "fonts",
  "manifest",
  "theme",
  "reconnect",
  "wsConnect",
  "layoutStyle",
  "viewport",
  ...GENERATED_ROOT_LAYOUT_EXPORTS,
]);
/** @internal Root-layout exports that are plain config rather than components, so a PascalCase check cannot allow them. */
export const RESERVED_ROUTE_CONFIG_EXPORTS: ReadonlySet<string> = new Set(
  [...ROOT_LAYOUT_ROUTE_EXPORTS].filter((name) => name !== "default" && !/^[A-Z]/.test(name)),
);

/** @internal */
export function getRouteExports(kind: "page" | "layout", { rootLayout = false } = {}): ReadonlySet<string> {
  if (kind === "page") return PAGE_ROUTE_EXPORTS;
  return rootLayout ? ROOT_LAYOUT_ROUTE_EXPORTS : LAYOUT_ROUTE_EXPORTS;
}

/** @internal */
export interface ParsedRouteModuleKey {
  key: string;
  kind: RouteModuleKind;
  routeSegments: string[];
  moduleSegments: string[];
  sourceRouteSegments: string[];
  ext: string;
  leaf: string;
  pattern: string;
  isInternalRootLayout: boolean;
}

/** @internal */
export interface ValidateSubRoutePageKeyOptions {
  appName?: string;
  filePath?: string;
}

/** @internal */
export interface ValidatePageSourceFileOptions {
  filePath?: string;
}

const toRouteKey = (filePath: string) =>
  filePath.startsWith("./") ? filePath : `./${filePath.split(/[\\/]/).join("/")}`;

/** @internal */
export function isRouteSourceFile(filePath: string): boolean {
  if (!SOURCE_EXT_RE.test(filePath)) return false;
  return tryParseRouteModuleKey(toRouteKey(filePath)) !== null;
}

/** @internal `null` when the file is fine, including a non-source asset, which `page/` tolerates. */
export function getPageSourceFileViolation(filePath: string): string | null {
  if (!SOURCE_EXT_RE.test(filePath)) return null;

  const match = ROUTE_SOURCE_RE.exec(toRouteKey(filePath));
  if (!match) return "invalid page source file";

  const file = match[1] as string;
  const ext = match[2] as string;
  const leaf = file.split("/").filter(Boolean).at(-1);
  if (!leaf) return "invalid page source file";

  if (ext !== "tsx") return "route source files under page/ must use .tsx";
  if (leaf.startsWith("_") && !RESERVED_ROUTE_FILES.has(leaf) && leaf !== INTERNAL_ROOT_LAYOUT_LEAF)
    return "only _index.tsx, _layout.tsx and _overrides.tsx are allowed as reserved route files under page/";
  if (/^[A-Z]/.test(leaf)) return "route page filenames must not start with an uppercase letter";
  return null;
}

/** @internal */
export function validatePageSourceFile(filePath: string, options: ValidatePageSourceFileOptions = {}): boolean {
  if (!SOURCE_EXT_RE.test(filePath)) return false;

  const violation = getPageSourceFileViolation(filePath);
  if (!violation) return true;
  throw new RouteConventionError(
    "invalidPageSource",
    `[route-convention] ${violation}: ${options.filePath ?? toRouteKey(filePath)}`,
  );
}

/** @internal */
export function validateSubRoutePageKey(
  key: string,
  basePaths: Iterable<string>,
  options: ValidateSubRoutePageKeyOptions = {},
): void {
  const allowedBasePaths = [...new Set([...basePaths].map((basePath) => trimSlashes(basePath.trim())).filter(Boolean))];
  if (allowedBasePaths.length === 0) return;

  const match = ROUTE_SOURCE_RE.exec(key);
  if (!match) throw new RouteConventionError("invalidRouteKey", `[route-convention] invalid route module key: ${key}`);

  const moduleSegments = (match[1] as string).split("/").filter(Boolean);
  const basePath = moduleSegments[0];
  if (basePath && allowedBasePaths.includes(basePath)) return;

  const appLabel = options.appName ? `app "${options.appName}"` : "app";
  const invalidRoute = options.filePath ?? key;
  throw new RouteConventionError(
    "routeOutsideSubRoutes",
    `[route-convention] ${appLabel} uses subRoutes (${allowedBasePaths.join(", ")}), so route files must live under page/<basePath>. Invalid route file: ${invalidRoute}`,
  );
}

/** @internal */
export function parseRouteModuleKey(key: string): ParsedRouteModuleKey {
  const match = ROUTE_SOURCE_RE.exec(key);
  if (!match) throw new RouteConventionError("invalidRouteKey", `[route-convention] invalid route module key: ${key}`);

  const file = match[1] as string;
  const ext = match[2] as string;
  const moduleSegments = file.split("/").filter(Boolean);
  const leaf = moduleSegments.at(-1);
  if (!leaf) throw new RouteConventionError("invalidRouteKey", `[route-convention] invalid route module key: ${key}`);

  if (moduleSegments.includes(IMPLICIT_LOCALE_SEGMENT)) {
    throw new RouteConventionError(
      "implicitLocaleSegment",
      `[route-convention] Akan.js injects \`[lang]\` automatically. Move files one level up: ${key}`,
    );
  }

  const isInternalRootLayout = leaf === INTERNAL_ROOT_LAYOUT_LEAF;
  const kind: RouteModuleKind =
    leaf === "_layout" || isInternalRootLayout ? "layout" : leaf === "_overrides" ? "overrides" : "page";
  if (leaf.startsWith("_") && !RESERVED_ROUTE_FILES.has(leaf) && !isInternalRootLayout) {
    throw new RouteConventionError(
      "unsupportedReservedFile",
      `[route-convention] unsupported reserved route file "${leaf}" in ${key}`,
    );
  }

  const sourceRouteSegments =
    DIRECTORY_SCOPED_LEAVES.has(leaf) || isInternalRootLayout ? moduleSegments.slice(0, -1) : moduleSegments;
  const routeSegments = [IMPLICIT_LOCALE_SEGMENT, ...sourceRouteSegments];
  for (const segment of routeSegments) validateRouteSegment(segment, key);

  return {
    key,
    kind,
    routeSegments,
    moduleSegments,
    sourceRouteSegments,
    ext,
    leaf,
    pattern: normalizeRoutePattern(routeSegments),
    isInternalRootLayout,
  };
}

/** @internal */
export function tryParseRouteModuleKey(key: string): ParsedRouteModuleKey | null {
  try {
    return parseRouteModuleKey(key);
  } catch {
    return null;
  }
}

/** @internal */
export function normalizeRoutePattern(segments: string[]): string {
  const parts = segments.map(routeSegmentToPatternPart).filter((part) => part.length > 0);
  return trimTrailingSlashes(`/${parts.join("/")}`) || "/";
}

/** @internal */
export function routeSegmentToPatternPart(segment: string): string {
  if (/^\(.+\)$/.test(segment)) return "";
  return segment.replace(/^\[([^\]]+)\]$/, ":$1");
}

/** @internal */
export function routeSegmentToTreePath(segment: string): string {
  return `/${segment.replace(/^\[([^\]]+)\]$/, ":$1")}`;
}

/** @internal */
export function compareRouteSpecificity(a: string, b: string): number {
  const as = a.split("/").filter(Boolean);
  const bs = b.split("/").filter(Boolean);
  const len = Math.min(as.length, bs.length);
  for (let i = 0; i < len; i++) {
    const ad = (as[i] ?? "").startsWith(":");
    const bd = (bs[i] ?? "").startsWith(":");
    if (ad !== bd) return ad ? 1 : -1;
  }
  if (as.length !== bs.length) return bs.length - as.length;
  const aDyn = as.filter((s) => s.startsWith(":")).length;
  const bDyn = bs.filter((s) => s.startsWith(":")).length;
  if (aDyn !== bDyn) return aDyn - bDyn;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** @internal */
export const routeParts = (pathOrPattern: string): string[] => pathOrPattern.split("/").filter(Boolean);

//? Read alike by the server and a CSR app: a stray `%` is itself, as in a query, and `%E0%A4%A` is no text (`null`).
/** @internal */
export const decodeRouteParam = (segment: string): string | null => {
  try {
    return decodeURIComponent(segment.replace(/%(?![0-9A-Fa-f]{2})/g, "%25"));
  } catch {
    return null;
  }
};

/** @internal */
export function matchParts(
  patternParts: readonly string[],
  pathParts: readonly string[],
  decode: (value: string) => string | null = decodeRouteParam,
): Record<string, string> | null {
  if (patternParts.length > pathParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < patternParts.length; i++) {
    const pat = patternParts[i] ?? "";
    const val = pathParts[i] ?? "";
    if (!pat.startsWith(":")) {
      if (pat !== val) return null;
      continue;
    }
    const param = decode(val);
    if (param === null) return null;
    params[pat.slice(1)] = param;
  }
  return params;
}

/** @internal */
export function matchRoutePattern(pattern: string, pathname: string): Record<string, string> | null {
  const patternParts = routeParts(pattern);
  const pathParts = routeParts(pathname);
  return patternParts.length === pathParts.length ? matchPageParts(patternParts, pathParts) : null;
}

/** @internal */
export function matchRoutePrefix(pattern: string, pathname: string): Record<string, string> | null {
  return matchPageParts(routeParts(pattern), routeParts(pathname));
}

const asciiSegment = /^[\w\-.~!$&'()*+,;=:@]*$/;

/** @internal A page's folder or file name as a browser sends it: `소개` as `%EC%86%8C%EA%B0%9C`, `about us` as `about%20us`. */
export const encodeRouteSegment = (segment: string): string =>
  //? NFC: macOS can hand over a Korean file name taken apart into its letters, and an address holds it whole.
  asciiSegment.test(segment) ? segment : encodeURI(segment.normalize("NFC")).replace(/[?#]/g, encodeURIComponent);

/** @internal A path in one spelling: the text an app's own link still holds encoded, and escapes in upper case. */
export const encodeRoutePath = (path: string): string =>
  //? Half of a surrogate pair stays as it is: `encodeURI` throws on it.
  path.replace(/%[0-9A-Fa-f]{2}|[^%\p{Cs}]+|%/gu, (part) => (/^%./.test(part) ? part.toUpperCase() : encodeURI(part)));

/**
 * Whether a request's segment names the page's. The page's name is encoded for it and the request is never decoded:
 * `/%61dmin` read as `/admin` would reach a page that a proxy rule on `/admin` guards.
 * @internal
 */
export const isSameRouteSegment = (segment: string, requested: string): boolean =>
  segment === requested || (!asciiSegment.test(segment) && encodeRouteSegment(segment) === encodeRoutePath(requested));

/** @internal `matchParts` for the pages an app has, whose own segments a request may hold encoded. */
export const matchPageParts = (
  patternParts: readonly string[],
  pathParts: readonly string[],
  decode?: Parameters<typeof matchParts>[2],
): Record<string, string> | null => {
  if (pathParts.every((part) => asciiSegment.test(part))) return matchParts(patternParts, pathParts, decode);
  const written = patternParts.map((part, idx) => {
    const requested = pathParts[idx] ?? "";
    return !part.startsWith(":") && isSameRouteSegment(part, requested) ? requested : part;
  });
  return matchParts(written, pathParts, decode);
};

/** @internal */
export function assertUniqueRoutePatterns(entries: { key: string; pattern: string }[]): void {
  const byPattern = new Map<string, string>();
  for (const entry of entries) {
    const prev = byPattern.get(entry.pattern);
    if (prev) {
      throw new RouteConventionError(
        "routeConflict",
        `[route-convention] route conflict for "${entry.pattern}": ${prev} and ${entry.key} resolve to the same URL`,
      );
    }
    byPattern.set(entry.pattern, entry.key);
  }
}

function validateRouteSegment(segment: string, key: string): void {
  if (segment.includes("[...") || segment.includes("[[...")) {
    throw new RouteConventionError(
      "unsupportedCatchAll",
      `[route-convention] catch-all routes are not supported yet: ${key}`,
    );
  }
  const dynamic = /^\[(.+)\]$/.exec(segment);
  if (dynamic && (dynamic[1]?.includes("[") || dynamic[1]?.includes("]") || dynamic[1]?.startsWith("..."))) {
    throw new RouteConventionError(
      "invalidDynamicSegment",
      `[route-convention] invalid dynamic route segment "${segment}" in ${key}`,
    );
  }
}
