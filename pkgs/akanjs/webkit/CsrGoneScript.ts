import { csrLocation } from "../client/csrLocation";
import { claimChunkReload, goneChunkKeyOf, isUnsureReload, mayBeGoneChunk } from "../client/goneChunk";
import { isNativeShell } from "../client/nativeShell";
import { asksReload } from "../client/pageNotices";

/** A script a deploy took away from a tab that was open over it: only a new document names the one that took its place. */
export class CsrGoneScript {
  //? A shell's scripts lie beside its page, so none it cannot load comes back with a reload (`AppRestart`).
  static mayBe(error: unknown): boolean {
    return !isNativeShell() && mayBeGoneChunk(error);
  }

  /**
   * Loads the address on screen as a document, once per script and tab. `false` for any other failure: a line that is
   * down, a script the server has, a page the visitor left while the server was asked; and where the visitor is asked
   * first, on a page with something typed on it or for a script a load did not bring back.
   */
  static async reload(error: unknown, isWanted: () => boolean): Promise<boolean> {
    const key = isNativeShell() ? null : await goneChunkKeyOf(error);
    if (!key || !isWanted()) return false;
    const isUnsure = isUnsureReload(key);
    const reload = () => {
      claimChunkReload(key);
      csrLocation.reload();
    };
    if (asksReload(reload, isUnsure) || isUnsure || !claimChunkReload(key)) return false;
    csrLocation.reload();
    return true;
  }
}
