import { getMountPath } from "akanjs/base";
import { ClientRuntimeError } from "./clientRuntimeError";
import { DictionaryAsset, keptDictionaryModule, markOfOtherBuild } from "./dictionaryAsset";
import { currentTextsUrlOf, lateTextsGlobal } from "./dictionaryTextGroup";
import { goneTextsError, isOwnFetchFailure, waitOrLineBack } from "./goneChunk";
import { type Dictionary, TranslatorState } from "./translatorState";

//? A request that never ends counts as one that failed.
export const waitMs = 10_000;
/** Between two tries for texts that do not come: doubled from the first to the longest. */
export const againMs = { first: 500, longest: 8_000 };
/** How long a request may send nothing: before its first piece, which a cold server is slow with, and between two. */
export const silentMs = { first: 30_000, between: 10_000, longest: 60_000 };
//? Doubled by each request that ends silent, up to the longest: a server slower than the limit would be cut at every try.
let patience = 1;
const opened = new Set<string>();
const coming = new Map<string, Promise<void>>();
const asking = new Map<string, Promise<unknown>>();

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
    if (!(await failureOf(shownLangs().map((lang) => addPart(lang, part))))) return;
    const texts = shownLangs().map(fill);
    const failure = await failureOf(texts);
    if (!failure) return;
    //? A build from before that address, twice in a row: a rolling deploy may answer from it once.
    if (isOwnFetchFailure(failure) && isOwnFetchFailure(known)) throw failure;
    known = failure;
    //? Spread out: every tab one restart cut off would ask in the same moment. A request still open may end the wait.
    const again = waitOrLineBack(wait * (0.5 + Math.random() / 2));
    const areIn = Promise.all(texts).then(
      () => true,
      () => again,
    );
    if (await Promise.race([again, areIn])) return;
  }
};

//? However many parts lack their texts, and however often they ask: a second request to a server that hangs would hang too.
const askedOnce = <Answer>(what: string, ask: () => Promise<Answer>): Promise<Answer> => {
  const answer = (asking.get(what) as Promise<Answer> | undefined) ?? ask().finally(() => asking.delete(what));
  asking.set(what, answer);
  return answer;
};

//? A module that failed once is asked for at a new address by each try, and no `import()` can be ended.
const addPart = (lang: string, part: string): Promise<void> =>
  askedOnce(`${TranslatorState.get().tableByLang.get(lang)} ${part}`, () => DictionaryAsset.addPart(lang, part));

const fill = async (lang: string): Promise<void> => {
  if (DictionaryAsset.isFilled(lang)) return;
  const texts = await newestOf(lang);
  if (!DictionaryAsset.isFilled(lang)) DictionaryAsset.fill(lang, texts);
};

const newestOf = (lang: string): Promise<Dictionary> => askedOnce(lang, () => askNewest(lang));

//? Read as data, not as a module: a browser keeps a module that failed for the life of the page, and tells no 404.
const askNewest = (lang: string): Promise<Dictionary> => {
  const url = `${getMountPath()}${currentTextsUrlOf(lang)}`;
  return unlessSilent(url, async (signal, heard) => {
    const answer = await fetch(url, { cache: "no-store", signal });
    if (answer.status === 404) throw goneTextsError(url, TranslatorState.get().tableByLang.get(lang));
    if (!answer.ok) throw new ClientRuntimeError("dictionaryLate", `[dictionary] ${url} answered ${answer.status}`);
    const reader = answer.body?.getReader();
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const piece = await reader?.read();
      if (!piece || piece.done) return JSON.parse(text + decoder.decode()) as Dictionary;
      heard();
      text += decoder.decode(piece.value, { stream: true });
    }
  });
};

//? Counted from the last piece, not from the start: a slow line that still brings the texts is no server that hangs.
const unlessSilent = <Answer>(url: string, ask: (signal: AbortSignal, heard: () => void) => Promise<Answer>) =>
  new Promise<Answer>((resolve, reject) => {
    const request = new AbortController();
    let silence: ReturnType<typeof setTimeout> | undefined;
    const allow = (ms: number) => {
      const limitMs = Math.min(ms * patience, silentMs.longest);
      clearTimeout(silence);
      silence = setTimeout(() => {
        patience *= 2;
        reject(new ClientRuntimeError("dictionaryLate", `[dictionary] ${url} sent nothing for ${limitMs / 1_000} s`));
        request.abort();
      }, limitMs);
    };
    allow(silentMs.first);
    void ask(request.signal, () => allow(silentMs.between))
      .then((answer) => {
        patience = 1;
        resolve(answer);
      }, reject)
      .finally(() => {
        clearTimeout(silence);
        request.abort();
      });
  });

/** The texts a navigation's response names, with those of the parts already open where its locale lacks them. */
//? In at one stroke, once all are here or the wait is over: the page still on the screen may draw again before that.
//? None of a navigation left meanwhile: the page drawn instead may be of the build before, whose texts these replace.
export const loadPage = async (urls: string | null, isCurrent = () => true): Promise<void> => {
  if (!urls) return;
  const page = await DictionaryAsset.ask(urls);
  if (page.failed) throw page.failed.reason;
  let isIn = false;
  const here: (() => void)[] = [page.put];
  const putIn = (put: () => void) => void (isIn ? put() : here.push(put));
  const bringPart = async (part: string) => {
    await Promise.all(page.textsOf(part).map((url) => keptDictionaryModule(url)));
    putIn(() => void DictionaryAsset.addPart(page.lang, part).catch(() => undefined));
  };
  const bringNewest = async () => {
    const texts = await newestOf(page.lang);
    putIn(() => DictionaryAsset.fill(page.lang, texts));
  };
  const parts = new Set(opened);
  if (parts.size && (await failureOf([...parts].map(bringPart))) && !page.finds(markOfOtherBuild))
    await failureOf([bringNewest()]);
  if (!isCurrent()) return;
  isIn = true;
  for (const put of here) put();
  for (const part of opened) if (!parts.has(part)) void bringPart(part).catch(() => undefined);
};

//* Why not all came, if so. Each is waited for: a part open no more, whose files are gone, keeps no other from its texts.
const failureOf = async (loads: Promise<unknown>[]): Promise<unknown> => {
  const ends = Promise.allSettled(loads).then(
    (all) => all.find((end): end is PromiseRejectedResult => end.status === "rejected")?.reason as unknown,
  );
  return await Promise.race([ends, new Promise((resolve) => setTimeout(resolve, waitMs, "late"))]);
};
