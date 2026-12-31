import { isRecord, trimSlashes } from "akanjs/common";
import type { CSSProperties } from "react";
import { ClientRouteError } from "./clientRouteError";
import type {
  NavbarMotion,
  PageConfig,
  PageOverlayConfig,
  PageSafeAreaConfig,
  PageState,
  ResponsiveValue,
  SsrRenderMode,
} from "./csrTypes";
import { transitionTypes } from "./transitionTypes";

export type DevicePlatform = "ios" | "android" | "web" | (string & {});
/** @internal */
export type SafeAreaInsets = { top: number; bottom: number };

/** @internal */
export interface ResolvePageStateOptions {
  configChain?: PageConfig[];
  path: string;
  basePath?: string;
  platform: DevicePlatform;
  deviceSafeArea: SafeAreaInsets;
  cssSafeArea?: SafeAreaInsets;
  /** The viewport width in px a value per breakpoint resolves at; left out, it resolves at `base`. */
  width?: number;
}

/** Tailwind's default breakpoints in rem, the widths a `ResponsiveValue` keys on; `ui/styles.css` repeats them. */
export const insetBreakpoints = [
  ["sm", 40],
  ["md", 48],
  ["lg", 64],
  ["xl", 80],
  ["2xl", 96],
] as const;
export type TailwindBreakpoint = (typeof insetBreakpoints)[number][0];
export type InsetBreakpoint = "base" | TailwindBreakpoint;

const breakpointRem = Object.fromEntries(insetBreakpoints) as { [name in TailwindBreakpoint]: number };

/** @internal */
export const breakpointAt = (widthPx: number): InsetBreakpoint =>
  insetBreakpoints.reduce<InsetBreakpoint>((current, [name, rem]) => (widthPx >= rem * 16 ? name : current), "base");

/** @internal */
export type AkanFrameCssVarName =
  | "--akan-top-safe-area"
  | "--akan-bottom-safe-area"
  | "--akan-top-inset"
  | "--akan-bottom-inset"
  | "--akan-page-padding-top"
  | "--akan-page-padding-bottom"
  | "--akan-overlay-top"
  | "--akan-overlay-bottom"
  | "--akan-content-height"
  | `--akan-${"top" | "bottom"}-inset-visibility`
  | `--akan-${"top" | "bottom"}-inset-${InsetBreakpoint}`
  | `--akan-${"top" | "bottom"}-inset-visibility-${InsetBreakpoint}`;

/** @internal */
export type AkanFrameCssVars = CSSProperties & { [name in AkanFrameCssVarName]?: string };

/** The media query Tailwind's `<name>:` variant matches, or with `below` its `max-<name>:` one. */
export const breakpointQuery = (name: TailwindBreakpoint, { below = false }: { below?: boolean } = {}) =>
  `(width ${below ? "<" : ">="} ${breakpointRem[name]}rem)`;

const pageConfigKeys = new Set<keyof PageConfig>([
  "transition",
  "previousPageStays",
  "safeArea",
  "topInset",
  "bottomInset",
  "overlay",
  "navbarMotion",
  "gesture",
  "cache",
  "remount",
  "ssr",
  "rscPatchHeadSafe",
  "prefetch",
  "canonicalQuery",
  "stackOn",
  "topSafeAreaColor",
  "bottomSafeAreaColor",
]);
//* Read by the build off the source file, never merged into a page's runtime state — keep it out of
//* `pageConfigKeys` so `mergePageConfigs` cannot leak it down the layout chain.
const buildPageConfigKeys = new Set<keyof PageConfig>(["devOnly"]);
//* Read by the page worker alone, which adds up the tags of a page and its layouts instead of taking the nearest.
const serverPageConfigKeys = new Set<keyof PageConfig>(["pageCache"]);
//* A layout's own, read off its module by the route table: a page under it is not a layout that keeps.
const layerPageConfigKeys = new Set<keyof PageConfig>(["keep"]);
const ssrRenderModes = new Set<SsrRenderMode>(["stream", "block", "static"]);
const navbarMotions = new Set<NavbarMotion>(["crossfade", "page"]);
const DEFAULT_BOOLEAN_INSET = 48;

const hasOwn = <Key extends PropertyKey>(value: object, key: Key) => Object.hasOwn(value, key);

/** @internal */
export const validatePageConfig = (routeKey: string, config?: PageConfig) => {
  if (config === undefined) return;
  if (!isRecord(config))
    throw new ClientRouteError("invalidPageConfig", `[route-convention] pageConfig in ${routeKey} must be an object.`);
  const pageConfig = config as PageConfig;
  for (const key of Object.keys(pageConfig)) {
    const known = [pageConfigKeys, buildPageConfigKeys, serverPageConfigKeys, layerPageConfigKeys].some((keys) =>
      keys.has(key as keyof PageConfig),
    );
    if (!known) {
      throw new ClientRouteError(
        "invalidPageConfig",
        `[route-convention] unsupported pageConfig option "${key}" in ${routeKey}`,
      );
    }
  }
  for (const key of ["devOnly", "prefetch", "canonicalQuery", "keep", "remount"] as const) {
    if (pageConfig[key] !== undefined && typeof pageConfig[key] !== "boolean")
      throw new ClientRouteError(
        "invalidPageConfig",
        `[route-convention] pageConfig.${key} in ${routeKey} must be a boolean.`,
      );
  }
  const { transition, previousPageStays } = pageConfig;
  if (transition !== undefined && !isTransition(transition) && !isByBreakpoint(transition, isTransition)) {
    throw new ClientRouteError(
      "invalidPageConfig",
      `[route-convention] unsupported pageConfig.transition ${JSON.stringify(transition)} in ${routeKey}: it is one of ${transitionTypes.join(", ")}, or { base, sm?, md?, lg?, xl?, "2xl"? } of them.`,
    );
  }
  if (previousPageStays !== undefined && previousPageStays !== "untilDrawn" && !isNonNegative(previousPageStays))
    throw new ClientRouteError(
      "invalidPageConfig",
      `[route-convention] pageConfig.previousPageStays in ${routeKey} must be a non-negative number of milliseconds or "untilDrawn".`,
    );
  if (pageConfig.navbarMotion !== undefined && !navbarMotions.has(pageConfig.navbarMotion)) {
    throw new ClientRouteError(
      "invalidPageConfig",
      `[route-convention] pageConfig.navbarMotion in ${routeKey} must be "crossfade" or "page", not "${pageConfig.navbarMotion}".`,
    );
  }
  if (pageConfig.ssr !== undefined && !ssrRenderModes.has(pageConfig.ssr)) {
    throw new ClientRouteError(
      "invalidPageConfig",
      `[route-convention] unsupported pageConfig.ssr "${pageConfig.ssr}" in ${routeKey}`,
    );
  }
  for (const key of ["topInset", "bottomInset"] as const) {
    if (pageConfig[key] !== undefined && !isValidInsetValue(pageConfig[key]))
      throw new ClientRouteError(
        "invalidPageConfig",
        `[route-convention] pageConfig.${key} in ${routeKey} must be a boolean, a non-negative px number, or { base, sm?, md?, lg?, xl?, "2xl"? } of them.`,
      );
  }
  if (
    pageConfig.stackOn !== undefined &&
    (typeof pageConfig.stackOn !== "string" || !pageConfig.stackOn.startsWith("/"))
  )
    throw new ClientRouteError(
      "invalidPageConfig",
      `[route-convention] pageConfig.stackOn in ${routeKey} must be a route path starting with "/".`,
    );
  const { overlay } = pageConfig;
  if (overlay !== undefined && typeof overlay !== "boolean" && overlay !== "top" && overlay !== "bottom")
    throw new ClientRouteError(
      "invalidPageConfig",
      `[route-convention] pageConfig.overlay in ${routeKey} must be a boolean, "top" or "bottom".`,
    );
  if (pageConfig.pageCache !== undefined && !isValidPageCache(pageConfig.pageCache))
    throw new ClientRouteError(
      "invalidPageConfig",
      `[route-convention] pageConfig.pageCache in ${routeKey} must be { ttl?, tags? }: milliseconds above 0, and a list of names.`,
    );
  validateSafeAreaConfig(routeKey, pageConfig.safeArea);
};

const isValidPageCache = (value: unknown) => {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== "ttl" && key !== "tags")) return false;
  const { ttl, tags = [] } = value;
  if (ttl !== undefined && !(typeof ttl === "number" && Number.isFinite(ttl) && ttl > 0)) return false;
  return Array.isArray(tags) && tags.every((tag) => typeof tag === "string" && tag !== "");
};

const isNonNegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const isTransition = (value: unknown) => transitionTypes.some((type) => type === value);
const valueKeys = new Set<string>(["base", ...insetBreakpoints.map(([name]) => name)]);

const isByBreakpoint = (value: unknown, isValid: (value: unknown) => boolean) =>
  isRecord(value) &&
  isValid(value.base) &&
  Object.entries(value).every(([key, declared]) => valueKeys.has(key) && isValid(declared));

const isValidInsetValue = (value: unknown) =>
  typeof value === "boolean" || isNonNegative(value) || isByBreakpoint(value, isNonNegative);

const isResponsive = <Value>(value: Value | ResponsiveValue<Value> | undefined): value is ResponsiveValue<Value> =>
  isRecord(value);

/** @internal The value at each breakpoint, each one the nearest declared at or below it. */
export const valuesByBreakpoint = <Value>(value: ResponsiveValue<Value>): { [bp in InsetBreakpoint]: Value } => {
  const values = { base: value.base } as { [bp in InsetBreakpoint]: Value };
  let current = value.base;
  for (const [name] of insetBreakpoints) {
    current = value[name] ?? current;
    values[name] = current;
  }
  return values;
};

//? The value in force at `width` px, assuming a 16px rem.
const valueAt = <Value>(value: Value | ResponsiveValue<Value> | undefined, width?: number): Value | undefined => {
  if (!isResponsive(value)) return value;
  return width === undefined ? value.base : valuesByBreakpoint(value)[breakpointAt(width)];
};

/** @internal The inset at each breakpoint, each one the nearest declared value at or below it. */
export const insetsByBreakpoint = (inset: PageConfig["topInset"]): { [bp in InsetBreakpoint]: number } =>
  valuesByBreakpoint(isResponsive(inset) ? inset : { base: resolveInset(inset) });

/** @internal The inset in force at `width` px, assuming a 16px rem. */
export const insetAt = (inset: PageConfig["topInset"], width?: number): number =>
  resolveInset(valueAt<number | boolean>(inset, width));

const validateSafeAreaConfig = (routeKey: string, safeArea?: PageSafeAreaConfig) => {
  if (safeArea === undefined || typeof safeArea === "boolean" || safeArea === "top" || safeArea === "bottom") return;
  if (!isRecord(safeArea))
    throw new ClientRouteError(
      "invalidPageConfig",
      `[route-convention] pageConfig.safeArea in ${routeKey} is invalid.`,
    );
  for (const key of Object.keys(safeArea)) {
    if (key !== "top" && key !== "bottom" && key !== "android") {
      throw new ClientRouteError(
        "invalidPageConfig",
        `[route-convention] unsupported pageConfig.safeArea option "${key}" in ${routeKey}`,
      );
    }
  }
  for (const side of ["top", "bottom"] as const) {
    if (safeArea[side] !== undefined && typeof safeArea[side] !== "boolean")
      throw new ClientRouteError(
        "invalidPageConfig",
        `[route-convention] pageConfig.safeArea.${side} in ${routeKey} must be a boolean.`,
      );
  }
  if (
    safeArea.android !== undefined &&
    safeArea.android !== "auto" &&
    safeArea.android !== "edge-to-edge" &&
    safeArea.android !== "none"
  ) {
    throw new ClientRouteError(
      "invalidPageConfig",
      `[route-convention] pageConfig.safeArea.android in ${routeKey} is invalid.`,
    );
  }
};

/** @internal */
export const mergePageConfigs = (configChain: PageConfig[] = []): PageConfig => {
  const merged: PageConfig = {};
  for (const config of configChain) {
    for (const key of pageConfigKeys) {
      const value = config[key];
      if (value === undefined) continue;
      if (key === "safeArea" && isRecord(merged.safeArea) && isRecord(value)) {
        merged.safeArea = { ...merged.safeArea, ...value };
      } else {
        (merged as Record<keyof PageConfig, unknown>)[key] = value;
      }
    }
  }
  return merged;
};

/** @internal */
export const getExplicitPageConfigKeys = (
  configChain: PageConfig[] = [],
): Partial<Record<keyof PageConfig, boolean>> => {
  const explicitKeys: Partial<Record<keyof PageConfig, boolean>> = {};
  for (const config of configChain) {
    for (const key of pageConfigKeys) {
      if (hasOwn(config, key)) explicitKeys[key] = true;
    }
  }
  return explicitKeys;
};

//? Not in `csrTypes.ts`: under `react-server`, `react` exports no `createContext` or hooks, so the RSC worker (via
//? `routeTreeBuilder.ts`) needs this react-free half of the page frame contract.
/** @internal */
export const defaultPageState: PageState = {
  transition: "none",
  topSafeArea: 0,
  bottomSafeArea: 0,
  topInset: 0,
  bottomInset: 0,
  gesture: true,
  cache: false,
  ssr: "stream",
  topSafeAreaColor: "var(--color-background, Canvas)",
  bottomSafeAreaColor: "var(--color-background, Canvas)",
};

/** @internal */
export const resolvePageState = ({
  configChain = [],
  path,
  basePath,
  platform,
  deviceSafeArea,
  cssSafeArea,
  width,
}: ResolvePageStateOptions): PageState => {
  const profile = getPlatformFrameProfile(platform);
  const routeRole = getRouteRoleFrameDefaults(path, platform, basePath);
  const config = mergePageConfigs([profile, routeRole, ...configChain]);
  const explicitKeys = getExplicitPageConfigKeys(configChain);
  const safeArea = resolveSafeArea({
    safeArea: config.safeArea,
    platform,
    deviceSafeArea,
    cssSafeArea,
  });
  const transition = valueAt(config.transition, width) ?? "none";
  const responsive = isResponsive(config.topInset) || isResponsive(config.bottomInset);
  const safeAreaEnv = platform === "web" ? resolveSafeAreaEnv(config.safeArea) : undefined;
  const overlay = resolveOverlay(config.overlay);
  return {
    transition,
    ...(isResponsive(config.transition) ? { responsiveTransition: config.transition } : {}),
    ...(config.previousPageStays === undefined ? {} : { previousPageStays: config.previousPageStays }),
    topSafeArea: safeArea.top,
    bottomSafeArea: safeArea.bottom,
    topInset: insetAt(config.topInset, width),
    bottomInset: insetAt(config.bottomInset, width),
    ...(responsive
      ? {
          responsiveInset: {
            top: isResponsive(config.topInset) ? config.topInset : { base: resolveInset(config.topInset) },
            bottom: isResponsive(config.bottomInset) ? config.bottomInset : { base: resolveInset(config.bottomInset) },
          },
        }
      : {}),
    ...(safeAreaEnv ? { safeAreaEnv } : {}),
    ...(overlay ? { overlay } : {}),
    ...(config.navbarMotion ? { navbarMotion: config.navbarMotion } : {}),
    //? A plain "none" keeps the `gesture` the page asks for; by width, it is asked for where the page slides.
    gesture:
      transition === "none" && (!explicitKeys.gesture || isResponsive(config.transition))
        ? false
        : (config.gesture ?? false),
    cache: config.cache ?? false,
    ...(config.remount === false ? { remount: false } : {}),
    ssr: config.ssr ?? "stream",
    topSafeAreaColor: config.topSafeAreaColor ?? (overlay?.top ? "transparent" : defaultPageState.topSafeAreaColor),
    bottomSafeAreaColor:
      config.bottomSafeAreaColor ?? (overlay?.bottom ? "transparent" : defaultPageState.bottomSafeAreaColor),
  };
};

const resolveOverlay = (overlay?: PageOverlayConfig): { top: boolean; bottom: boolean } | undefined => {
  if (overlay === true) return { top: true, bottom: true };
  if (overlay === "top") return { top: true, bottom: false };
  if (overlay === "bottom") return { top: false, bottom: true };
  return undefined;
};

const resolveInset = (inset?: number | boolean): number => {
  if (inset === true) return DEFAULT_BOOLEAN_INSET;
  return inset || 0;
};

//? A browser has no safe-area API for script, so a page that asks for one on the web is padded by `env()` itself.
const resolveSafeAreaEnv = (safeArea?: PageSafeAreaConfig): { top: boolean; bottom: boolean } | undefined => {
  if (safeArea === undefined || safeArea === false) return undefined;
  const top = safeArea === true || safeArea === "top" || (isRecord(safeArea) && safeArea.top !== false);
  const bottom = safeArea === true || safeArea === "bottom" || (isRecord(safeArea) && safeArea.bottom !== false);
  return top || bottom ? { top, bottom } : undefined;
};

const getPlatformFrameProfile = (platform: DevicePlatform): PageConfig => {
  if (platform === "ios") return { safeArea: true, transition: "stack" };
  if (platform === "android") return { safeArea: { android: "auto" }, transition: "scaleOut", gesture: false };
  return { safeArea: false, transition: "none", gesture: false };
};

const getRouteRoleFrameDefaults = (path: string, platform: DevicePlatform, basePath?: string): PageConfig => {
  const normalizedBasePath = trimSlashes(basePath ?? "");
  const depth = path
    .split("/")
    .filter(Boolean)
    .filter((segment) => segment !== "[lang]" && segment !== ":lang")
    .filter((segment) => (normalizedBasePath ? segment !== normalizedBasePath : true)).length;
  if (depth <= 1) return { transition: "none", gesture: false, cache: true };
  return {
    transition: platform === "ios" ? "stack" : platform === "android" ? "scaleOut" : "none",
    gesture: platform === "ios",
  };
};

const resolveSafeArea = ({
  safeArea,
  platform,
  deviceSafeArea,
  cssSafeArea,
}: {
  safeArea?: PageSafeAreaConfig;
  platform: DevicePlatform;
  deviceSafeArea: SafeAreaInsets;
  cssSafeArea?: SafeAreaInsets;
}): SafeAreaInsets => {
  if (safeArea === false) return { top: 0, bottom: 0 };
  const enabledAt = (side: "top" | "bottom") =>
    safeArea === true ||
    safeArea === side ||
    (isRecord(safeArea) ? safeArea[side] !== false : safeArea === undefined && platform !== "web");
  const [topEnabled, bottomEnabled] = [enabledAt("top"), enabledAt("bottom")];
  if (platform === "android") {
    const androidMode = isRecord(safeArea) ? safeArea.android : "auto";
    if (androidMode === "none") return { top: 0, bottom: 0 };
    const source =
      androidMode === "edge-to-edge"
        ? maxInsets(deviceSafeArea, cssSafeArea)
        : cssSafeArea && hasInset(cssSafeArea)
          ? cssSafeArea
          : null;
    return {
      top: topEnabled && source ? source.top : 0,
      bottom: bottomEnabled && source ? source.bottom : 0,
    };
  }
  //? A browser's only safe-area source is the CSS probe, which `viewport-fit=cover` makes report the notch.
  const source = platform === "web" && cssSafeArea ? cssSafeArea : deviceSafeArea;
  return {
    top: topEnabled ? source.top : 0,
    bottom: bottomEnabled ? source.bottom : 0,
  };
};

const hasInset = (insets: SafeAreaInsets) => insets.top > 0 || insets.bottom > 0;

const maxInsets = (a: SafeAreaInsets, b?: SafeAreaInsets): SafeAreaInsets => ({
  top: Math.max(a.top, b?.top ?? 0),
  bottom: Math.max(a.bottom, b?.bottom ?? 0),
});

/** @internal */
export const readCssSafeAreaInsets = (): SafeAreaInsets => {
  if (typeof window === "undefined") return { top: 0, bottom: 0 };
  const style = window.getComputedStyle?.(document.documentElement);
  return {
    top: readCssPixel(style?.getPropertyValue("--akan-native-safe-area-top")) || readCssEnvProbe("top"),
    bottom: readCssPixel(style?.getPropertyValue("--akan-native-safe-area-bottom")) || readCssEnvProbe("bottom"),
  };
};

const readCssEnvProbe = (side: "top" | "bottom") => {
  if (typeof document === "undefined") return 0;
  const probe = document.createElement("div");
  probe.style.position = "fixed";
  probe.style.visibility = "hidden";
  probe.style.pointerEvents = "none";
  probe.style[side] = `env(safe-area-inset-${side})`;
  document.documentElement.appendChild(probe);
  const value = readCssPixel(window.getComputedStyle(probe)[side]);
  probe.remove();
  return value;
};

const readCssPixel = (value?: string) => {
  if (!value) return 0;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
