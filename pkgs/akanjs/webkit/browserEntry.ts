import { csrLocation, type History, type Location } from "akanjs/client";

interface BrowserEntryState {
  akanEntryId?: string;
  /** Its place in the stack, as two entries may show the one page a `cache` route keeps, under the one id. */
  akanEntryIdx?: number;
}

/** The entry of the page stack that the browser's own entry stands for, as its state tells. */
export class BrowserEntry {
  static stateOf({ entryId }: Pick<Location, "entryId">, idx: number): BrowserEntryState {
    return { akanEntryId: entryId, akanEntryIdx: idx };
  }

  static get #state(): BrowserEntryState {
    return (csrLocation.state ?? {}) as BrowserEntryState;
  }

  /** Where in the stack the browser stands, `-1` on an entry the stack does not have. */
  static idxIn({ locations }: History): number {
    const { akanEntryId, akanEntryIdx } = BrowserEntry.#state;
    const { href } = csrLocation;
    return locations.findIndex((location, idx) =>
      akanEntryId ? location.entryId === akanEntryId && (akanEntryIdx ?? idx) === idx : location.href === href,
    );
  }

  /** Whether it stands on the page the stack is on; an entry the browser made by itself, a hash, is of that page. */
  static isOnTop(history: History): boolean {
    return !BrowserEntry.#state.akanEntryId || BrowserEntry.idxIn(history) === history.idx;
  }
}
