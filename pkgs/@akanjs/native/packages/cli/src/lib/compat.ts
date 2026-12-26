// Web bundle ↔ native shell compatibility (UP-3, docs/architecture.md "버전 호환 규칙").
//
// An app binary can only run web bundles that expect exactly what it provides natively: the
// bridge protocol, the akan-native runtime's minor version, the plugins it declares (and the native
// plugins' versions), the capabilities it enforces and the permissions it declares. All of that is
// baked into the binary (boot.json, Info.plist, AndroidManifest), so a web-only update (UP-2) may
// only ship when these are unchanged. They are hashed into `nativeApi`: boot.json carries the hash
// (the page reads it as `nativeApi` from @akanjs/native/core), and every native build writes bundle.json
// with the hash and what went into it, so `akan-native compat` can say what changed.
//
// Capacitor instead forgets a live-update bundle whenever the binary's versionCode/versionName
// changes (capacitor/android/.../Bridge.java:429-455, CAPBridgeViewController.swift:18-30): safe
// but coarse, a new binary with the same native surface still drops every web update.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { Platform, PluginDecl, ResolvedAcl } from "../../../core/src/index.ts";
import { BRIDGE_FEATURES } from "../../../core/src/protocol.ts";
import { healthNeeds } from "./health.ts";
import type { WebPages } from "./html.ts";
import { iosLibraryNames } from "./ios-libraries.ts";
import { CliError } from "./log.ts";
import { keyOf, lockedLibraries, versionOf } from "./native-lock.ts";
import type { PluginManifest, Project } from "./project.ts";
import { PACKAGE_ROOT } from "./root.ts";

export const BUNDLE_FILE = "bundle.json";

export interface NativeApi {
  /** Bridge protocol version (architecture.md §4) and the v1.1 features the hosts speak. */
  protocol: 1;
  features: string[];
  /** @akanjs/native/core major.minor, or major alone from 1.0 on (semver caret compatibility). */
  runtime: string;
  platform: Platform;
  /**
   * Every plugin the binary declares, without its `optional` methods, and the package version of native implementations.
   * A plugin that is `optional` as a whole is left out: a page goes on without it.
   */
  plugins: Record<string, { decl: PluginDecl; version?: string }>;
  /** The capabilities the binary enforces (PL-11). */
  acl: ResolvedAcl | null;
  /** App-level permissions (C8) and deep-link schemes the binary declares. */
  permissions: string[];
  deepLinks: string[];
}

export interface BundleInfo {
  schema: 1;
  app: { id: string; version: string; build: number };
  platform: Platform;
  runtimeVersion: string;
  nativeApi: { hash: string; inputs: NativeApi };
  /** Android: the pinned Maven libraries in the binary, "group:artifact:version". No part of the hash. */
  libraries?: string[];
  /** sha256 of the web files (the documents as served and public/), for update integrity later. */
  web: {
    hash: string;
    files: number;
    /** The AKAN_PUBLIC_* the page inlined, keys sorted; akan records it after the build, and an update must repeat it. */
    publicEnv?: Record<string, string>;
    /** sha256 of JSON.stringify(publicEnv), hex. */
    publicEnvHash?: string;
  };
  /** A phone build with updates: what its binary reads (updates.json), the floor of every release's sequence included. */
  updates?: {
    protocol: 2;
    url: string;
    channel: string;
    keyIds: string[];
    embeddedSequence: number;
    /** updates.report.url, so a server registering the binary can check the reports come to it. */
    reportUrl?: string;
  };
}

/** "0.1.4" → "0.1", "1.2.0" → "1". */
export function runtimeLine(version: string): string {
  const [major = "0", minor = "0"] = version.split(".");
  return major === "0" ? `0.${minor}` : major;
}

function packageVersion(dir: string): string | undefined {
  const path = join(dir, "package.json");
  if (!existsSync(path)) return undefined;
  const version = (JSON.parse(readFileSync(path, "utf8")) as { version?: unknown }).version;
  return typeof version === "string" ? version : undefined;
}

const isOptional = ({ methods, optional, events }: PluginManifest) =>
  methods.length > 0 && events.length === 0 && methods.every((name) => optional?.includes(name));

/** The capabilities without the methods a page asks for first (a manifest's `optional`). */
function comparedAcl(acl: ResolvedAcl, compared: (id: string, items: string[]) => string[]): ResolvedAcl {
  const denied = Object.entries(acl.denied ?? {}).map(([id, items]) => [id, compared(id, items)] as const);
  return {
    ...acl,
    grants: acl.grants
      .map((grant) => (grant.items === "*" ? grant : { ...grant, items: compared(grant.plugin, grant.items) }))
      .filter(({ items }) => items.length > 0),
    ...(acl.denied ? { denied: Object.fromEntries(denied.filter(([, items]) => items.length > 0)) } : {}),
  };
}

export function nativeApi(
  project: Project,
  platform: Platform,
  decls: Record<string, PluginDecl>,
  acl: ResolvedAcl | undefined,
  runtimeVersion: string,
): NativeApi {
  const dirs = new Map(project.plugins.map((p) => [p.manifest.id, p.dir]));
  const optional = new Map(project.plugins.map((p) => [p.manifest.id, p.manifest.optional ?? []]));
  const compared = (id: string, names: string[]) => names.filter((name) => !optional.get(id)?.includes(name));
  const left = new Set(project.plugins.filter((p) => isOptional(p.manifest)).map((p) => p.manifest.id));
  const plugins: NativeApi["plugins"] = {};
  for (const [id, decl] of Object.entries(decls)) {
    if (left.has(id)) continue;
    // A builtin plugin ships with the runtime and has its version; another one its package's.
    const dir = dirs.get(id) ?? "";
    const version =
      decl === "web" ? undefined : dir.startsWith(join(PACKAGE_ROOT, "plugins")) ? runtimeVersion : packageVersion(dir);
    const known = decl === "web" ? decl : { ...decl, methods: compared(id, decl.methods) };
    plugins[id] = { decl: known, ...(version ? { version } : {}) };
  }
  return {
    protocol: 1,
    features: [...BRIDGE_FEATURES],
    runtime: runtimeLine(runtimeVersion),
    platform,
    plugins,
    acl: acl ? comparedAcl(acl, compared) : null,
    permissions: [
      ...Object.keys(project.config.permissions),
      ...(project.config.localNetwork?.access ? ["local-network"] : []),
      ...(project.config.localNetwork?.services ?? []).map((type) => `local-network ${type}`),
      ...healthNeeds(platform, project.config.health),
    ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    deepLinks: [...project.config.deepLinks.schemes].sort(),
  };
}

/** JSON with sorted object keys (arrays keep their order), so the hash does not depend on it. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    return `{${entries
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function nativeApiHash(api: NativeApi): string {
  return createHash("sha256").update(canonical(api)).digest("hex").slice(0, 16);
}

/** Why a bundle built against `bundle` cannot run in a binary that provides `installed` (empty: it can). */
export function compatProblems(installed: NativeApi, bundle: NativeApi): string[] {
  const problems: string[] = [];
  if (installed.platform !== bundle.platform)
    return [`the bundle is for ${bundle.platform}, the app is ${installed.platform}`];
  if (installed.protocol !== bundle.protocol)
    problems.push(`bridge protocol ${bundle.protocol} vs ${installed.protocol}`);
  const features = (api: NativeApi) => [...(api.features ?? [])].sort().join(", ") || "none";
  if (features(installed) !== features(bundle))
    problems.push(`bridge features ${features(bundle)} vs ${features(installed)} in the app`);
  if (installed.runtime !== bundle.runtime)
    problems.push(`akan-native runtime ${bundle.runtime} vs ${installed.runtime} in the app`);
  const ids = [...new Set([...Object.keys(installed.plugins), ...Object.keys(bundle.plugins)])].sort();
  for (const id of ids) {
    const a = installed.plugins[id];
    const b = bundle.plugins[id];
    if (!a) problems.push(`plugin ${id} is not in the app`);
    else if (!b) problems.push(`plugin ${id} is in the app but not in the bundle`);
    else {
      if (a.version !== b.version) problems.push(`plugin ${id} ${b.version ?? "?"} vs ${a.version ?? "?"} in the app`);
      const describe = (d: PluginDecl) =>
        d === "web"
          ? "web"
          : `native: ${d.methods.join(", ")}${d.events.length ? `; events ${d.events.join(", ")}` : ""}${d.web ? " (+web)" : ""}`;
      if (canonical(a.decl) !== canonical(b.decl))
        problems.push(`plugin ${id} is ${describe(b.decl)} in the bundle, ${describe(a.decl)} in the app`);
    }
  }
  if (canonical(installed.acl) !== canonical(bundle.acl)) problems.push("capabilities changed");
  if (canonical(installed.permissions) !== canonical(bundle.permissions))
    problems.push(`permissions [${bundle.permissions.join(", ")}] vs [${installed.permissions.join(", ")}] in the app`);
  if (canonical(installed.deepLinks) !== canonical(bundle.deepLinks))
    problems.push(
      `deep link schemes [${bundle.deepLinks.join(", ")}] vs [${installed.deepLinks.join(", ")}] in the app`,
    );
  return problems;
}

/** A web file's path in its bundle, as a manifest lists it: "/" between folders on every OS, since phones refuse "\". */
export const webPath = (webDir: string, file: string, path = { relative, sep }) =>
  path.relative(webDir, file).split(path.sep).join("/");

function webHash(webDir: string, pages: WebPages): { hash: string; files: number } {
  const hash = createHash("sha256");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(webDir);
  for (const file of files) {
    const rel = webPath(webDir, file);
    hash.update(`${rel}\0`);
    hash.update(pages[rel] ?? readFileSync(file));
    hash.update("\0");
  }
  return { hash: hash.digest("hex"), files: files.length };
}

/** The pinned libraries the binary of `platform` carries. */
export function bundledLibraries(
  { plugins, appDir }: Pick<Project, "plugins" | "appDir">,
  platform: Platform,
): string[] {
  if (platform === "ios") return iosLibraryNames(appDir, plugins);
  if (platform !== "android") return [];
  const roots = plugins.flatMap(({ manifest: { android } }) =>
    android && typeof android === "object" ? (android.maven ?? []) : [],
  );
  return lockedLibraries(appDir, roots).map(({ coordinate }) => coordinate);
}

/** Libraries that differ from the binary's, which a web-only update leaves as they are there. */
export function libraryChanges(installed: string[], now: string[]): string[] {
  const [before, after] = [installed, now].map((list) => new Map(list.map((c) => [keyOf(c), versionOf(c)])));
  const names = [...new Set([...(before?.keys() ?? []), ...(after?.keys() ?? [])])].sort();
  return names.flatMap((name) => {
    const [had, has] = [before?.get(name), after?.get(name)];
    return had === has ? [] : `${name} ${had ?? "none"} in the app, ${has ?? "none"} now`;
  });
}

/** Writes <outDir>/bundle.json for a native build. */
export function writeBundleInfo(
  outDir: string,
  project: Project,
  platform: Platform,
  runtimeVersion: string,
  api: NativeApi,
  webDir: string,
  pages: WebPages,
): BundleInfo {
  const { app } = project.config;
  const libraries = bundledLibraries(project, platform);
  const info: BundleInfo = {
    schema: 1,
    app: { id: app.id, version: app.version, build: app.build },
    platform,
    runtimeVersion,
    nativeApi: { hash: nativeApiHash(api), inputs: api },
    ...(libraries.length ? { libraries } : {}),
    web: webHash(webDir, pages),
  };
  writeFileSync(join(outDir, BUNDLE_FILE), `${JSON.stringify(info, null, 2)}\n`);
  return info;
}

export function readBundleInfo(path: string): BundleInfo {
  if (!existsSync(path)) throw new CliError(`${path} not found`);
  const info = JSON.parse(readFileSync(path, "utf8")) as BundleInfo;
  if (info?.schema !== 1 || !info.nativeApi?.inputs)
    throw new CliError(`${path} is not an akan-native bundle.json (schema 1)`);
  return info;
}
