import {
  claimChunkReload,
  fallbackChunksFor,
  goneChunkKeyOf,
  isImportError,
  namedChunkOf,
  ownScriptUrlOf,
  statusOf,
  unnamedFetchFailure,
  watchChunkFetches,
} from "../../client/goneChunk";
import { serveLateFiles } from "../../client/lateFiles";
import type { PageErrorReport } from "../../client/pageErrorReporter";
import { quietAnswered } from "../../common/answeredFailure";
import type { FlightLineRowHandler } from "../shared/flightRowReader";
import { isDocumentCutShort } from "./rscInlineStream";

//? As the page's first script loads, so it is added before any reporter of the app.
quietAnswered();
watchChunkFetches();
serveLateFiles();

export interface ChunkNavigation {
  navId: number;
  href: string;
  replace: () => boolean;
}

//? RSDW asks the global loader for a chunk without naming the response that wants it, so a navigation's `I` rows
//? record the chunks they name; a chunk no navigation named is the document's own.
const chunkNavigations = new Map<string, ChunkNavigation>();
const quotedString = /"([^"\\]*)"/g;
const maxScriptRowBytes = 1024;
const rowDecoder = new TextDecoder();

export function chunkRecorderOf(navigation: ChunkNavigation): FlightLineRowHandler {
  //? RSDW outlines a chunk path of 16+ characters into a string row the `I` row names as `$<row id>`, until 32,768
  //? characters per response; shorter paths and those past the budget stay inline.
  const scriptRows = new Map<string, string>();
  return (row, tag) => {
    if (tag !== "I" && (tag !== "" || row.byteLength > maxScriptRowBytes)) return row;
    const text = rowDecoder.decode(row);
    const colon = text.indexOf(":");
    const value = text.slice(colon + 1 + tag.length).trimEnd();
    if (tag === "") {
      if (value.startsWith('"') && value.endsWith('.js"')) scriptRows.set(text.slice(0, colon), value.slice(1, -1));
      return row;
    }
    for (const [, named] of value.matchAll(quotedString)) {
      const chunkId = (named.startsWith("$") ? scriptRows.get(named.slice(1)) : undefined) ?? named;
      if (chunkId.endsWith(".js")) chunkNavigations.set(chunkId, navigation);
    }
    return row;
  };
}

export const navigationOfChunk = (chunkId: string): ChunkNavigation | undefined => chunkNavigations.get(chunkId);

//? How Chromium, Firefox and WebKit word a failed link or bare specifier; a fetch or evaluation error is not skew.
const linkFailure =
  /does not provide an export named|doesn't provide an export named|import not found|Importing binding name|Failed to resolve module specifier|was a bare specifier|does not resolve to a valid URL/;
export const isLinkFailure = (error: unknown): boolean =>
  (error instanceof SyntaxError || error instanceof TypeError) && linkFailure.test(error.message);

//? RSDW rethrows a chunk's rejection from the element that renders it, so React reports a failure the loader decided.
const chunkLoadFailures = new WeakSet<object>();
export const noteChunkLoadFailure = (error: unknown): void => {
  if (typeof error === "object" && error !== null) chunkLoadFailures.add(error);
};
//? The message alone, not the page: a failure the app causes itself would otherwise reload once per page showing it.
export const lazyLinkFailureKeyOf = (error: unknown): string | null =>
  error instanceof Error && isLinkFailure(error) && !chunkLoadFailures.has(error) ? `import() ${error.message}` : null;

//? A chunk the Flight client loaded is `loadDocumentForChunkFailure`'s, even when its element throws.
export const ifLazyChunkGone = (error: unknown, then: (key: string) => void): void => {
  if (!chunkLoadFailures.has(error as object)) void goneChunkKeyOf(error).then((key) => key && then(key));
};

const servedAgainWaitMs = { first: 1_000, longest: 15_000 };
//? A 404 counts as served: a deploy that finished meanwhile no longer has the chunk, and the document names the new one.
const isAnswer = (status: number | null) => status !== null && (status < 400 || status === 404);
/** The chunk whose failed fetch `error` is, once the server answers for it again; null for any other error. */
export const chunkServedAgain = async (error: unknown): Promise<string | null> => {
  if (!isImportError(error)) return null;
  const named = namedChunkOf(error.message);
  if (!named && error.message !== unnamedFetchFailure) return null;
  for (let wait = servedAgainWaitMs.first; ; wait = Math.min(wait * 2, servedAgainWaitMs.longest)) {
    //? Spread out: every tab one restart emptied would ask in the same second.
    await new Promise((resolve) => setTimeout(resolve, wait * (0.5 + Math.random() / 2)));
    const failed = [...(named ? [named] : []), ...fallbackChunksFor(named)];
    //? WebKit names no chunk and lists no fetch the network lost; this module's own file tells the server is back.
    const own = failed.length ? null : ownScriptUrlOf(import.meta.url)?.href;
    const urls = own ? [own] : failed;
    if (!urls.length) return null;
    if ((await Promise.all(urls.map(statusOf))).every(isAnswer)) return urls[0] ?? null;
  }
};

//? React's own fallback where `reportError` is missing (Chromium before 95): `window.onerror` trackers still see it.
const reportGlobalError = (error: unknown): void => {
  if (typeof reportError === "function") {
    reportError(error);
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  if (window.dispatchEvent(new ErrorEvent("error", { bubbles: true, cancelable: true, message, error })))
    console.error(error);
};

//? Passing these drops React's production defaults, so they repeat them; `akan start` keeps its development ones.
export const reportingRootErrors = (
  onError: (error: unknown) => void,
  report?: PageErrorReport | null,
  onEmptied?: (error: unknown) => void,
) => ({
  onCaughtError: (error: unknown) => {
    console.error(error);
    report?.(error, "caught");
    onError(error);
  },
  onUncaughtError: (error: unknown) => {
    report?.(error, "uncaught");
    reportGlobalError(error);
    onError(error);
    onEmptied?.(error);
  },
  onRecoverableError: (error: unknown) => {
    if (isDocumentCutShort()) return;
    report?.(error, "recoverable");
    reportGlobalError(error);
  },
});

const emptiedPageReloads = 3;
//? More than one: a rolling deploy can answer for the chunk from one replica and send the next load to another.
export const claimEmptiedPageReload = (chunk: string): boolean => {
  for (let turn = 1; turn <= emptiedPageReloads; turn++) if (claimChunkReload(`emptied ${chunk} ${turn}`)) return true;
  return false;
};

//? Not `typeof process`: the define replaces only this member read, and a browser has no `process` to test.
export const isBuildBundle = (): boolean => {
  try {
    return process.env.AKAN_BUNDLE_COMMAND === "build";
  } catch {
    return false;
  }
};
