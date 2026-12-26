import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { csrLocation } from "../client/csrLocation";
import { CsrGoneScript } from "./CsrGoneScript";

const origin = "http://localhost";
(window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/`);
const lostOf = (name: string) =>
  new TypeError(`Failed to fetch dynamically imported module: ${origin}/_akan/csr/${name}.js`);
const claimed = () => (JSON.parse(sessionStorage.getItem("akan.rsc.chunkReloads") ?? "[]") as string[]).length;

let reloads = 0;
const spies: { mockRestore: () => void }[] = [];
const asked: (() => void)[] = [];

beforeEach(() => {
  reloads = 0;
  sessionStorage.clear();
  spies.push(
    spyOn(csrLocation, "reload").mockImplementation(() => void reloads++),
    spyOn(globalThis, "fetch").mockImplementation((async () => new Response(null, { status: 404 })) as never),
  );
});
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  globalThis.__AKAN_ASK_RELOAD__ = undefined;
  asked.splice(0);
});

describe("CsrGoneScript.reload", () => {
  test("loads the page anew once for a script, and by itself only where nothing typed would be lost", async () => {
    expect([await CsrGoneScript.reload(lostOf("free"), () => true), reloads]).toEqual([true, 1]);
    expect([await CsrGoneScript.reload(lostOf("free"), () => true), reloads]).toEqual([false, 1]);

    globalThis.__AKAN_ASK_RELOAD__ = (reload) => !!reload && !!asked.push(reload);
    expect([await CsrGoneScript.reload(lostOf("typed"), () => true), reloads, claimed()]).toEqual([false, 1, 1]);
    asked[0]?.();
    expect([asked.length, reloads, claimed()]).toEqual([1, 2, 2]);
  });

  test("asks about a script whose one load brought the old build back, and loads nothing by itself", async () => {
    expect([await CsrGoneScript.reload(lostOf("rolled"), () => true), reloads]).toEqual([true, 1]);

    const unsure: boolean[] = [];
    globalThis.__AKAN_ASK_RELOAD__ = (reload, isUnsure) => !!unsure.push(isUnsure) && !!reload && !!asked.push(reload);
    expect([await CsrGoneScript.reload(lostOf("rolled"), () => true), reloads, unsure]).toEqual([false, 1, [true]]);
    asked[0]?.();
    expect(reloads).toBe(2);
  });

  test("asks nobody about a page that was left meanwhile", async () => {
    globalThis.__AKAN_ASK_RELOAD__ = (reload) => !!reload && !!asked.push(reload);

    expect([await CsrGoneScript.reload(lostOf("left"), () => false), asked.length]).toEqual([false, 0]);
  });

  test("a document a reload loaded asks, and does not load itself again", async () => {
    spies.push(
      spyOn(performance, "getEntriesByType").mockImplementation(
        (type) => (type === "navigation" ? [{ type: "reload" }] : []) as unknown as PerformanceEntryList,
      ),
    );
    const { watchChunkFetches } = await import("../client/goneChunk");
    watchChunkFetches();
    const unsure: boolean[] = [];
    globalThis.__AKAN_ASK_RELOAD__ = (_, isUnsure) => !unsure.push(isUnsure);

    expect([await CsrGoneScript.reload(lostOf("again"), () => true), reloads, unsure]).toEqual([false, 0, [true]]);
  });
});
