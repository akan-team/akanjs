import { DictionaryGroups } from "../../client/dictionaryGroups";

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
}
