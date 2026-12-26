import type { AkanRouterStateV1 } from "../shared/routeState";
import { pageKeyOf, withoutHash } from "./rscClientCache";
import type { RscPatchedResult } from "./rscClientPatch";
import { RscHistory } from "./rscHistory";
import {
  type AkanSegmentCacheNode,
  createAkanSegmentCacheTree,
  type RscNavigationCacheNode,
} from "./rscNavigationState";
import type { RscThenable } from "./rscThenable";

export type RscPageNode = RscNavigationCacheNode<RscThenable>;
type RscSegmentNode = AkanSegmentCacheNode<RscThenable>;
export type RscPatched = RscPatchedResult<RscThenable>;

/** The layouts a page may be laid under without them, as the server is told of them and as they were drawn. */
export interface RscFrame {
  routerState: AkanRouterStateV1;
  tree: RscSegmentNode;
  /** The whole answer they came with. */
  base: RscPageNode;
}

/** What the page on screen was drawn from, which decides what the next request asks for and what may be laid on it. */
export class RscScreen {
  /** What the next request names as the layouts on screen: `null` asks for the next page whole. */
  frame: RscFrame | null = null;
  /** While a page from memory is on screen: the layouts drawn last before it, which reading it again is asked for. */
  left: RscFrame | null = null;
  /** The whole answer the layouts on screen came with, also once they are named no more; a not-found view has none. */
  base: RscPageNode | null = null;
  isFromCache = false;
  isNotFound = false;
  #routeId: string | null = null;
  /** That answer while its own page is on screen; a patch leaves none. */
  #node: RscPageNode | null = null;

  constructor(node: RscPageNode, isNotFound: boolean) {
    this.showPage(node, { fromMemory: false });
    this.isNotFound = isNotFound;
  }

  get routeId() {
    return this.#routeId;
  }

  get isPatched() {
    return !!this.base && !this.#node;
  }

  isOf(node: RscPageNode | undefined) {
    return node === this.#node;
  }

  //? Back or Forward moves the URL before its page loads, and a redirect then would replace the entry it moved to; a
  //? shallow entry, its query or fragment changed in place, still shows the page it was written over.
  isStillOnEntryOf(node: RscPageNode) {
    return this.isOf(node) && pageKeyOf(node.href) === withoutHash(RscHistory.renderedOf(window.history.state));
  }

  showPage(node: RscPageNode, { fromMemory }: { fromMemory: boolean }): void {
    this.left = fromMemory ? (this.left ?? this.frame) : null;
    this.base = node;
    this.#node = node;
    this.#routeId = node.routerState?.routeId ?? null;
    const tree = createAkanSegmentCacheTree(node);
    this.frame = node.routerState && tree && { routerState: node.routerState, tree, base: node };
    this.isNotFound = false;
  }

  //? A not-found view is never replayed or patched onto, so the page after it is rendered whole.
  showNotFound(): void {
    this.forgetLayouts();
    this.base = null;
    this.#node = null;
    this.#routeId = null;
    this.isNotFound = true;
  }

  /** The address is the patch's from now on, and a redirect the page under it raises late moves nothing. */
  showPatch(
    { tree, patchedNode }: Pick<RscPatched, "tree" | "patchedNode">,
    { fromMemory }: { fromMemory: boolean },
  ): void {
    const { routerState } = patchedNode;
    this.left = fromMemory ? (this.left ?? this.frame) : null;
    this.#node = null;
    this.#routeId = routerState.routeId;
    this.frame = this.base && { routerState, tree, base: this.base };
    this.isNotFound = false;
  }

  forgetLayouts(): void {
    this.frame = null;
    this.left = null;
  }
}
