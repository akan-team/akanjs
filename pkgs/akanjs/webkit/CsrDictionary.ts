import { Logger } from "akanjs/common";
import { DictionaryAsset } from "../client/dictionaryAsset";
import { DictionaryPart } from "../client/dictionaryPart";
import { dictionaryTextGroupOf, lateTextsGlobal, startTextsGlobal } from "../client/dictionaryTextGroup";
import { TranslatorState } from "../client/translatorState";
import { CsrPendingNavigation } from "./csrPendingNavigation";

const descriptions = "#desc";
const everyModule = `*${descriptions}`;
//? A request that never ends counts as one that failed: the page is drawn without its text, and again once it comes.
const waitMs = 10_000;
/** How long the first page has to itself before the descriptions it did not ask for are read. */
export const restMs = 2_000;

//* The dictionary file of each locale, in a bundle whose build left the texts out (`bootCsr`'s `dictionaries`). A
//* locale's file is read before a page in it is drawn: at boot for the device's, at `router.setLang` for another. The
//* descriptions lie in parts that file names: a page waits for those the build read off its chunks (`CsrChunks`).
export class CsrDictionary {
  static #urls: Record<string, string> = {};
  static readonly #loads = new Map<string, Promise<boolean>>();
  //? The groups the files opened so far can show, in whichever locale the app turns to.
  static readonly #shown = new Set<string>();
  static #rest: ReturnType<typeof setTimeout> | undefined;
  static #onLate = (): void => undefined;
  static #isRedrawing = false;

  /** `onLate` draws the page again: a description a render showed has come after it. */
  static install(urls: Record<string, string>, onLate = (): void => undefined) {
    CsrDictionary.#urls = urls;
    CsrDictionary.#onLate = onLate;
    CsrDictionary.#loads.clear();
    CsrDictionary.#shown.clear();
    clearTimeout(CsrDictionary.#rest);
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
      async () => {
        CsrDictionary.#readRest(lang);
        return (await CsrDictionary.#describing(lang)) ?? true;
      },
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
    const asked = new Set(groups.split(","));
    for (const group of asked) CsrDictionary.#shown.add(group);
    const langs = [...CsrDictionary.#loads.keys()];
    const held = langs.filter(CsrDictionary.holds);
    //? A locale still on its way asks for them itself as it comes: a page in the one on screen does not wait for it.
    await Promise.all(
      held.length ? held.map((lang) => CsrDictionary.#describing(lang, asked)) : langs.map(CsrDictionary.pending),
    );
  };

  static #describing(lang: string, groups: ReadonlySet<string> = CsrDictionary.#shown): Promise<boolean> | null {
    const waits = CsrDictionary.#partsOf(lang)
      .filter((part) => groups.has(everyModule) || groups.has(part))
      .map((part) => DictionaryPart.ready(lang, part))
      .filter(({ status }) => status === "pending");
    if (!waits.length) return null;
    return Promise.race([Promise.all(waits), new Promise((resolve) => setTimeout(resolve, waitMs))]).then(() => true);
  }

  static #partsOf(lang: string): string[] {
    const parts = TranslatorState.get().partsByLang.get(lang) ?? {};
    return Object.keys(parts).filter((part) => part.endsWith(descriptions));
  }

  //? A key no chunk spells finds its text here from then on, and so does a tab whose files a later deploy takes away.
  static #readRest(lang: string) {
    clearTimeout(CsrDictionary.#rest);
    CsrDictionary.#rest = setTimeout(async () => {
      //? One after the other: a browser opens six connections to a server, and a page pressed meanwhile needs one.
      for (const part of CsrDictionary.#partsOf(lang)) await DictionaryPart.ready(lang, part);
    }, restMs);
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
