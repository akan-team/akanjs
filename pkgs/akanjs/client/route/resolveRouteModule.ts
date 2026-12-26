import { ClientRouteError } from "../clientRouteError";
import type { RouteModule } from "../csrTypes";
import { type RouteDefinition, routeDefinitionMarker } from "./RouteDefinition";

export interface ResolveRouteModuleOption {
  /** The file kind the route convention derived from the path, so `page()` in a `_layout.tsx` is caught here. */
  kind?: "page" | "layout" | "overrides";
  /** The matched route pattern (`/:lang/project/:projectId`), checked against the chain's `.param()` stages. */
  pattern?: string;
}

/** A route file's one default export holding a chain, or the named-export module Akan.js generates beside them. */
export type RouteModuleSource = RouteModule | { default: RouteDefinition };

export interface ResolvedRouteModule {
  module: RouteModule;
  /** Absent only for the generated root layout and an overrides wrapper, which load as they are. */
  definition?: RouteDefinition;
}

export const isRouteDefinition = (value: unknown): value is RouteDefinition =>
  typeof value === "object" && value !== null && (value as Record<symbol, unknown>)[routeDefinitionMarker] === true;

/** Unfolds a chain module into the named-export shape every loader reads. */
export const resolveRouteModule = (
  mod: RouteModuleSource,
  key: string,
  { kind, pattern }: ResolveRouteModuleOption = {},
): ResolvedRouteModule & { definition: RouteDefinition } => {
  const definition: unknown = mod.default;
  if (!isRouteDefinition(definition))
    throw new ClientRouteError(
      "invalidRouteModule",
      `[route-convention] ${key} has no route chain as its default export; write \`export default ${kind === "layout" ? "layout()" : "page()"}…\` — see "Migrating page/" in \`akan guideline show workspaceRecipes\``,
    );
  const named = Object.keys(mod).filter((name) => name !== "default");
  if (named.length)
    throw new ClientRouteError(
      "invalidRouteModule",
      `[route-convention] ${key} exports ${named.join(", ")} beside its ${definition.kind}() chain — every route setting is a stage of the chain`,
    );
  if (kind === "page" && definition.kind !== "page")
    throw new ClientRouteError(
      "invalidRouteModule",
      `[route-convention] ${key} is a page file but exports ${definition.kind}()`,
    );
  if (kind === "layout" && definition.kind === "page")
    throw new ClientRouteError("invalidRouteModule", `[route-convention] ${key} is a layout file but exports page()`);
  if (pattern) definition.assertPattern(pattern, key);
  return { module: definition.toRouteModule(), definition };
};
