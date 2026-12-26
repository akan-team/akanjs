import { type CsrPageType, type CsrStackEntry, RouteDefinition, type RouteRender } from "akanjs/client";
import { CsrSlide } from "./csrSlide";

/** One page of the stack, drawn from the layer `from` of its chain down to its page. */
export interface KeptPageNode {
  kind: "page";
  key: string;
  from: number;
  lead: CsrStackEntry;
}
/** The layers `from` up to `until` of a chain, drawn once for every entry that shares them. */
export interface KeptLayoutNode {
  kind: "kept";
  key: string;
  from: number;
  until: number;
  lead: CsrStackEntry;
  entries: CsrStackEntry[];
}
export type KeptNode = KeptPageNode | KeptLayoutNode;

/**
 * Which stack entries share a layout that keeps (`pageConfig.keep`). The frame draws one container for each node of
 * depth 0, and a kept node's outlet draws the nodes under it, so a layout that keeps another has one instance per
 * instance of the one above.
 */
export class CsrKeptLayout {
  static readonly #rank: { [type in CsrPageType]: number } = { current: 0, prev: 1, pending: 2, cached: 3 };
  static readonly #renderIds = new WeakMap<object, number>();
  static #renderSeq = 0;

  /** The layer indexes a kept layout ends at, each a cut between what is shared and what a page draws alone. */
  //? The frame's springs and the stack's slide move one container, so only a page that changes in place can sit beside
  //? another under one: a page that slides in, or a tab that took a pushed page's motion over, keeps its own chain.
  static cutsOf(entry: CsrStackEntry): number[] {
    const cuts = entry.location.pathRoute.renderLayouts.flatMap((layout, index) => (layout.keep ? [index + 1] : []));
    return cuts.length && CsrSlide.sharesLayout(entry) ? cuts : [];
  }

  static nodesOf(entries: CsrStackEntry[], from = 0): KeptNode[] {
    const nodes: KeptNode[] = [];
    const kept = new Map<string, KeptLayoutNode>();
    if (from === 0) CsrSlide.seatOnly(entries);
    for (const entry of entries) {
      const until = CsrKeptLayout.cutsOf(entry).find((cut) => cut > from);
      if (until === undefined) {
        nodes.push({ kind: "page", key: entry.key, from, lead: entry });
        continue;
      }
      const key = CsrKeptLayout.#keyOf(entry, from, until);
      const node = kept.get(key);
      if (node) {
        node.entries.push(entry);
        if (CsrKeptLayout.#rank[entry.pageType] < CsrKeptLayout.#rank[node.lead.pageType]) node.lead = entry;
        continue;
      }
      const made: KeptLayoutNode = { kind: "kept", key, from, until, lead: entry, entries: [entry] };
      kept.set(key, made);
      nodes.push(made);
    }
    return nodes;
  }

  /** Every kept node of the stack, the ones under another included. */
  static keptOf(entries: CsrStackEntry[], from = 0): KeptLayoutNode[] {
    return CsrKeptLayout.nodesOf(entries, from).flatMap((node) =>
      node.kind === "kept" ? [node, ...CsrKeptLayout.keptOf(node.entries, node.until)] : [],
    );
  }

  //? By the account's generation an entry's key starts with, so a page drawn for the account that left stays under the
  //? layout drawn for it; then by the renders themselves and the args each reads, as a layer's own run is.
  static #keyOf({ key, location }: CsrStackEntry, from: number, until: number): string {
    const generation = /^(\d+):/.exec(key)?.[1] ?? "0";
    const { params, pathRoute } = location;
    const layers = pathRoute.renderLayouts.slice(from, until).map((layout) => {
      //? A query the layout declares moves its render, not its instance: kept, it draws the query of the page in front
      //? in place and keeps what it drew until then, as a web page's layout does. Keyed by it, opening a window by its
      //? query drew the layout and every page under it afresh.
      const args = RouteDefinition.renderArgsKey(
        layout.render,
        { params },
        { isPage: false, paramNames: layout.paramNames },
      );
      return `${CsrKeptLayout.#idOf(layout)}${args}`;
    });
    return `${generation}:kept:${from}:${layers.join("|")}`;
  }

  static #idOf(layout: RouteRender): number {
    const id = CsrKeptLayout.#renderIds.get(layout.render) ?? ++CsrKeptLayout.#renderSeq;
    CsrKeptLayout.#renderIds.set(layout.render, id);
    return id;
  }
}
