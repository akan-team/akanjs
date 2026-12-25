import path from "node:path";
import type { BunPlugin } from "bun";
import type { App } from "../command";
import { resolveFileCandidate, TsconfigPaths } from "./moduleResolution";

export interface ExternalizeFrameworkOptions {
  app: App;
  /** Prefixes to bundle rather than externalize; defaults to `akanjs/`, `@apps/`, `@libs/`. */
  include?: string[];
  /** Bare specifiers to force-externalize, overriding `include`. */
  extra?: string[];
}

// Bundled so they pass the barrel and `"use client"` transforms; resolved at runtime they would drag
// react-dom/client side effects into the server graph.
const DEFAULT_INCLUDE = ["akanjs/", "@apps/", "@libs/"];

// Runtime hosts and singleton framework packages stay external; ordinary npm dependencies are bundled.
const DEFAULT_EXCLUDE_EXACT = new Set<string>(["akanjs/webkit", "@akanjs/cli", "@akanjs/devkit"]);
const DEFAULT_EXCLUDE_PREFIX = ["@akanjs/cli/", "@akanjs/devkit/"];
//? A CI server's pages reach the pipeline plan contract, and the image installs no devkit; the entry imports no package.
const BUNDLED_DEVKIT_ENTRIES = new Set<string>(["@akanjs/devkit/pipeline/plan"]);
const OPTIONAL_BACKEND_EXTERNAL_EXACT = new Set<string>([
  "@simplewebauthn/server",
  "bullmq",
  "ioredis",
  "postgres",
  "protobufjs",
]);
const RUNTIME_EXTERNAL_EXACT = new Set<string>([
  "react",
  "react-dom",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "react-server-dom-webpack",
  "react-server-dom-webpack/server.node",
  "react-server-dom-webpack/client.node",
  "react-server-dom-webpack/client.browser",
]);
const RUNTIME_EXTERNAL_PREFIX = ["react-dom/", "react-server-dom-webpack/"];

// Rejected `Bun.build` options: `external` also applies at macro time (ENOENT "react"), and `packages: "external"`
// externalizes workspace and npm packages the runtime does not install. onResolve shapes only the output graph.
export async function createExternalizeFrameworkPlugin(options: ExternalizeFrameworkOptions): Promise<BunPlugin> {
  const tsconfig = await options.app.getTsConfig();
  const includePrefixes = options.include ?? DEFAULT_INCLUDE;
  const extraExact = new Set(options.extra ?? []);
  const workspaceRoot = options.app.workspace.workspaceRoot;
  const tsconfigPaths = new TsconfigPaths(workspaceRoot, tsconfig.compilerOptions.paths);

  async function resolveWorkspaceSubpath(spec: string): Promise<string | null> {
    if (!workspaceRoot) return null;
    for (const candidate of tsconfigPaths.wildcard(spec) ?? []) {
      const hit = await resolveFileCandidate(candidate);
      if (hit) return hit;
    }
    for (const [pkg, [entryFile]] of tsconfigPaths.exactEntries()) {
      if (!entryFile || !spec.startsWith(`${pkg}/`)) continue;
      const hit = await resolveFileCandidate(path.join(path.dirname(entryFile), spec.slice(pkg.length + 1)));
      if (hit) return hit;
    }
    return null;
  }

  return {
    name: "akan-externalize-framework",
    setup(build) {
      build.onResolve({ filter: /.*/ }, async (args) => {
        const spec = args.path;
        if (spec === "." || spec === ".." || spec.startsWith("./") || spec.startsWith("../") || spec.startsWith("/"))
          return undefined;
        if (BUNDLED_DEVKIT_ENTRIES.has(spec)) return undefined;
        if (extraExact.has(spec) || DEFAULT_EXCLUDE_EXACT.has(spec)) return { path: spec, external: true };
        for (const prefix of DEFAULT_EXCLUDE_PREFIX) {
          if (spec.startsWith(prefix)) return { path: spec, external: true };
        }
        if (OPTIONAL_BACKEND_EXTERNAL_EXACT.has(spec)) return { path: spec, external: true };
        if (RUNTIME_EXTERNAL_EXACT.has(spec)) return { path: spec, external: true };
        for (const prefix of RUNTIME_EXTERNAL_PREFIX) {
          if (spec.startsWith(prefix)) return { path: spec, external: true };
        }
        // Bun resolves only root tsconfig `paths`, so a rewritten `akanjs/client/cookie` would silently stay external.
        if (!includePrefixes.some((prefix) => spec.startsWith(prefix))) return undefined;
        const resolved = await resolveWorkspaceSubpath(spec);
        return resolved ? { path: resolved } : undefined;
      });
    },
  };
}
