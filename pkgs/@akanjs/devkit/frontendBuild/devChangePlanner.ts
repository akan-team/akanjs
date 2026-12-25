import path from "node:path";
import { localeOfFile } from "akanjs/common";
import type { ChangeKind, DevChangeAction, DevChangePlan, DevChangeRole } from "akanjs/server/buildContract";
import { MODULE_EXTS } from "../transforms/moduleResolution";

const SOURCE_EXTS = new Set<string>(MODULE_EXTS);
//? Only where an app or a lib keeps code: a running server may write a `.json` of its own elsewhere in the app, and
//? each write would restart it.
const DATA_FILE_RE =
  /[/\\](?:apps|libs)[/\\][^/\\]+[/\\](?:common|env|lib|page|plugin|srvkit|ui|webkit)[/\\](?:.*[/\\])?[^/\\]+\.json$/i;
const CONFIG_BASENAMES = new Set(["akan.config.ts", "bunfig.toml", "tsconfig.json", "package.json"]);
const BARREL_FACETS = new Set(["common", "srvkit", "ui", "webkit", "plugin"]);
const CLIENT_SUFFIXES = [".Template.tsx", ".Unit.tsx", ".Util.tsx", ".View.tsx", ".Zone.tsx", ".store.ts"];
const SHARED_SUFFIXES = [".constant.ts", ".dictionary.ts", ".signal.ts"];
const SERVER_SUFFIXES = [".service.ts", ".document.ts"];
const RUNTIME_METADATA_BASENAMES = new Set(["dict.ts", "sig.ts", "useClient.ts", "useServer.ts"]);

export interface DevChangePlannerOptions {
  workspaceRoot: string;
}

export interface DevChangePlanInput {
  generation: number;
  files: string[];
  kinds: Iterable<Exclude<ChangeKind, "ignore">>;
  generatedFiles?: string[];
  /** The `*.document.ts` files whose filter moved, which the signals in the browser's bundles describe. */
  movedFilters?: string[];
  syncFailed?: boolean;
}

export class DevChangePlanner {
  static isConfigFile(file: string): boolean {
    return CONFIG_BASENAMES.has(path.basename(file));
  }

  static isSourceFile(file: string): boolean {
    return SOURCE_EXTS.has(path.extname(file).toLowerCase());
  }

  static isDataFile(file: string): boolean {
    return DATA_FILE_RE.test(file) && !DevChangePlanner.isConfigFile(file);
  }

  readonly #workspaceRoot: string;

  constructor({ workspaceRoot }: DevChangePlannerOptions) {
    this.#workspaceRoot = path.resolve(workspaceRoot);
  }

  plan({
    generation,
    files,
    kinds,
    generatedFiles = [],
    movedFilters = [],
    syncFailed = false,
  }: DevChangePlanInput): DevChangePlan {
    const fileList = uniqueResolved([...files, ...generatedFiles]);
    const generatedSet = new Set(generatedFiles.map((file) => path.resolve(file)));
    const filterSet = new Set(movedFilters.map((file) => path.resolve(file)));
    const kindSet = new Set(kinds);
    const roles = new Set<DevChangeRole>();
    const actions = new Set<DevChangeAction>();
    const reasonByFile: Record<string, string[]> = {};
    const metadataFiles: string[] = [];

    for (const kind of kindSet) {
      if (kind === "css") {
        roles.add("css");
        actions.add("rebuild-css");
      }
      if (kind === "config") {
        roles.add("config");
        actions.add("restart-dev-host");
      }
    }

    for (const file of fileList) {
      const reasons = new Set<string>();
      const fileRoles = this.#rolesForFile(file, { isGenerated: generatedSet.has(file), reasons });
      if (filterSet.has(file)) {
        fileRoles.add("shared");
        reasons.add("filter-moved");
      }
      for (const role of fileRoles) roles.add(role);
      if (reasons.size > 0) reasonByFile[file] = [...reasons].sort();
      if (filterSet.has(file) || this.#isRuntimeMetadataFile(file)) metadataFiles.push(file);
    }

    if (roles.has("server") || roles.has("shared")) actions.add("restart-backend");
    if (syncFailed) actions.add("report-error");
    if (roles.has("client") || roles.has("shared")) actions.add("rebuild-client");
    if (roles.has("css")) actions.add("rebuild-css");

    return {
      generation,
      files: fileList,
      generatedFiles: uniqueResolved(generatedFiles),
      roles: [...roles].sort(),
      actions: [...actions].sort(),
      reasonByFile,
      metadataFiles,
      restartsBackend: actions.has("restart-backend") && !syncFailed,
    };
  }

  #rolesForFile(
    file: string,
    { isGenerated, reasons }: { isGenerated: boolean; reasons: Set<string> },
  ): Set<DevChangeRole> {
    const roles = new Set<DevChangeRole>();
    const abs = path.resolve(file);
    const base = path.basename(abs);
    const ext = path.extname(abs).toLowerCase();
    const isSource = DevChangePlanner.isSourceFile(abs);
    const isCode = isSource || DevChangePlanner.isDataFile(abs);
    const rel = path.relative(this.#workspaceRoot, abs);
    const parts = rel.split(path.sep).filter(Boolean);

    if (CONFIG_BASENAMES.has(base)) {
      roles.add("config");
      reasons.add("config-file");
    }
    if (ext === ".css") {
      roles.add("css");
      reasons.add("css-file");
    }
    if (isGenerated || (isSource && this.#isBarrelFacetChild(parts))) {
      roles.add("barrel");
      reasons.add(isGenerated ? "generated-index" : "barrel-facet-child");
    }
    if (isCode && this.#isServerBiased(base, parts)) {
      roles.add("server");
      reasons.add("server-path");
    }
    if (isCode && this.#isClientBiased(base, parts)) {
      roles.add("client");
      reasons.add("client-path");
    }
    if (isCode && this.#isSharedBiased(base, parts)) {
      roles.add("shared");
      reasons.add("shared-path");
    }
    if (roles.has("server") && roles.has("client")) {
      roles.delete("server");
      roles.delete("client");
      roles.add("shared");
      reasons.add("server-client-overlap");
    }
    if (roles.size === 0 && isCode && this.#isWorkspaceSource(rel)) {
      roles.add("shared");
      reasons.add("workspace-source-fallback");
    }

    return roles;
  }

  #isServerBiased(base: string, parts: string[]): boolean {
    return (
      parts.includes("srvkit") ||
      SERVER_SUFFIXES.some((suffix) => base.endsWith(suffix)) ||
      base === "main.ts" ||
      base === "server.ts"
    );
  }

  #isClientBiased(base: string, parts: string[]): boolean {
    return (
      parts.includes("ui") ||
      parts.includes("webkit") ||
      parts.includes("page") ||
      CLIENT_SUFFIXES.some((suffix) => base.endsWith(suffix))
    );
  }

  #isSharedBiased(base: string, parts: string[]): boolean {
    return (
      parts.includes("common") ||
      SHARED_SUFFIXES.some((suffix) => base.endsWith(suffix)) ||
      RUNTIME_METADATA_BASENAMES.has(base)
    );
  }

  #isRuntimeMetadataFile(file: string): boolean {
    if (localeOfFile(file)) return true;
    if (!DevChangePlanner.isSourceFile(file)) return false;
    const base = path.basename(file);
    const parts = path.relative(this.#workspaceRoot, file).split(path.sep).filter(Boolean);
    const parent = parts.at(-2);
    if (parent === "lib" && RUNTIME_METADATA_BASENAMES.has(base)) return true;
    const libIndex = parts.lastIndexOf("lib");
    if (libIndex < 0 || parts.length <= libIndex + 1) return false;
    return base.endsWith(".dictionary.ts") || base.endsWith(".signal.ts");
  }

  #isBarrelFacetChild(parts: string[]): boolean {
    if (parts.length < 4) return false;
    const [scope, , facet, child] = parts;
    if (scope !== "apps" && scope !== "libs") return false;
    if (!facet || !BARREL_FACETS.has(facet)) return false;
    if (!child || child.startsWith(".") || child === "index.ts" || child === "index.tsx") return false;
    return true;
  }

  #isWorkspaceSource(rel: string): boolean {
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return false;
    const [scope] = rel.split(path.sep);
    return scope === "apps" || scope === "libs" || scope === "pkgs";
  }
}

const uniqueResolved = (files: string[]) => [...new Set(files.map((file) => path.resolve(file)))].sort();
