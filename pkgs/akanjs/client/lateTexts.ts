import { getMountPath } from "akanjs/base";
import { ClientRuntimeError } from "./clientRuntimeError";
import { DictionaryAsset, keptDictionaryModule } from "./dictionaryAsset";
import { currentTextsUrlOf, lateTextsGlobal } from "./dictionaryTextGroup";
import { goneTextsError, isOwnFetchFailure } from "./goneChunk";
import { type Dictionary, TranslatorState } from "./translatorState";

//? A request that never ends counts as one that failed.
export const waitMs = 10_000;
/** Between two tries for texts that do not come: doubled from the first to the longest. */
export const againMs = { first: 500, longest: 8_000 };
const opened = new Set<string>();
const coming = new Map<string, Promise<void>>();
const filling = new Map<string, Promise<unknown>>();

//* The texts of a part a page opens by `import()`: the build leaves them off the page's own files, and that `import()`
//* gives the part once they are in, so it is never drawn with its keys for texts.
export const install = (onLoaded: () => void): void => {
  (globalThis as Record<string, unknown>)[lateTextsGlobal] ??= (part: string) => {
    opened.add(part);
    const wait =
      coming.get(part) ??
      bring(part)
        .then(onLoaded)
        .finally(() => coming.delete(part));
    coming.set(part, wait);
    return wait;
  };
};

const shownLangs = (): string[] => {
  const { activeLocale, tableByLang } = TranslatorState.get();
  return activeLocale ? [activeLocale] : [...tableByLang.keys()];
};

//? The part waits as it does for its code, however long: it is never drawn with keys. A deploy that changed any text took
//? this build's files away, so what does not come is asked for where every build writes it. The page is not asked for
//? again: another build's page would be mounted anew, without the words typed in it.
const bring = async (part: string): Promise<void> => {
  let known: unknown;
  for (let wait = againMs.first; ; wait = Math.min(wait * 2, againMs.longest)) {
    if (!(await failureOf(shownLangs().map((lang) => DictionaryAsset.addPart(lang, part))))) return;
    const failure = (await Promise.all(shownLangs().map(failureToFill))).find(Boolean);
    if (!failure) return;
    //? A build from before that address, twice in a row: a rolling deploy may answer from it once.
    if (isOwnFetchFailure(failure) && isOwnFetchFailure(known)) throw failure;
    known = failure;
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
};

//? However many parts lack their texts, one request brings them all.
const failureToFill = async (lang: string): Promise<unknown> => {
  const failing = filling.get(lang) ?? failureOf([fill(lang)]).finally(() => filling.delete(lang));
  filling.set(lang, failing);
  return await failing;
};

//? Read as data, not as a module: a browser keeps a module that failed for the life of the page, and tells no 404.
const fill = async (lang: string): Promise<void> => {
  if (DictionaryAsset.isFilled(lang)) return;
  const url = `${getMountPath()}${currentTextsUrlOf(lang)}`;
  const answer = await fetch(url, { cache: "no-store" });
  if (answer.status === 404) throw goneTextsError(url, TranslatorState.get().tableByLang.get(lang));
  if (!answer.ok) throw new ClientRuntimeError("dictionaryLate", `[dictionary] ${url} answered ${answer.status}`);
  DictionaryAsset.fill(lang, (await answer.json()) as Dictionary);
};

/** The texts a navigation's response names, with those of the parts already open where its locale lacks them. */
export const loadPage = async (urls: string | null): Promise<void> => {
  await DictionaryAsset.load(urls);
  const [url] = urls?.split(",") ?? [];
  if (!url || !opened.size) return;
  const { lang } = await keptDictionaryModule(url);
  if (await failureOf([...opened].map((part) => DictionaryAsset.addPart(lang, part)))) await failureToFill(lang);
};

//* Why not all came, if so. Each is waited for: a part open no more, whose files are gone, keeps no other from its texts.
const failureOf = async (loads: Promise<unknown>[]): Promise<unknown> => {
  const ends = Promise.allSettled(loads).then(
    (all) => all.find((end): end is PromiseRejectedResult => end.status === "rejected")?.reason as unknown,
  );
  return await Promise.race([ends, new Promise((resolve) => setTimeout(resolve, waitMs, "late"))]);
};
