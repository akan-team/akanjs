import { AkanError } from "akanjs/base";
import { isTold } from "../common/answeredFailure";
import { ClientRuntimeError } from "./clientRuntimeError";
import { isAskedFor } from "./lateFiles";
import { isUnansweredStatus } from "./unansweredStatus";

//? Chromium names the `import()` target, and Firefox the module that failed to fetch (115 named the target). WebKit
//? names none, but words only a failed fetch this way: its syntax, link, MIME and evaluation errors read otherwise.
const namedFetchFailure =
  /^(?:Failed to fetch dynamically imported module|error loading dynamically imported module): \S+$/;
export const unnamedFetchFailure = "Importing a module script failed.";
//? A CSR document under a host's path loads its scripts from under that path. The one data file is every text of a
//? locale, which a part opened late waits for as it does for its code (`lateTexts`).
const builtScriptPath = /\/_akan\/(?:(?:client|csr)\/|dict\/[^/]+\.json$)/;
/**
 * A file read by `fetch` that is gone, worded as Chromium words a gone module: the page loads anew for it. Every build has
 * it at one address, so `missedBy`, what this build alone names, is what tells the reload of one deploy from the next's.
 */
export const goneTextsError = (url: string, missedBy = ""): ClientRuntimeError =>
  Object.assign(
    new ClientRuntimeError(
      "dictionaryNotFound",
      `Failed to fetch dynamically imported module: ${new URL(url, window.location.href).href}`,
    ),
    { missedBy },
  );
export const ownScriptUrlOf = (href: string): URL | null => {
  try {
    const url = new URL(href);
    return url.origin === window.location.origin && builtScriptPath.test(url.pathname) ? url : null;
  } catch {
    return null;
  }
};
//? A module fetch that failed records an empty body. Chromium and Firefox give its status; WebKit gives none and
//? records a cache hit, memory or disk, with an empty body too, but only an answered fetch sets `responseStart`
//? there. A served empty chunk passes in WebKit and probes 200. Safari before 16.4 gives no body size and lists none.
//? An observer: `getEntriesByType` stops at 250 entries.
const maxFallbackProbes = 4;
//? WebKit does not fetch a module that failed again, so a chunk dropped here is never listed again: a 404 stays, as its
//? reload can still be skipped, and one whose probe fails or answers another error status stays for three probes.
const maxUnansweredProbes = 3;
const failedChunkFetches = new Map<string, number>();
const noteFailedChunkFetches = (entries: PerformanceEntryList): void => {
  for (const entry of entries as PerformanceResourceTiming[]) {
    const answeredAsFailed =
      entry.responseStatus === undefined
        ? entry.responseStart > 0
        : !(entry.responseStatus >= 200 && entry.responseStatus < 300);
    const failed = entry.decodedBodySize === 0 && entry.initiatorType !== "fetch" && answeredAsFailed;
    const url = failed ? ownScriptUrlOf(entry.name) : null;
    //? Bun writes the stylesheets and fonts client code imports under `/_akan/client/` too.
    if (!url?.pathname.endsWith(".js")) continue;
    failedChunkFetches.delete(url.href);
    failedChunkFetches.set(url.href, 0);
  }
  for (const url of failedChunkFetches.keys())
    if (failedChunkFetches.size > maxFallbackProbes) failedChunkFetches.delete(url);
};
//? WebKit's memory cache answers for a failed `modulepreload` with that failure, in the document a script loads next
//? too, until the same address is asked for as something else, answered or not.
const forgetFailedPreload = ({ target }: Event): void => {
  if (target instanceof HTMLLinkElement && target.rel === "modulepreload" && !isAskedFor(target.href))
    void fetch(target.href).catch(() => undefined);
};
let loadedPathname: string | null = null;
let chunkFetchObserver: PerformanceObserver | null = null;
/** Called once, as the page's first script loads: what later says whether a script of this document is gone. */
export const watchChunkFetches = (): void => {
  loadedPathname = window.location.pathname;
  window.addEventListener("error", forgetFailedPreload, true);
  try {
    chunkFetchObserver = new PerformanceObserver((list) => noteFailedChunkFetches(list.getEntries()));
    chunkFetchObserver.observe({ type: "resource", buffered: true });
  } catch {
    chunkFetchObserver = null;
  }
};
export const fallbackChunksFor = (named: string | null): string[] => {
  noteFailedChunkFetches(chunkFetchObserver?.takeRecords() ?? []);
  return [...failedChunkFetches.keys()].filter((url) => url !== named);
};
const settleFailedChunkFetch = (url: string, status: number | null): void => {
  const unanswered = failedChunkFetches.get(url);
  if (unanswered === undefined || status === 404) return;
  if ((status !== null && status < 400) || unanswered + 1 >= maxUnansweredProbes) failedChunkFetches.delete(url);
  else failedChunkFetches.set(url, unanswered + 1);
};
const probesOut = new Map<string, Promise<number | null>>();
const probeDeadlineMs = 10_000;
export const statusOf = (url: string): Promise<number | null> => {
  const out = probesOut.get(url);
  if (out) return out;
  //? Not `AbortSignal.timeout`: Chromium before 103, Safari before 16 and Firefox before 100 lack it.
  const deadline = new AbortController();
  setTimeout(() => deadline.abort(), probeDeadlineMs);
  const probe = fetch(url, { method: "HEAD", cache: "no-store", signal: deadline.signal })
    .then(
      ({ status }) => status,
      () => null,
    )
    .then((status) => {
      probesOut.delete(url);
      settleFailedChunkFetch(url, status);
      return status;
    });
  probesOut.set(url, probe);
  return probe;
};

const isServed = (status: number | null) => status !== null && status < 400;
//? A 404 counts as served: a deploy that finished meanwhile no longer has the chunk, and the document names the new one.
const isAnswer = (status: number | null) => isServed(status) || status === 404;
export const waitOrLineBack = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener("online", done);
  });
/** One of the scripts, once the server answers for all of them, with a 404 too unless `isGone`; null for none to ask. */
export const servedAgain = async (urlsOf: () => string[], turnsBefore = 0, isGone = false): Promise<string | null> => {
  for (let turn = turnsBefore; ; turn++) {
    const wait = Math.min(1_000 * 2 ** turn, 15_000);
    //? Spread out: every tab one restart emptied would ask in the same second.
    await waitOrLineBack(wait * (0.5 + Math.random() / 2));
    const urls = urlsOf();
    if (!urls.length) return null;
    if ((await Promise.all(urls.map(statusOf))).every(isGone ? isServed : isAnswer)) return urls[0] ?? null;
  }
};

//? Per tab and synchronous, which akanjs/client `storage` (localStorage, async) is not; unrecorded, it never reloads.
const chunkReloadsKey = "akan.rsc.chunkReloads";
const claimedChunkReloads = (): string[] => JSON.parse(sessionStorage.getItem(chunkReloadsKey) ?? "[]") as string[];
export const isChunkReloadClaimed = (chunkId: string): boolean => {
  try {
    return claimedChunkReloads().includes(chunkId);
  } catch {
    return false;
  }
};
export function claimChunkReload(chunkId: string): boolean {
  try {
    const reloaded = claimedChunkReloads();
    if (reloaded.includes(chunkId)) return false;
    sessionStorage.setItem(chunkReloadsKey, JSON.stringify([...reloaded, chunkId].slice(-32)));
    return true;
  } catch {
    return false;
  }
}

//? The first 404 whose reload is not claimed yet: a claimed one, a chunk a reload did not fix, would shadow any other.
const unclaimedGoneKey = (
  urls: string[],
  keyOf: (url: string) => string,
  spent: string[],
): Promise<string | undefined> =>
  new Promise((resolve) => {
    let unsettled = urls.length;
    if (!unsettled) resolve(undefined);
    for (const url of urls)
      void statusOf(url).then((status) => {
        unsettled -= 1;
        const isGone = status === 404;
        if (isGone && !isChunkReloadClaimed(keyOf(url))) return resolve(keyOf(url));
        if (isGone) spent.push(keyOf(url));
        if (!unsettled) resolve(undefined);
      });
  });
//? The reload list alone cannot stop a 404 a reload does not fix: each load would claim the next chunk, and past 32
//? the first again. That loop stays on the path the reload loaded, which a refresh or a shallow update keeps, so after
//? any reload, the user's or `Reconnect`'s too, a page there only asks, and one on another path loads itself again.
export const onReloadedPath = () =>
  window.location.pathname === loadedPathname &&
  (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "reload";
export const isUnsureReload = (key: string): boolean => onReloadedPath() || isChunkReloadClaimed(key);
//? A document navigation the router never sees (a plain link, a form post, `location.assign`) fires one of these; they
//? are heard only while the probe is out, since a `beforeunload` listener used to keep a page out of the bfcache.
const unloadEvents = ["beforeunload", "pagehide"] as const;
const unlessLeft = async <Answer>(ask: () => Promise<Answer>): Promise<Answer | null> => {
  let isLeft = false;
  const leave = () => {
    isLeft = true;
  };
  for (const type of unloadEvents) window.addEventListener(type, leave);
  const answer = await ask();
  for (const type of unloadEvents) window.removeEventListener(type, leave);
  return isLeft ? null : answer;
};
export const namedChunkOf = (message: string): string | null =>
  namedFetchFailure.test(message) ? (ownScriptUrlOf(message.slice(message.lastIndexOf(" ") + 1))?.href ?? null) : null;

/** What an `import()` fails with, whether the browser says it, or `lateFiles.ts` or `lateTexts.ts`. */
export const isImportError = (error: unknown): error is Error =>
  error instanceof TypeError || AkanError.is(error, "scriptNotLoaded", "dictionaryNotFound");

/** Whether a failure reads as a script's failed fetch, wherever the script lies. */
export const isFailedScript = (error: unknown): error is Error =>
  isImportError(error) && (namedFetchFailure.test(error.message) || error.message === unnamedFetchFailure);

//? Chromium's words, and those of `client/lateFiles`: the `import()` of another browser may never fetch it again.
/** The script of this app that `error` says was lost, where the next try fetches it again. */
export const lostChunkOf = (error: unknown): string | null =>
  isFailedScript(error) && error.message.startsWith("Failed to fetch ") ? namedChunkOf(error.message) : null;

/** Whether a failure reads as the failed fetch of a file of this build, on any page. */
export const isOwnFetchFailure = (error: unknown): error is Error =>
  isImportError(error) && navigator.onLine && (!!namedChunkOf(error.message) || error.message === unnamedFetchFailure);

/** Whether a failure reads as a script's failed fetch, on a page a document load may still help. */
export const mayBeGoneChunk = (error: unknown): error is Error => isOwnFetchFailure(error) && !onReloadedPath();

//? Only a 404 says this origin no longer serves the chunk; a network failure, a blocked request or a 5xx can pass. A
//? named chunk that is served can import a gone one statically, which only the page's failed fetches name.
/**
 * What `claimChunkReload` counts the gone script behind `error` by; null for any other failure, and for a claimed one
 * where the page has nobody to ask.
 */
export const goneChunkKeyOf = async (error: unknown): Promise<string | null> => {
  if (!isOwnFetchFailure(error) || (onReloadedPath() && !globalThis.__AKAN_ASK_RELOAD__)) return null;
  const { message } = error;
  const named = namedChunkOf(message);
  const namedKey = `import() ${message}${"missedBy" in error && error.missedBy ? ` for ${error.missedBy}` : ""}`;
  //? Said by the late part that asked already: another server of a deploy in turns may answer that the file is there.
  if (named && "isGone" in error) return error.isGone && !isChunkReloadClaimed(namedKey) ? namedKey : null;
  return await unlessLeft(async () => {
    const spent: string[] = [];
    //? A deploy in turns can answer the one reload from a server it has not reached, and the old page then stays.
    return (
      (await unclaimedGoneKey(named ? [named] : [], () => namedKey, spent)) ??
      (await unclaimedGoneKey(fallbackChunksFor(named), (gone) => `${namedKey} ${gone}`, spent)) ??
      (globalThis.__AKAN_ASK_RELOAD__ ? spent[0] : undefined) ??
      null
    );
  });
};

/** Calls `tell` for a script of this app no server answers for, where nothing caught its failure and no action told. */
export const tellUnansweredScript = async (event: PromiseRejectionEvent, tell: () => void): Promise<void> => {
  const { reason } = event;
  const lost = isFailedScript(reason) && !isTold(reason) ? namedChunkOf(reason.message) : null;
  if (!lost) return;
  const isUnanswered = await unlessLeft(async () => {
    const status = navigator.onLine ? await statusOf(lost) : null;
    return status === null || isUnansweredStatus(status);
  });
  if (isUnanswered && !event.defaultPrevented) tell();
};
