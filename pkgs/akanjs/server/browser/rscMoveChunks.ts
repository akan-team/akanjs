import { goneChunkKeyOf } from "../../client/goneChunk";
import { PendingNavigation } from "../../client/pendingNavigation";
import { type ChunkNavigation, isBuildBundle, navigationOfChunk, noteChunkLoadFailure } from "./rscClientChunks";
import { RscDocumentLoad } from "./rscDocumentLoad";
import { RscMoveLine } from "./rscMoveLine";

declare global {
  var __webpack_chunk_load__: ((chunkId: string) => Promise<unknown>) | undefined;
}

interface MoveChunkOptions {
  isCurrent: (navId: number) => boolean;
  onFailure: (chunkId: string, navigation: ChunkNavigation, error: unknown) => void;
  /** Drops the kept page of a move that is given up, which names the chunk again. */
  forget: (href: string) => void;
}

/** Watches the chunks that the pages of moves name, which the Flight client asks the global loader for. */
export const watchMoveChunks = ({ isCurrent, onFailure, forget }: MoveChunkOptions): void => {
  const load = globalThis.__webpack_chunk_load__;
  if (!load) return;
  globalThis.__webpack_chunk_load__ = (chunkId) => {
    const loading = load(chunkId);
    const navigation = navigationOfChunk(chunkId);
    loading.catch(noteChunkLoadFailure);
    if (!navigation) return loading;
    const { navId, href } = navigation;
    return loading.catch(async (error: unknown) => {
      onFailure(chunkId, navigation, error);
      const isUndrawn = isCurrent(navId) && RscMoveLine.isUndrawn() && isBuildBundle();
      if (isUndrawn && (await goneChunkKeyOf(error)) && isCurrent(navId)) {
        if (RscDocumentLoad.start(href, true, error, chunkId)) {
          PendingNavigation.clear();
          forget(href);
        } else if (!RscDocumentLoad.isUnderWay) throw error;
        //? A failed chunk of a page React has not drawn empties the whole document; one that never ends keeps the page
        //? before it on screen.
        return new Promise(() => {});
      }
      throw error;
    });
  };
};
