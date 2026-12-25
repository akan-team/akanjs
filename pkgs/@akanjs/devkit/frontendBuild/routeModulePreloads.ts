import { ModulePreloadPlan, type ModulePreloadTable } from "akanjs/server/artifact/modulePreloadPlan";
import type { ClientManifest } from "akanjs/server/buildContract";
import { toClientReferencePath } from "../transforms/rscUseClientTransform";
import type { AskedExports } from "./clientBuildTypes";

export type RuntimeChunks = Pick<ModulePreloadTable, "runtime" | "vendors">;

export interface RouteModulePreloadsInput {
  runtimeChunks: RuntimeChunks;
  entriesByRoute: Map<string, string[]>;
  /** The exports each route asks of its entries; an entry left out, or null, is preloaded with all of them. */
  askedByRoute?: ReadonlyMap<string, AskedExports>;
  clientManifest: ClientManifest;
  externalsByChunkUrl: Record<string, string[]>;
  workspaceRoot: string;
}

export class RouteModulePreloads {
  readonly table: ModulePreloadTable;
  #input: RouteModulePreloadsInput;
  #chunksByReferenceId = new Map<string, Map<string, string[]>>();

  constructor(input: RouteModulePreloadsInput) {
    this.#input = input;
    for (const [key, row] of Object.entries(input.clientManifest)) {
      const hash = key.lastIndexOf("#");
      this.#chunksByReferenceId.getOrInsert(key.slice(0, hash), new Map()).set(key.slice(hash + 1), row.chunks);
    }
    this.table = {
      ...input.runtimeChunks,
      chunkVendors: Object.fromEntries(
        Object.entries(input.externalsByChunkUrl)
          .map(([url, specifiers]): [string, string[]] => [
            url,
            specifiers.filter((specifier) => specifier in input.runtimeChunks.vendors),
          ])
          .filter(([, specifiers]) => specifiers.length > 0),
      ),
    };
  }

  modulesByRoute(): Record<string, string[]> {
    const plan = new ModulePreloadPlan(this.table);
    return Object.fromEntries(
      [...this.#input.entriesByRoute].map(([routeId, entries]) => {
        const asked = this.#input.askedByRoute?.get(routeId);
        return [
          routeId,
          plan.urlsOf([...new Set(entries.flatMap((entry) => this.#chunksOf(entry, asked?.get(entry))))]),
        ];
      }),
    );
  }

  /**
   * What each route opens by itself as it starts and has not loaded before: the files of the late modules it opens, with
   * the ones those import, in the bundle that holds them.
   */
  openedByRoute(
    modulesByRoute: ReadonlyMap<string, ReadonlySet<string>>,
    lateChunkUrlsOf: (module: string) => readonly string[],
  ): Record<string, string[]> {
    const plan = new ModulePreloadPlan({ ...this.table, runtime: [] });
    return Object.fromEntries(
      Object.entries(this.modulesByRoute()).map(([routeId, urls]) => {
        const first = new Set(urls);
        const opened = plan.urlsOf([...(modulesByRoute.get(routeId) ?? [])].flatMap(lateChunkUrlsOf));
        return [routeId, opened.filter((url) => !first.has(url))];
      }),
    );
  }

  /** The importmap specifiers the chunks of each route import, whatever the runtime itself loads. */
  static vendorsByRoute(input: Omit<RouteModulePreloadsInput, "runtimeChunks">): Map<string, string[]> {
    const specifiers = [...new Set(Object.values(input.externalsByChunkUrl).flat())];
    const vendors = Object.fromEntries(specifiers.map((specifier) => [specifier, [specifier]]));
    const plan = new RouteModulePreloads({ ...input, runtimeChunks: { runtime: [], vendors } });
    return new Map(
      Object.entries(plan.modulesByRoute()).map(([route, urls]) => [route, urls.filter((url) => url in vendors)]),
    );
  }

  #chunksOf(entry: string, names?: readonly string[] | null): string[] {
    const chunksByName = this.#chunksByReferenceId.get(toClientReferencePath(entry, this.#input.workspaceRoot));
    if (!chunksByName) return [];
    const rows = names ? names.map((name) => chunksByName.get(name) ?? []) : [...chunksByName.values()];
    return rows.flat();
  }
}
