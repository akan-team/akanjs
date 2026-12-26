import { goneChunkKeyOf } from "../../client/goneChunk";
import {
  type ChunkNavigation,
  isBuildBundle,
  isLinkFailure,
  navigationOfChunk,
  noteChunkLoadFailure,
  onChunkNamed,
} from "./rscClientChunks";
import { RscDocumentLoad } from "./rscDocumentLoad";
import { RscMoveLine } from "./rscMoveLine";

declare global {
  var __webpack_chunk_load__: ((chunkId: string) => Promise<unknown>) | undefined;
}

interface MoveChunkOptions {
  isCurrent: (navId: number) => boolean;
  /** Whether the page of a move is still asked for, and has written no entry yet. */
  isAwaited: (navigation: ChunkNavigation) => boolean;
  /** Whether the address on screen is that page's, drawn or not. */
  isShown: (navigation: ChunkNavigation) => boolean;
  isLatest: (navId: number) => boolean;
  /** Whether the move in flight leads to that page, by this request for it or another. */
  isWaitedFor: (navigation: ChunkNavigation) => boolean;
  /** A page that is never drawn: its kept copy, which names its chunk to nobody, goes, and so does its address. */
  lose: (href: string) => void;
  /** Ends a move whose reader is asked first, and which has written no entry. */
  keepPage: () => void;
  /** Ends one that has: its kept page, which names the chunk again, goes, and the address goes back. */
  giveUp: (href: string) => void;
}

/**
 * Watches the chunks that the pages of moves name, which the Flight client asks the global loader for. A replica a rolling
 * deploy has not reached can send a page whose chunks import a name this document's narrowed vendors lack, and the
 * client keeps a failed load; one reload per chunk keeps a chunk that always fails from looping.
 */
export const watchMoveChunks = (options: MoveChunkOptions): void => {
  const { isCurrent, isAwaited, isShown, isLatest, isWaitedFor, lose, keepPage, giveUp } = options;
  const load = globalThis.__webpack_chunk_load__;
  if (!load) return;

  const asksFor = ({ href, replace }: ChunkNavigation, isLaid: boolean, error: unknown, key?: string): boolean => {
    const isAsked = RscDocumentLoad.start(href, !isLaid && replace(), error, key);
    if (isAsked && isLaid) giveUp(href);
    else if (isAsked) keepPage();
    return isAsked || RscDocumentLoad.isUnderWay;
  };
  /**
   * Whether the pages that name a failed chunk are given up: a document is loading, the reader is asked, or nobody waits
   * for them. React may hold a page that is over all the same, and one more failure would empty the document.
   */
  const isGivenUp = (chunkId: string, pages: ChunkNavigation[], error: unknown, isGone: boolean): boolean => {
    if (!isBuildBundle()) return false;
    if (RscDocumentLoad.isUnderWay) return true;
    //? A page pressed again is replayed and names no chunk, so what is waited for may be any of them, and not the last.
    const page = pages.findLast(isWaitedFor) ?? pages[0];
    if (isAwaited(page)) return asksFor(page, false, error, chunkId);
    if (!isCurrent(page.navId) && !(RscMoveLine.isUndrawn() ? isWaitedFor(page) : isShown(page))) return true;
    if (RscMoveLine.isUndrawn()) return isGone && asksFor(page, true, error, chunkId);
    if (isLatest(page.navId) && isShown(page) && navigator.onLine && isLinkFailure(error))
      RscDocumentLoad.start(null, true, error, chunkId);
    return false;
  };
  //? Its one reload may be spent, and this is no loop: only a document that outlived the load it fell back to, or whose
  //? reader put it off, still holds the chunk.
  const onNamedAgain = (navigation: ChunkNavigation, error: unknown): void => {
    if (RscDocumentLoad.isUnderWay || !isCurrent(navigation.navId)) return;
    if (isAwaited(navigation) || RscMoveLine.isUndrawn()) asksFor(navigation, !isAwaited(navigation), error);
    else RscDocumentLoad.start(null, true, error);
  };

  globalThis.__webpack_chunk_load__ = (chunkId) => {
    const loading = load(chunkId);
    const navigation = navigationOfChunk(chunkId);
    loading.catch(noteChunkLoadFailure);
    if (!navigation) return loading;
    const pages = [navigation];
    onChunkNamed(chunkId, (page) => void pages.push(page));
    void loading.then(
      () => onChunkNamed(chunkId, null),
      () => undefined,
    );
    return loading.catch(async (error: unknown) => {
      const needsAnswer = isBuildBundle() && RscMoveLine.isUndrawn();
      const isGone = needsAnswer && (isLinkFailure(error) || !!(await goneChunkKeyOf(error)));
      const isHeld = isGivenUp(chunkId, pages, error, isGone);
      onChunkNamed(chunkId, isHeld ? (page) => onNamedAgain(page, error) : null);
      if (!isHeld) throw error;
      for (const { href } of pages) lose(href);
      //? A load that never ends, where a failed one would empty the document.
      return new Promise(() => {});
    });
  };
};
