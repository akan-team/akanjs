import { ServerOrigin } from "../base/serverOrigin";
import { CsrPendingNavigation } from "./csrPendingNavigation";

/**
 * Which server each stack entry was drawn for. A page of the server the app has left asks nothing of the next one: its
 * guards may lead the app back, and its data is not there. It is asked again once the visitor is on it.
 */
export class CsrServer {
  static readonly #keptEntries = 200;
  static readonly #drawnFor = new Map<string, string | null>();

  static get active(): string | null {
    return ServerOrigin.active ?? null;
  }

  /** The entry's page asks the server the app calls now. */
  static note(entryId: string | undefined) {
    CsrServer.noteAs(entryId, CsrServer.active);
  }

  /** The entry's page shows what `server` answered, as `of` told it of the page. */
  static noteAs(entryId: string | undefined, server: string | null | undefined) {
    if (!entryId || server === undefined) return;
    CsrServer.#drawnFor.delete(entryId);
    CsrServer.#drawnFor.set(entryId, server);
    for (const oldest of CsrServer.#drawnFor.keys()) {
      if (CsrServer.#drawnFor.size <= CsrServer.#keptEntries) break;
      CsrServer.#drawnFor.delete(oldest);
    }
  }

  /**
   * The entry's page was on screen as the server changed. It may show an older server than the last one, whose answer
   * the change cut off, so it counts as no server's until it is asked again.
   */
  static leave(entryId: string | undefined) {
    CsrServer.noteAs(entryId, "left");
  }

  static of(entryId: string | undefined): string | null | undefined {
    return entryId ? CsrServer.#drawnFor.get(entryId) : undefined;
  }

  /** Whether the entry's page was drawn for another server than the one the app calls now. */
  static isElsewhere(entryId: string | undefined): boolean {
    const server = CsrServer.of(entryId);
    return server !== undefined && server !== CsrServer.active;
  }

  /**
   * Whether a page is to stay as it is: of another server, and neither in front nor the one the visitor is going to. The
   * router knows of a move before React does, which still draws the page it passed over.
   */
  static isHeld(entryId: string | undefined, isInFront: boolean): boolean {
    if (!CsrServer.isElsewhere(entryId)) return false;
    const target = CsrPendingNavigation.targetId();
    return target === undefined ? !isInFront : target !== entryId;
  }
}
