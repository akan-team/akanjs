import { DictionaryAsset } from "./dictionaryAsset";
import { importDictionaryModule } from "./dictionaryModule";
import { lateTextsGlobal, lateTextsUrlOf } from "./dictionaryTextGroup";
import { TranslatorState } from "./translatorState";

/** A part's files, each with the groups needed of it; one string, the locale's whole page file, for a part that can show any text. */
interface LateTextsFile {
  default: [url: string, groups: string[]][] | string;
}

//* The texts of a part a page opens by `import()`: the build leaves them off the page's own files, and that `import()`
//* gives the part once they are in, so it is never drawn with its keys for texts.
export class LateTexts {
  //? A request that never ends must not keep the part away: it is drawn then, and a key it shows loads its own file.
  static readonly waitMs = 10_000;
  static readonly #opened = new Set<string>();
  //? By the snapshot the texts were merged onto: another locale's, or another build's, holds none of them yet.
  static readonly #loads = new WeakMap<object, Map<string, Promise<void>>>();

  static install(onLoaded: () => void): void {
    (globalThis as Record<string, unknown>)[lateTextsGlobal] ??= async (part: string) => {
      LateTexts.#opened.add(part);
      const { activeLocale = "", tableByLang } = TranslatorState.get();
      const langs = tableByLang.has(activeLocale) ? [activeLocale] : [...tableByLang.keys()];
      const loads = langs.flatMap((lang) => LateTexts.#load(lang, part) ?? []);
      if (!loads.length) return;
      await LateTexts.#within(loads);
      onLoaded();
    };
  }

  /** After a navigation's texts: a locale or a build new to the page needs those of the parts already open too. */
  static async renew(urls: string | null | undefined): Promise<void> {
    const [url] = (urls ?? "").split(",");
    if (!url || !LateTexts.#opened.size) return;
    const { lang } = await importDictionaryModule(url);
    await LateTexts.#within([...LateTexts.#opened].flatMap((part) => LateTexts.#load(lang, part) ?? []));
  }

  static #load(lang: string, part: string): Promise<void> | null {
    const { replacedByLang, tableByLang } = TranslatorState.get();
    const table = tableByLang.get(lang);
    const snapshot = replacedByLang.get(lang);
    if (!table || !snapshot || DictionaryAsset.holdsEveryGroup(lang)) return null;
    const loads = LateTexts.#loads.get(snapshot) ?? new Map<string, Promise<void>>();
    LateTexts.#loads.set(snapshot, loads);
    const known = loads.get(part);
    if (known) return known;
    //? Not told here: a key the part shows without its text asks for its file again, and that failure is reported.
    const loading = LateTexts.#read(lang, table, part).catch(() => void loads.delete(part));
    loads.set(part, loading);
    return loading;
  }

  static async #read(lang: string, table: string, part: string): Promise<void> {
    const { default: files } = await importDictionaryModule<LateTextsFile>(lateTextsUrlOf(table, part));
    if (typeof files === "string") return await DictionaryAsset.load(files);
    const lacking = files.filter(([, groups]) => groups.some((group) => !DictionaryAsset.holdsGroup(lang, group)));
    await Promise.all(lacking.map(([url]) => DictionaryAsset.add(url)));
  }

  static async #within(loads: readonly Promise<void>[]): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, LateTexts.waitMs);
    });
    await Promise.race([Promise.all(loads), over]);
    clearTimeout(timer);
  }
}
