import { goneChunkKeyOf } from "../../client/goneChunk";
import {
  type ChunkNavigation,
  heldChunk,
  isBuildBundle,
  isLinkFailure,
  navigationOfChunk,
  noteChunkLoadFailure,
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
  /** Drops the kept page: replayed, it names its held chunk to nobody. */
  forget: (href: string) => void;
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
  const { isCurrent, isAwaited, isShown, isLatest, forget, keepPage, giveUp } = options;
  const load = globalThis.__webpack_chunk_load__;
  if (!load) return;

  const asksFor = ({ href, replace }: ChunkNavigation, isLaid: boolean, error: unknown, key?: string): boolean => {
    const isAsked = RscDocumentLoad.start(href, !isLaid && replace(), error, key);
    if (isAsked && isLaid) giveUp(href);
    else if (isAsked) keepPage();
    return isAsked || RscDocumentLoad.isUnderWay;
  };
  /** Whether the page of a move is given up for its failed chunk: its document is loading, or its reader is asked. */
  const isGivenUp = async (chunkId: string, navigation: ChunkNavigation, error: unknown): Promise<boolean> => {
    if (!isBuildBundle()) return false;
    if (RscDocumentLoad.isUnderWay) return true;
    if (isAwaited(navigation)) return asksFor(navigation, false, error, chunkId);
    //? A page names several files, and the first one that is gone gives it up; a later move replaces one that is still
    //? undrawn. React may hold that page all the same, and the failure of its next file would empty the document.
    const isOver = () => !isCurrent(navigation.navId) && (RscMoveLine.isUndrawn() || !isShown(navigation));
    if (isOver() || RscMoveLine.isUndrawn()) {
      const isGone = isLinkFailure(error) || !!(await goneChunkKeyOf(error));
      if (!isGone || isOver()) return isGone;
      if (RscMoveLine.isUndrawn()) return asksFor(navigation, true, error, chunkId);
    }
    if (isLatest(navigation.navId) && isShown(navigation) && navigator.onLine && isLinkFailure(error))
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
    return loading.catch(async (error: unknown) => {
      if (!(await isGivenUp(chunkId, navigation, error))) throw error;
      forget(navigation.href);
      return heldChunk(chunkId, (again) => onNamedAgain(again, error));
    });
  };
};
