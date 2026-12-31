/** The entries whose page, mounted once for all its addresses (`remount: false`), still draws another of them. */
export class CsrStandIn {
  static readonly #waiting = new Map<string, Set<() => void>>();

  /** Told as `entryId` draws nothing of its own yet; the call it returns, that it does or is left. */
  static begin(entryId: string): () => void {
    const waiting = new Set<() => void>();
    CsrStandIn.#waiting.set(entryId, waiting);
    return () => {
      if (CsrStandIn.#waiting.get(entryId) === waiting) CsrStandIn.#waiting.delete(entryId);
      for (const run of waiting) run();
    };
  }

  /** Calls `run` in the commit that draws the entry; `undefined` for one that is drawn. */
  static onceDrawn(entryId: string | undefined, run: () => void): (() => void) | undefined {
    const waiting = entryId ? CsrStandIn.#waiting.get(entryId) : undefined;
    if (!waiting) return undefined;
    waiting.add(run);
    return () => void waiting.delete(run);
  }
}
