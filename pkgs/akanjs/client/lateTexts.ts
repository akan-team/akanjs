import { DictionaryAsset } from "./dictionaryAsset";
import { importDictionaryModule } from "./dictionaryModule";
import { lateTextsGlobal, lateTextsUrlOf } from "./dictionaryTextGroup";
import { TranslatorState } from "./translatorState";

/** A part's files, each with the groups needed of it; one string, the locale's whole page file, for a part that can show any text. */
interface LateTextsFile {
  default: [url: string, groups: string[]][] | string;
}

//? A request that never ends must not keep the part away: it is drawn then, and a key it shows loads its own file.
export const waitMs = 10_000;
const opened = new Set<string>();

//* The texts of a part a page opens by `import()`: the build leaves them off the page's own files, and that `import()`
//* gives the part once they are in, so it is never drawn with its keys for texts.
export const install = (onLoaded: () => void): void => {
  (globalThis as Record<string, unknown>)[lateTextsGlobal] ??= async (part: string) => {
    opened.add(part);
    const { activeLocale, tableByLang } = TranslatorState.get();
    await load(activeLocale ? [activeLocale] : tableByLang.keys(), [part]);
    onLoaded();
  };
};

/** The texts a navigation's response names, with those of the parts already open where its locale lacks them. */
export const loadPage = async (urls: string | null): Promise<void> => {
  await DictionaryAsset.load(urls);
  const [url] = urls?.split(",") ?? [];
  if (url && opened.size) await load([(await importDictionaryModule(url)).lang], opened);
};

//? What does not come is not told here: a key the part shows without its text asks for its file, and that is reported.
const load = async (langs: Iterable<string>, parts: Iterable<string>): Promise<void> => {
  const loads = [...langs].flatMap((lang) => [...parts].map((part) => read(lang, part)));
  await Promise.race([Promise.allSettled(loads), new Promise((resolve) => setTimeout(resolve, waitMs))]);
};

const read = async (lang: string, part: string): Promise<unknown> => {
  const table = TranslatorState.get().tableByLang.get(lang);
  if (!table || DictionaryAsset.holdsEveryGroup(lang)) return;
  const { default: files } = await importDictionaryModule<LateTextsFile>(lateTextsUrlOf(table, part));
  if (typeof files === "string") return await DictionaryAsset.load(files);
  return await Promise.all(
    files.map(
      ([url, groups]) => groups.every((group) => DictionaryAsset.holdsGroup(lang, group)) || DictionaryAsset.add(url),
    ),
  );
};
