import { DictionaryAsset } from "../../client/dictionaryAsset";
import { DictionaryGroups } from "../../client/dictionaryGroups";
import { LateTexts } from "../../client/lateTexts";

//? A component showed a key of a group its route's files left out: once that file merges, the page renders again.
//? A navigation still loading renders the next page with it, so the refresh waits for it to settle.
export function refreshForLateDictionary(isNavigating: () => boolean): void {
  let queued = false;
  const refresh = () => {
    if (queued) return;
    queued = true;
    window.setTimeout(() => {
      queued = false;
      if (isNavigating()) refresh();
      else void globalThis.__AKAN_RSC_REFRESH__?.();
    }, 50);
  };
  DictionaryGroups.install();
  DictionaryGroups.onMerged(refresh);
  LateTexts.install(loadLaterDictionaries);
}

/** The texts a navigation's response names, with those of the parts already open where its locale lacks them. */
export async function loadPageDictionary(urls: string | null): Promise<void> {
  await DictionaryAsset.load(urls);
  await LateTexts.renew(urls);
}

//? Fetched before a call fails, not when one does: a server deployed since no longer has this build's files. A file that
//? does not come is asked for again by the key that needs it.
export function loadLaterDictionaries(): void {
  //? A fixed moment, not requestIdleCallback, which Safari does not have.
  window.setTimeout(() => {
    for (const url of DictionaryAsset.takeLater()) DictionaryAsset.add(url).catch(() => undefined);
  }, 2000);
}
