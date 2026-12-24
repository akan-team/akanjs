import path from "node:path";
import type { AskedExports } from "./clientBuildTypes";

/** The export names one build entry holds of the source entry it wraps. */
export interface ClientEntryPart {
  entry: string;
  file: string;
  names: readonly string[];
}

export interface ClientReferenceName {
  file: string;
  name: string;
}

/** What one browser entry is made of: every part a route loads first, or parts no route does. */
export interface ClientBundleRoot {
  key: string;
  parts: readonly Pick<ClientEntryPart, "file" | "names">[];
  /** Holds what no route loads first: a page fetches it only once it renders one of these. */
  isLate: boolean;
  /** The routes loading it first or, of a late one, those that may render it. */
  routes: readonly string[];
}

export interface ClientRouteEntries {
  /** The entries each route loads first. */
  first: ReadonlyMap<string, readonly string[]>;
  /** Every entry a route may load, the ones it renders later included. */
  all?: ReadonlyMap<string, readonly string[]>;
  asked?: ReadonlyMap<string, AskedExports>;
}

//? Bun gives a module a chunk per set of entries reaching it. With a route as the entry that set is the routes loading
//? the module, so a page's files are as few as they get while none holds code the page does not load.
export class ClientRouteRoots {
  static plan(parts: readonly ClientEntryPart[], routes: ClientRouteEntries): ClientBundleRoot[] {
    const named = parts.filter(({ names }) => names.length > 0);
    const firstRoutes = ClientRouteRoots.#routesByPart(named, routes.first, routes.asked);
    const partsByRoute = new Map<string, ClientEntryPart[]>();
    for (const [part, held] of firstRoutes) for (const route of held) partsByRoute.getOrInsert(route, []).push(part);
    const late = named.filter((part) => firstRoutes.get(part)?.length === 0);
    const lateRoutes = ClientRouteRoots.#routesByPart(late, routes.all ?? new Map());
    const partsByLateRoutes = Map.groupBy(late, (part) => (lateRoutes.get(part) ?? []).toSorted().join("\n"));
    const roots = new Map<string, ClientBundleRoot>();
    for (const [isLate, groups] of [
      [false, partsByRoute],
      [true, partsByLateRoutes],
    ] as const)
      for (const [route, held] of groups) {
        const key = held
          .map(({ file, names }) => `${file}#${names.join(",")}`)
          .toSorted()
          .join("\n");
        const own = isLate ? (lateRoutes.get(held[0] as ClientEntryPart) ?? []) : [route];
        roots.set(key, { key, parts: held, isLate, routes: [...(roots.get(key)?.routes ?? []), ...own] });
      }
    return [...roots.values()];
  }

  static exportsOf({ parts }: ClientBundleRoot): Map<string, ClientReferenceName> {
    const held = parts.flatMap(({ file, names }) => names.map((name) => ({ file: path.resolve(file), name })));
    return new Map(held.map((reference, index) => [`r${index}`, reference]));
  }

  static source(root: ClientBundleRoot): string {
    return [...ClientRouteRoots.exportsOf(root)]
      .map(([alias, { file, name }]) => `export { ${name} as ${alias} } from ${JSON.stringify(file)};\n`)
      .join("");
  }

  static #routesByPart(
    parts: readonly ClientEntryPart[],
    entriesByRoute: ReadonlyMap<string, readonly string[]>,
    askedByRoute?: ReadonlyMap<string, AskedExports>,
  ): Map<ClientEntryPart, string[]> {
    const partsByEntry = Map.groupBy(parts, ({ entry }) => path.resolve(entry));
    const routesByPart = new Map(parts.map((part): [ClientEntryPart, string[]] => [part, []]));
    for (const [route, entries] of entriesByRoute)
      for (const entry of new Set(entries.map((held) => path.resolve(held)))) {
        const asked = askedByRoute?.get(route)?.get(entry);
        for (const part of partsByEntry.get(entry) ?? [])
          if (!asked || part.names.some((name) => asked.includes(name))) routesByPart.get(part)?.push(route);
      }
    return routesByPart;
  }
}
