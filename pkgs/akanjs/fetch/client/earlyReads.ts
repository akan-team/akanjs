/** What a CSR page's start holds for `HttpClient`: reads its first script already sent, and the record of this start's. */
export interface EarlyReads {
  take(url: string, init: RequestInit): Promise<Response> | null;
  sent(url: string, headers: Record<string, string> | undefined): (() => void) | null;
  drop(): void;
  forget(storageKey: string): void;
  record(start: { storageKey: string; jwt: string | null }): void;
  booted(): void;
}

const earlyReadsKey = "__AKAN_EARLY_READS__";

//? A slot on `globalThis`, not an import of `BootReads`: every server bundle carries `HttpClient`, the auth helpers and
//? `bootCsr`, and none of them replays a start. The page's first script, which holds `BootReads`, fills it.
export class EarlyReadsSlot {
  static get(): EarlyReads | undefined {
    return (globalThis as { [earlyReadsKey]?: EarlyReads })[earlyReadsKey];
  }

  static set(reads: EarlyReads) {
    (globalThis as { [earlyReadsKey]?: EarlyReads })[earlyReadsKey] = reads;
  }

  static storageKeyOf(appName: string) {
    return `akan:boot-reads:${appName}`;
  }

  //? A page whose build replays nothing may still hold the record another build of the app wrote.
  static forget(appName: string) {
    const readsApart = "akan:reads-apart";
    Reflect.deleteProperty(globalThis, readsApart);
    EarlyReadsSlot.#remove(readsApart);
    const storageKey = EarlyReadsSlot.storageKeyOf(appName);
    const reads = EarlyReadsSlot.get();
    if (reads) return reads.forget(storageKey);
    EarlyReadsSlot.#remove(storageKey);
  }

  static #remove(storageKey: string) {
    try {
      globalThis.localStorage.removeItem(storageKey);
    } catch {
      // No storage to clear: a server, or a WebView with storage off.
    }
  }
}
