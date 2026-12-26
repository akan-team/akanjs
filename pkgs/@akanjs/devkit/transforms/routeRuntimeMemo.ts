import type { RouteRuntimeResult } from "./routeRuntime";
import { type RouteRuntimeBundle, RouteRuntimeGraph } from "./routeRuntimeGraph";
import type { RouteRuntimeWhy } from "./routeRuntimePlan";

/** What each file answers, which no plan changes: the same bundle is planned again for every build a route is tried in. */
export class RouteRuntimeMemo {
  readonly storeNeeds = new Map<string, string[] | null>();
  readonly ownNeeds = new Map<string, string[] | null>();
  readonly sideNeeds = new Map<string, string[] | null>();
  readonly routes = new Map<string, { source: string; result: RouteRuntimeResult | null }>();
  readonly wholeReaders = new Map<string, RouteRuntimeWhy | null>();
  readonly why = {
    whole: new Map<string, RouteRuntimeWhy>(),
    needs: new Map<string, RouteRuntimeWhy>(),
    side: new Map<string, RouteRuntimeWhy>(),
    store: new Map<string, RouteRuntimeWhy>(),
  };
  /** The same bundle read without assuming anything, which answers for every file whose names it could tell. */
  readonly #told: RouteRuntimeMemo | null;

  constructor(told: RouteRuntimeMemo | null = null) {
    this.#told = told;
  }

  toldRoute(absPath: string, source: string) {
    const known = this.#told?.routes.get(absPath);
    return known?.source === source && known.result?.perModule !== false ? known : undefined;
  }

  toldNeeds(absPath: string) {
    return this.#told?.ownNeeds.get(absPath);
  }
}

export interface PlannedBundle {
  graph: RouteRuntimeGraph;
  //? Every file a store file imports, itself included: it loads no store piece, which would import that store back.
  storeSide: ReadonlySet<string>;
  memo: RouteRuntimeMemo;
}

/** What the runtimes of one build share: the files stay as they are while it runs, so each is read once. */
export class RouteRuntimeShared {
  readonly #read: (absPath: string) => string | null;
  readonly #texts: Map<string, string | null> | null;
  readonly #graphs = new Map<RouteRuntimeBundle["importsByModule"], Pick<PlannedBundle, "graph" | "storeSide">>();
  readonly #memos = new Map<
    RouteRuntimeBundle["importsByModule"],
    { told?: RouteRuntimeMemo; written?: RouteRuntimeMemo }
  >();

  constructor(read: (absPath: string) => string | null, { isStill = false }: { isStill?: boolean } = {}) {
    this.#read = read;
    this.#texts = isStill ? new Map() : null;
  }

  read(absPath: string): string | null {
    return this.#texts ? this.#texts.getOrInsertComputed(absPath, () => this.#read(absPath)) : this.#read(absPath);
  }

  planned(
    importsByModule: RouteRuntimeBundle["importsByModule"],
    written: boolean,
    { isRuntimeFile, isStore }: { isRuntimeFile: (absPath: string) => boolean; isStore: (absPath: string) => boolean },
  ): PlannedBundle {
    const read = () => {
      const graph = new RouteRuntimeGraph(importsByModule, isRuntimeFile);
      return { graph, storeSide: graph.closureOf(graph.modules.filter(isStore)) };
    };
    if (!this.#texts) return { ...read(), memo: new RouteRuntimeMemo() };
    const memos = this.#memos.getOrInsertComputed(importsByModule, () => ({}));
    memos.told ??= new RouteRuntimeMemo();
    if (written) memos.written ??= new RouteRuntimeMemo(memos.told);
    return {
      ...this.#graphs.getOrInsertComputed(importsByModule, read),
      memo: memos.written && written ? memos.written : memos.told,
    };
  }
}
