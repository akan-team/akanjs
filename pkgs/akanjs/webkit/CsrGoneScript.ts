import { csrLocation } from "../client/csrLocation";
import { claimChunkReload, goneChunkKeyOf, mayBeGoneChunk, onReloadedPath } from "../client/goneChunk";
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
   * down, a script the server has, one a load did not bring back, a page the visitor left while the server was asked, or
   * one with something typed on it, whose visitor is asked first.
   */
  static async reload(error: unknown, isWanted: () => boolean): Promise<boolean> {
    const key = isNativeShell() ? null : await goneChunkKeyOf(error);
    if (!key || !isWanted()) return false;
    const isUnsure = onReloadedPath();
    const reload = () => {
      claimChunkReload(key);
      csrLocation.reload();
    };
    if (asksReload(reload, isUnsure) || isUnsure || !claimChunkReload(key)) return false;
    csrLocation.reload();
    return true;
  }
}
