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

/** What the page on screen was drawn from, which decides what the next request asks for and what may be laid on it. */
export class RscScreen {
  /** What the next request names as the layouts on screen: `null` asks for the next page whole. */
  routerState: AkanRouterStateV1 | null;
  tree: RscSegmentNode | null;
  /** The page rendered whole last, which stays under a patch. */
  base: RscPageNode | null;
  isFromCache = false;
  isNotFound: boolean;
  isPatched = false;
  #routeId: string | null;
  #node: RscPageNode | null;

  constructor(node: RscPageNode, isNotFound: boolean) {
    this.routerState = node.routerState;
    this.#routeId = node.routerState?.routeId ?? null;
    this.tree = createAkanSegmentCacheTree(node);
    this.base = node;
    this.#node = node;
    this.isNotFound = isNotFound;
  }

  get routeId() {
    return this.#routeId;
  }

  isOf(node: RscPageNode | undefined) {
    return node === this.#node;
  }

  //? Back or Forward moves the URL before its page loads, and a redirect then would replace the entry it moved to; a
  //? shallow entry, its query or fragment changed in place, still shows the page it was written over.
  isStillOnEntryOf(node: RscPageNode) {
    return this.isOf(node) && pageKeyOf(node.href) === withoutHash(RscHistory.renderedOf(window.history.state));
  }

  showPage(node: RscPageNode): void {
    this.base = node;
    this.#node = node;
    this.routerState = node.routerState;
    this.#routeId = node.routerState?.routeId ?? null;
    this.tree = createAkanSegmentCacheTree(node);
    this.isPatched = false;
    this.isNotFound = false;
  }

  //? A not-found view is never replayed or patched onto, so the page after it is rendered whole.
  showNotFound(): void {
    this.forgetLayouts();
    this.base = null;
    this.#node = null;
    this.#routeId = null;
    this.isPatched = false;
    this.isNotFound = true;
  }

  /** The address is the patch's from now on, and a redirect the page under it raises late moves nothing. */
  leaveNode(): void {
    this.#node = null;
  }

  showPatch({ tree, patchedNode }: RscPatched): void {
    this.routerState = patchedNode.routerState;
    this.#routeId = patchedNode.routerState.routeId;
    this.tree = tree;
    this.isPatched = true;
    this.isNotFound = false;
  }

  forgetLayouts(): void {
    this.routerState = null;
    this.tree = null;
  }
}
