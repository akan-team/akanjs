import { Logger } from "akanjs/common";
import { DictionaryAsset } from "../client/dictionaryAsset";
import { DictionaryPart } from "../client/dictionaryPart";
import { dictionaryTextGroupOf, lateTextsGlobal, startTextsGlobal } from "../client/dictionaryTextGroup";
import { TranslatorState } from "../client/translatorState";
import { CsrPendingNavigation } from "./csrPendingNavigation";

const descriptions = "#desc";
const everyModule = `*${descriptions}`;

//* The dictionary file of each locale, in a bundle whose build left the texts out (`bootCsr`'s `dictionaries`). A
//* locale's file is read before a page in it is drawn: at boot for the device's, at `router.setLang` for another. The
//* descriptions lie in parts that file names: a page waits for those the build read off its chunks (`CsrChunks`).
export class CsrDictionary {
  static #urls: Record<string, string> = {};
  static readonly #loads = new Map<string, Promise<boolean>>();
  //? The groups the files opened so far can show, in whichever locale the app turns to.
  static readonly #shown = new Set<string>();
  static #onLate = (): void => undefined;
  static #isRedrawing = false;

  /** `onLate` draws the page again: a description a render showed has come after it. */
  static install(urls: Record<string, string>, onLate = (): void => undefined) {
    CsrDictionary.#urls = urls;
    CsrDictionary.#onLate = onLate;
    CsrDictionary.#loads.clear();
    CsrDictionary.#shown.clear();
    const state = TranslatorState.get();
    state.locales = { pending: CsrDictionary.pending };
    state.groups = { pending: CsrDictionary.#ready, missed: CsrDictionary.#missed };
    const scope = globalThis as Record<string, unknown>;
    scope[lateTextsGlobal] = CsrDictionary.#bring;
    const start = scope[startTextsGlobal];
    if (typeof start === "string") void CsrDictionary.#bring(start);
  }

  static holds(lang: string): boolean {
    return TranslatorState.get().langDictionaryMap.has(lang);
  }

  static pending(lang: string): Promise<boolean> | null {
    const url = CsrDictionary.#urls[lang];
    if (!url) return null;
    if (CsrDictionary.holds(lang)) return CsrDictionary.#describing(lang);
    const known = CsrDictionary.#loads.get(lang);
    if (known) return known;
    //? Settled `false`, not rejected: a page drawn with its keys shows more than a frame that never starts, and the
    //? failed load is forgotten so the next ask tries the file again.
    const loading = DictionaryAsset.load(url).then(
      async () => (await CsrDictionary.#describing(lang)) ?? true,
      (error: unknown) => {
        CsrDictionary.#loads.delete(lang);
        Logger.error(`[csr] the "${lang}" dictionary failed to load from ${url}: ${String(error)}`);
        return false;
      },
    );
    CsrDictionary.#loads.set(lang, loading);
    return loading;
  }

  static readonly #bring = async (groups: string): Promise<void> => {
    for (const group of groups.split(",")) CsrDictionary.#shown.add(group);
    await Promise.all([...CsrDictionary.#loads.keys()].map((lang) => CsrDictionary.pending(lang)));
  };

  static #describing(lang: string): Promise<boolean> | null {
    const parts = Object.keys(TranslatorState.get().partsByLang.get(lang) ?? {});
    const isEvery = CsrDictionary.#shown.has(everyModule);
    const waits = parts
      .filter((part) => part.endsWith(descriptions) && (isEvery || CsrDictionary.#shown.has(part)))
      .map((part) => DictionaryPart.ready(lang, part))
      .filter(({ status }) => status === "pending");
    return waits.length ? Promise.all(waits).then(() => true) : null;
  }

  static #partOf(lang: string, key: string) {
    const part = dictionaryTextGroupOf(key);
    const url = part.endsWith(descriptions) ? DictionaryPart.urlOf(lang, part) : undefined;
    return url && !DictionaryPart.has(lang, url) ? { part, url } : null;
  }

  static readonly #ready = (lang: string, key: string): Promise<boolean> | null => {
    const late = CsrDictionary.#partOf(lang, key);
    if (!late) return null;
    const load = DictionaryPart.ready(lang, late.part);
    return load.status === "pending" ? load.then(() => DictionaryPart.has(lang, late.url)) : null;
  };

  //? The net under what the build read: a key that came as data can name a module no code of the page does.
  static readonly #missed = (lang: string, key: string): string | undefined => {
    const late = CsrDictionary.#partOf(lang, key);
    if (!late) return undefined;
    CsrDictionary.#shown.add(late.part);
    void CsrDictionary.#ready(lang, key)?.then((isIn) => isIn && CsrDictionary.#redraw());
    return "";
  };

  static #redraw() {
    if (CsrDictionary.#isRedrawing) return;
    CsrDictionary.#isRedrawing = true;
    setTimeout(() => {
      CsrDictionary.#isRedrawing = false;
      //? A page on its way in asks by itself as it is drawn, and a refresh now would be of the one it takes the place of.
      if (CsrPendingNavigation.target()) CsrDictionary.#redraw();
      else CsrDictionary.#onLate();
    }, 50);
  }
}
