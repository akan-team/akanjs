import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import type { App } from "../command";
import { AsyncDefaultExportDetector } from "../transforms/asyncDefaultExportDetector";
import { MacroStandIn } from "../transforms/macroStandIn";
import { ModelReference } from "../transforms/modelReference";
import { StoreBootstrap } from "../transforms/storeBootstrap";
import { FileSys } from "../util/fileSys";

export interface PageEntry {
  key: string;
  moduleAbsPath: string;
  seedAbsPaths?: string[];
}

const LAYOUT_KEY_RE = /^\.\/(.+\/)?_layout\.(tsx|ts|jsx|js)$/;

const IMPLICIT_LAYOUT_DIR = path.join(".akan", "generated", "root-layouts");
const IMPLICIT_DICT_DIR = path.join(".akan", "generated", "dict");
const IMPLICIT_OVERRIDES_DIR = path.join(".akan", "generated", "overrides");
const OVERRIDES_KEY_RE = /^\.\/(.+\/)?_overrides\.(tsx|ts|jsx|js)$/;

const posixRelative = (fromDir: string, toAbsPath: string) =>
  path.relative(fromDir, toAbsPath).split(path.sep).join("/");

const importSpecifier = (fromAbsPath: string, toAbsPath: string) => {
  const rel = posixRelative(path.dirname(fromAbsPath), toAbsPath);
  return rel.startsWith(".") ? rel : `./${rel}`;
};

//? The boot build's worker, the resident builder and the registry's worker each write them, over what another is bundling.
async function writeGeneratedFile(absPath: string, source: string): Promise<void> {
  const written = await Bun.file(absPath)
    .text()
    .catch(() => null);
  if (written !== source) await FileSys.writeTextAtomic(absPath, source);
}

// UiOverrideProvider is a client component, so `_overrides.tsx` mounts through a generated "use client" layout.
async function writeGeneratedOverridesLayoutFile(opts: {
  appCwdPath: string;
  key: string;
  userAbsPath: string;
}): Promise<string> {
  const filename = `${opts.key.replace(/^\.\//, "").replace(/[^a-zA-Z0-9]+/g, "_")}.tsx`;
  const absPath = path.join(path.resolve(opts.appCwdPath), IMPLICIT_OVERRIDES_DIR, filename);
  const source = `"use client";
import { UiOverrideProvider } from "akanjs/ui/UiOverride/UiOverride.tsx";
import { createElement, type ReactNode } from "react";
import value from ${JSON.stringify(importSpecifier(absPath, opts.userAbsPath))};

export default function AkanUiOverridesLayout({ children }: { children?: ReactNode }) {
  return createElement(UiOverrideProvider, { value }, children);
}
`;
  await writeGeneratedFile(absPath, source);
  return absPath;
}

const WRAPPED_FILE_RE = /^import .+ from ("\.[^"]+");$/gm;

//? Not every wrapper this route set lacks: a build leaves out the dev-only pages a dev server beside it goes on serving.
async function pruneOrphanedWrappers(dirAbsPath: string): Promise<void> {
  const names = await readdir(dirAbsPath).catch(() => [] as string[]);
  await Promise.all(
    names.map(async (name) => {
      const absPath = path.join(dirAbsPath, name);
      const source = await Bun.file(absPath)
        .text()
        .catch(() => "");
      const wrapped = [...source.matchAll(WRAPPED_FILE_RE)].map(([, specifier]) =>
        path.resolve(dirAbsPath, JSON.parse(specifier ?? "") as string),
      );
      const found = await Promise.all(wrapped.map((file) => Bun.file(file).exists()));
      if (found.includes(false)) await rm(absPath, { force: true });
    }),
  );
}

interface RootBoundary {
  sourceKey: string | null;
  sourceAbsPath: string | null;
  segments: string[];
}

export function getRootBoundarySegments(key: string): string[] | null {
  const match = LAYOUT_KEY_RE.exec(key);
  if (!match) return null;
  const prefix = match[1]?.replace(/\/$/, "");
  if (!prefix) return [];
  return prefix.split("/").filter(Boolean);
}

//? The generated root layout serves SSR, CSR and MCP App views alike; an SSR page renders only System's SSR shell.
export const ROOT_LAYOUT_SYSTEM = {
  specifier: "akanjs/ui/System/index.tsx",
  ssrShell: "akanjs/ui/System/SSR.tsx",
  importsNoSsrPageRenders: ["./CSR", "./App"],
} as const;

function implicitRootLayoutKey(segments: string[]): string {
  return `./${[...segments, "__root_layout"].join("/")}.tsx`;
}

export function isImplicitRootLayoutKey(key: string): boolean {
  return key.endsWith("/__root_layout.tsx");
}

function implicitRootLayoutAbsPath(appCwdPath: string, segments: string[]): string {
  const filename = segments.length ? `${segments.join("__")}__root_layout.tsx` : "__root_layout.tsx";
  return path.join(path.resolve(appCwdPath), IMPLICIT_LAYOUT_DIR, filename);
}

export function isRootBoundarySegments(segments: string[], basePaths: Iterable<string>): boolean {
  const firstVisibleIndex = segments.findIndex((segment) => !/^\(.+\)$/.test(segment));
  if (firstVisibleIndex === -1) return segments.length <= 1;
  if (segments.slice(firstVisibleIndex + 1).some((segment) => /^\(.+\)$/.test(segment))) return false;
  const visible = segments.slice(firstVisibleIndex);
  const allowedBasePaths = new Set([...basePaths].map((basePath) => basePath.trim()).filter(Boolean));
  return visible.length === 1 && (firstVisibleIndex > 0 || allowedBasePaths.has(visible[0] ?? ""));
}

function findRootBoundaries(pageKeys: string[], appCwdPath: string, basePaths: Iterable<string>): RootBoundary[] {
  const boundaries = new Map<string, RootBoundary>();
  for (const key of pageKeys) {
    const segments = getRootBoundarySegments(key);
    if (!segments) continue;
    if (!isRootBoundarySegments(segments, basePaths)) continue;
    const id = segments.join("/");
    boundaries.set(id, {
      sourceKey: key,
      sourceAbsPath: path.resolve(appCwdPath, "page", key.replace(/^\.\//, "")),
      segments,
    });
  }
  if (boundaries.size === 0) boundaries.set("", { sourceKey: null, sourceAbsPath: null, segments: [] });
  return [...boundaries.values()].sort((a, b) => a.segments.join("/").localeCompare(b.segments.join("/")));
}

function hasAncestorRootBoundary(boundary: RootBoundary, boundaries: RootBoundary[]): boolean {
  return boundaries.some(
    (candidate) =>
      candidate !== boundary &&
      candidate.segments.length < boundary.segments.length &&
      candidate.segments.every((segment, index) => boundary.segments[index] === segment),
  );
}

function findExplicitRootLayoutAbsPath(pageKeys: string[], appCwdPath: string): string | null {
  const rootLayoutKey = pageKeys.find((key) => {
    const segments = getRootBoundarySegments(key);
    return segments !== null && segments.length === 0;
  });
  return rootLayoutKey ? path.resolve(appCwdPath, "page", rootLayoutKey.replace(/^\.\//, "")) : null;
}

async function assertEnvClientConvention(appCwdPath: string, appName: string) {
  const envPath = path.join(appCwdPath, "env", "env.client.ts");
  if (!(await Bun.file(envPath).exists())) {
    throw new Error(
      `[route-convention] app "${appName}" must provide env/env.client.ts exporting "env" for generated System.Provider`,
    );
  }
}

async function writeGeneratedDictionaryMacroFile(appCwdPath: string, appName: string): Promise<string> {
  const absPath = path.join(path.resolve(appCwdPath), IMPLICIT_DICT_DIR, "useDict.ts");
  const dict = await MacroStandIn.specifierOf(path.resolve(appCwdPath, "lib/dict"), `@apps/${appName}/lib/dict`);
  await writeGeneratedFile(
    absPath,
    `import { getAllDictionary } from "${dict}" with { type: "macro" };

export const allDictionary = getAllDictionary();
`,
  );
  return absPath;
}

async function writeGeneratedRootLayoutFile(opts: {
  appCwdPath: string;
  appName: string;
  boundary: RootBoundary;
  rootSourceAbsPath: string | null;
  includeStoreBootstrap: boolean;
  includeModelReferences: boolean;
  includeSystemProvider: boolean;
}): Promise<string> {
  await assertEnvClientConvention(opts.appCwdPath, opts.appName);
  const dictMacroAbsPath = opts.includeSystemProvider
    ? await writeGeneratedDictionaryMacroFile(opts.appCwdPath, opts.appName)
    : null;
  const absPath = implicitRootLayoutAbsPath(opts.appCwdPath, opts.boundary.segments);
  const dictMacroSpecifier = dictMacroAbsPath ? importSpecifier(absPath, dictMacroAbsPath) : null;
  const sourceSpecifier = opts.boundary.sourceAbsPath ? importSpecifier(absPath, opts.boundary.sourceAbsPath) : null;
  const inheritedSourceAbsPath =
    opts.rootSourceAbsPath && opts.rootSourceAbsPath !== opts.boundary.sourceAbsPath ? opts.rootSourceAbsPath : null;
  const inheritedSourceSpecifier = inheritedSourceAbsPath ? importSpecifier(absPath, inheritedSourceAbsPath) : null;
  const referencesImport =
    opts.includeStoreBootstrap && opts.includeModelReferences
      ? `import ${JSON.stringify(ModelReference.registrySpecifier(opts.appName))};\n`
      : "";
  const storeImport = opts.includeStoreBootstrap ? `${StoreBootstrap.source(opts.appName)}${referencesImport}` : "";
  const inheritedLabel = inheritedSourceAbsPath ? posixRelative(opts.appCwdPath, inheritedSourceAbsPath) : "";
  const inheritedImport = inheritedSourceSpecifier
    ? `import * as inheritedModule from ${JSON.stringify(inheritedSourceSpecifier)};\nconst inheritedLayout = resolveRouteModule(inheritedModule as never, ${JSON.stringify(inheritedLabel)}).module as LayoutModule;\n`
    : "const inheritedLayout: LayoutModule = {};\n";
  const prefix = opts.boundary.segments.find((segment) => !/^\(.+\)$/.test(segment)) ?? null;
  const userLabel = opts.boundary.sourceAbsPath ? posixRelative(opts.appCwdPath, opts.boundary.sourceAbsPath) : "";
  const userImport = sourceSpecifier
    ? `import * as userModule from ${JSON.stringify(sourceSpecifier)};\nconst userLayout = resolveRouteModule(userModule as never, ${JSON.stringify(userLabel)}).module as LayoutModule;\nconst UserLayout = userLayout.default as (props: LayoutProps) => ReactNode | Promise<ReactNode>;\n`
    : "const UserLayout = ({ children }: LayoutProps) => children;\nconst userLayout: LayoutModule = {};\n";
  const isAsyncUserLayout = opts.boundary.sourceAbsPath
    ? await AsyncDefaultExportDetector.detect(opts.boundary.sourceAbsPath)
    : false;
  const userLayoutElement = "<UserLayout params={params} searchParams={searchParams}>{children}</UserLayout>";
  // React has no async client component, so CSR awaits an async layout's node; RSC keeps the element, since
  // awaiting there would hold the shell behind the layout's own awaits instead of streaming it.
  const layoutSignature = isAsyncUserLayout
    ? "export default async function GeneratedLayout"
    : "export default function GeneratedLayout";
  const layoutBinding = isAsyncUserLayout
    ? `  const layout =
    process.env.AKAN_PUBLIC_RENDER_ENV === "csr"
      ? await UserLayout({ params, searchParams, children })
      : ${userLayoutElement};
`
    : opts.includeSystemProvider
      ? `  const layout = ${userLayoutElement};\n`
      : "";
  const layoutReturn = isAsyncUserLayout ? "layout" : userLayoutElement;
  //? Under an ancestor root boundary the route tree merges that root's head itself; merging it here would repeat it.
  const headLayouts = opts.includeSystemProvider ? "[inheritedLayout, userLayout]" : "[userLayout]";
  //? Likewise for the guard: an ancestor root boundary runs its own from its own layer.
  const guardExport = opts.includeSystemProvider
    ? "export const guard = RouteGuards.compose(inheritedLayout.guard, userLayout.guard);"
    : "export const guard = userLayout.guard;";
  const layoutExports = `export async function generateHead(props: PageProps) {
  const heads = await Promise.all(
    ${headLayouts}.map((layout) => (layout.generateHead ? layout.generateHead(props) : layout.head)),
  );
  return RouteHead.mergeNodes(heads);
}

export const NotFound = userLayout.NotFound ?? inheritedLayout.NotFound;
export const Error = userLayout.Error ?? inheritedLayout.Error;
export const pageConfig = userLayout.pageConfig ?? inheritedLayout.pageConfig;
export const Loading = userLayout.Loading;
${guardExport}
RouteDefinition.carryArgs(GeneratedLayout, userLayout.default);

${layoutSignature}({ children, params, searchParams }: LayoutProps) {
${layoutBinding}  return `;
  //? System from its file, not the barrel: a dev registry compiles every module the barrel names, and with them the
  //? optional peers (react-icons) an app drawing none of those components never installs.
  //? The root level's boundary sits inside System.Provider, beside the bridge that starts the router its retry calls.
  //? A CSR render has none: RenderLayer draws a failed level there, and a route control also carries a digest.
  //? Its export is undefined there too, so the `import * as root` of an MCP App view, built as CSR, drops it.
  //? Its texts are in place once it is loaded: a page's head and guards run before System.Provider first renders.
  const source = opts.includeSystemProvider
    ? `import type { LayoutModule, LayoutProps, PageProps } from "akanjs/client";
import { loadFonts, RouteDefinition, RouteGuards, resolveRouteModule, RouteHead, Translator } from "akanjs/client";
import type { ReactNode } from "react";
import { System } from "${ROOT_LAYOUT_SYSTEM.specifier}";
import type { McpAppRootProps } from "akanjs/webkit";
import { RouteLevelBoundary } from "akanjs/webkit/RouteLevelBoundary.tsx";
import { env } from "@apps/${opts.appName}/env/env.client";
import { allDictionary } from ${JSON.stringify(dictMacroSpecifier)};
${storeImport}${inheritedImport}${userImport}
if (process.env.AKAN_PUBLIC_RENDER_ENV === "ssr")
  for (const [lang, dictionary] of Object.entries(allDictionary)) Translator.replace(lang, dictionary as never);
const userFonts = userLayout.fonts ?? inheritedLayout.fonts ?? [];
const defaultFonts = userFonts.filter((font) => font.default);
if (defaultFonts.length > 1) throw new Error("[route-convention] only one default font is allowed per root layout");
const defaultFont = defaultFonts[0];
const defaultFontClassName = defaultFont ? (defaultFont.className ?? \`font-\${defaultFont.name}\`) : undefined;
export const theme = userLayout.theme ?? inheritedLayout.theme;
export const viewport = userLayout.viewport ?? inheritedLayout.viewport;
export const manifest = userLayout.manifest ?? inheritedLayout.manifest;
export const LevelBoundary = process.env.AKAN_PUBLIC_RENDER_ENV === "csr" ? undefined : RouteLevelBoundary;

${layoutExports}(
    <System.Provider
      of={GeneratedLayout as never}
      appName=${JSON.stringify(opts.appName)}
      ${prefix ? `prefix=${JSON.stringify(prefix)}\n      ` : ""}params={params}
      manifest={manifest}
      env={env}
      theme={theme}
      viewport={viewport}
      fonts={loadFonts(userFonts)}
      className={defaultFontClassName}
      layoutStyle={userLayout.layoutStyle ?? inheritedLayout.layoutStyle}
      reconnect={userLayout.reconnect ?? inheritedLayout.reconnect ?? false}
      wsConnect={userLayout.wsConnect ?? inheritedLayout.wsConnect}
      notices={userLayout.notices ?? inheritedLayout.notices}
      allDictionary={process.env.AKAN_PUBLIC_RENDER_ENV === "ssr" ? allDictionary : undefined}
    >
      {process.env.AKAN_PUBLIC_RENDER_ENV === "csr" ? layout : <RouteLevelBoundary>{layout}</RouteLevelBoundary>}
    </System.Provider>
  );
}

export function McpAppRoot({ children, params, path }: McpAppRootProps) {
  return (
    <System.App
      params={params}
      path={path}
      env={env}
      theme={theme}
      viewport={viewport}
      fonts={loadFonts(userFonts)}
      className={defaultFontClassName}
    >
      {children}
    </System.App>
  );
}
`
    : `import type { LayoutModule, LayoutProps, PageProps } from "akanjs/client";
import { RouteDefinition, resolveRouteModule, RouteHead } from "akanjs/client";
import type { ReactNode } from "react";
${inheritedImport}${userImport}
${layoutExports}${layoutReturn};
}
`;
  await writeGeneratedFile(absPath, source);
  return absPath;
}

export async function resolveSsrPageEntries(opts: {
  appCwdPath: string;
  appName: string;
  pageKeys: string[];
  basePaths?: Iterable<string>;
  modelReferences?: boolean;
}): Promise<PageEntry[]> {
  const absPageDir = path.resolve(opts.appCwdPath, "page");
  const hasSt = await Bun.file(path.join(opts.appCwdPath, "lib", "st.ts")).exists();
  const basePaths = opts.basePaths ?? [];
  const rootSourceAbsPath = findExplicitRootLayoutAbsPath(opts.pageKeys, opts.appCwdPath);
  const rootBoundaries = findRootBoundaries(opts.pageKeys, opts.appCwdPath, basePaths);
  const rootLayoutKeys = new Set(
    opts.pageKeys.filter((key) => {
      const segments = getRootBoundarySegments(key);
      return segments !== null && isRootBoundarySegments(segments, basePaths);
    }),
  );
  const base = await Promise.all(
    opts.pageKeys
      .filter((key) => !rootLayoutKeys.has(key))
      .map(async (key) => {
        const userAbsPath = path.resolve(absPageDir, key);
        //? The raw manifest is a seed, so it and its slot components enter the client graph and RSC client manifest.
        if (OVERRIDES_KEY_RE.test(key)) {
          const moduleAbsPath = await writeGeneratedOverridesLayoutFile({
            appCwdPath: opts.appCwdPath,
            key,
            userAbsPath,
          });
          return { key, moduleAbsPath, seedAbsPaths: [userAbsPath] };
        }
        return { key, moduleAbsPath: userAbsPath };
      }),
  );
  const generated = await Promise.all(
    rootBoundaries.map(async (boundary) => ({
      key: implicitRootLayoutKey(boundary.segments),
      moduleAbsPath: await writeGeneratedRootLayoutFile({
        appCwdPath: opts.appCwdPath,
        appName: opts.appName,
        boundary,
        rootSourceAbsPath,
        includeStoreBootstrap: hasSt,
        includeModelReferences: !!opts.modelReferences,
        includeSystemProvider: !hasAncestorRootBoundary(boundary, rootBoundaries),
      }),
      seedAbsPaths: [...new Set([boundary.sourceAbsPath, rootSourceAbsPath].filter((absPath) => absPath !== null))],
    })),
  );
  //? A moved `_overrides.tsx` or root layout leaves a wrapper importing a file that is gone.
  const appCwdAbsPath = path.resolve(opts.appCwdPath);
  await Promise.all(
    [IMPLICIT_OVERRIDES_DIR, IMPLICIT_LAYOUT_DIR].map((dir) => pruneOrphanedWrappers(path.join(appCwdAbsPath, dir))),
  );
  return [...base, ...generated].sort((a, b) => a.key.localeCompare(b.key));
}

export async function resolveSsrPageEntriesForApp(app: App, pageKeys: string[]): Promise<PageEntry[]> {
  const config = await app.getConfig();
  return resolveSsrPageEntries({
    appCwdPath: app.cwdPath,
    appName: app.name,
    pageKeys,
    basePaths: config.basePaths,
    modelReferences: (await StoreBootstrap.scopeOf(app)) === "page",
  });
}
