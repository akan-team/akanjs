import { csrLocation } from "../client/csrLocation";
import { claimChunkReload, goneChunkKeyOf, mayBeGoneChunk } from "../client/goneChunk";
import { isNativeShell } from "../client/nativeShell";

/** A script a deploy took away from a tab that was open over it: only a new document names the one that took its place. */
export class CsrGoneScript {
  //? A shell's scripts lie beside its page, so none it cannot load comes back with a reload (`AppRestart`).
  static mayBe(error: unknown): boolean {
    return !isNativeShell() && mayBeGoneChunk(error);
  }

  /**
   * Loads the address on screen as a document, once per script and tab. `false` for any other failure: a line that is
   * down, a script the server has, one a load did not bring back, or a page the visitor left while the server was asked.
   */
  static async reload(error: unknown, isWanted: () => boolean): Promise<boolean> {
    const key = CsrGoneScript.mayBe(error) ? await goneChunkKeyOf(error) : null;
    if (!key || !isWanted() || !claimChunkReload(key)) return false;
    csrLocation.reload();
    return true;
  }
}
