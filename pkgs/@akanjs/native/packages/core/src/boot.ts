// Page boot data written by the host's /__akan_native/init.js before the app bundle runs
// (docs/architecture.md §3.1).

import { loadAcl, type ResolvedAcl } from "./acl.ts";

export const PLATFORMS = ["web", "macos", "windows", "linux", "ios", "android"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const DESKTOP_OSES = ["macos", "windows", "linux"] as const;
export type DesktopOs = (typeof DESKTOP_OSES)[number];

/**
 * How a host provides a plugin:
 * - "web": the plugin's web implementation runs inside the WebView
 * - { methods, events }: the host has a native implementation of these
 * A plugin missing from the map is unsupported on that host (web platform excepted).
 */
/**
 * "web": the page runs the web implementation. An object: the host implements these methods and
 * events; with `web: true` the others fall back to the web implementation (e.g. macOS camera:
 * native permission state, getUserMedia capture).
 */
/**
 * `coalesce`: events whose payload is a snapshot (progress, sizes, positions): the host sends only the
 * latest of a burst (architecture review stage 4, `coalesce: "latest"`).
 */
export type PluginDecl = "web" | { methods: string[]; events: string[]; web?: true; coalesce?: string[] };

/** The page without a window (background plugin), by its path in the web bundle. */
export const BACKGROUND_PAGE = "_akan/background.html";

export interface AppInfo {
  id: string;
  name: string;
  version: string;
  build?: number;
  /** The package the app was installed from, whose next one updates it (`build linux --package deb`, `build macos --package pkg`). */
  packagedAs?: "deb" | "pkg" | "msix";
  /** macOS: signed for the App Sandbox (`--sandbox`), where the app cannot write to the folder it is installed in. */
  sandboxed?: true;
}

/** What `updates` cannot do for an app from a package, whose next one replaces it: `isSupported` is false for these. */
export const NOT_IN_A_PACKAGE: readonly string[] = ["download", "apply", "setChannel"];

export interface AkanNativeBoot {
  v: 1;
  platform: Platform;
  runtimeVersion: string;
  dev: boolean;
  app: AppInfo | null;
  /** Desktop: nobody is there to answer a question (desktop.recovery "reload"). */
  unattended?: true;
  env: Record<string, string>;
  plugins: Record<string, PluginDecl>;
  /** With the background plugin: the plugins that need no window, all that BACKGROUND_PAGE is told of. */
  windowless?: string[];
  /** Of those plugins, the methods that need a window after all. The host refuses BACKGROUND_PAGE's calls of them. */
  windowed?: Record<string, string[]>;
  /** Desktop: this page's window (1 = the window the app opened, SH-6). Absent elsewhere. */
  windowId?: number;
  /** The resolved capabilities (PL-11). The host enforces them; the page applies them to web implementations. */
  acl?: ResolvedAcl;
  /** Native hosts: fingerprint of what the binary provides natively; web bundles must match it (UP-3). */
  nativeApi?: string;
  /** Native hosts: bridge v1.1 features (protocol.ts BRIDGE_FEATURES). */
  bridge?: { features: string[] };
  /** The app's origin, set by the shell (the web: the page's): the one value origin checks use. */
  origin?: string;
  /** Native hosts: the page's engine (wkwebview, webview2, webkitgtk, android-webview) and its version. */
  engine?: string;
  engineVersion?: string;
  /**
   * "page" when the shell took the WebView's own keyboard avoidance away (keyboard mode "none", iOS and Android), so
   * nothing pans the page to a focused field and the page lays itself out from the keyboard plugin's events.
   */
  keyboardAvoidance?: "page";
}

/** The global object. init.js fills the boot fields, @akanjs/native/core adds `receive`. */
export interface AkanNativeGlobal extends Partial<AkanNativeBoot> {
  /** Entry point for host → JS messages (responses on Android, events everywhere). */
  receive?: (message: unknown) => void;
  /** Shared runtime state, so that duplicated copies of @akanjs/native/core in one page agree. */
  __runtime?: unknown;
  /** Set by the app: a mark of who is signed in, "anon" for nobody, for what must not reach another person (restored.ts). */
  person?: () => string;
}

export function akanNativeGlobal(): AkanNativeGlobal {
  const g = globalThis as { __AKAN_NATIVE__?: AkanNativeGlobal };
  g.__AKAN_NATIVE__ ??= {};
  return g.__AKAN_NATIVE__;
}

/** A dialog or a camera has nowhere to show in the page without a window, so there `isSupported()` is false for them. */
function pagePlugins({ plugins = {}, windowless, windowed = {} }: AkanNativeGlobal): Record<string, PluginDecl> {
  if (!windowless || typeof location === "undefined" || location.pathname !== `/${BACKGROUND_PAGE}`) return plugins;
  return Object.fromEntries(
    Object.entries(plugins).flatMap(([id, decl]) => {
      if (!windowless.includes(id)) return [];
      const refused = windowed[id];
      if (!refused || decl === "web") return [[id, decl]];
      return [[id, { ...decl, methods: decl.methods.filter((method) => !refused.includes(method)) }]];
    }),
  );
}

/**
 * Reads the boot data. Without init.js (plain dev server, unit tests) the page
 * behaves as the web platform with an empty env.
 */
export function readBoot(): AkanNativeBoot {
  const g = akanNativeGlobal();
  const acl = loadAcl(g).acl;
  return {
    v: 1,
    platform: g.platform && PLATFORMS.includes(g.platform) ? g.platform : "web",
    runtimeVersion: typeof g.runtimeVersion === "string" ? g.runtimeVersion : "0.0.0",
    dev: g.dev === true,
    app: g.app ?? null,
    env: Object.freeze({ ...(g.env ?? {}) }),
    plugins: pagePlugins(g),
    ...(typeof g.windowId === "number" ? { windowId: g.windowId } : {}),
    // A malformed ACL denies everything, as on the hosts (acl.ts loadAcl).
    ...(acl ? { acl } : {}),
    ...(typeof g.nativeApi === "string" ? { nativeApi: g.nativeApi } : {}),
    ...(typeof g.origin === "string"
      ? { origin: g.origin }
      : typeof location !== "undefined" && location.origin !== "null"
        ? { origin: location.origin }
        : {}),
    ...(typeof g.engine === "string" ? { engine: g.engine } : {}),
    ...(typeof g.engineVersion === "string" ? { engineVersion: g.engineVersion } : {}),
    ...(g.keyboardAvoidance === "page" ? { keyboardAvoidance: "page" as const } : {}),
  };
}
