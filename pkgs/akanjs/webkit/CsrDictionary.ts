import { Logger } from "akanjs/common";
import { DictionaryAsset } from "../client/dictionaryAsset";
import { TranslatorState } from "../client/translatorState";

//* The dictionary file of each locale, in a bundle whose build left the texts out (`bootCsr`'s `dictionaries`). A
//* locale's file is read before a page in it is drawn: at boot for the device's, at `router.setLang` for another.
export class CsrDictionary {
  static #urls: Record<string, string> = {};
  static readonly #loads = new Map<string, Promise<boolean>>();

  static install(urls: Record<string, string>) {
    CsrDictionary.#urls = urls;
    CsrDictionary.#loads.clear();
    TranslatorState.get().locales = { pending: CsrDictionary.pending };
  }

  static pending(lang: string): Promise<boolean> | null {
    const url = CsrDictionary.#urls[lang];
    if (!url || TranslatorState.get().langDictionaryMap.has(lang)) return null;
    const known = CsrDictionary.#loads.get(lang);
    if (known) return known;
    //? Settled `false`, not rejected: a page drawn with its keys shows more than a frame that never starts, and the
    //? failed load is forgotten so the next ask tries the file again.
    const loading = DictionaryAsset.load(url).then(
      () => true,
      (error: unknown) => {
        CsrDictionary.#loads.delete(lang);
        Logger.error(`[csr] the "${lang}" dictionary failed to load from ${url}: ${String(error)}`);
        return false;
      },
    );
    CsrDictionary.#loads.set(lang, loading);
    return loading;
  }
}
