import { afterAll, afterEach, describe, expect, jest, type Mock, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DictionaryAsset } from "./dictionaryAsset";
import { currentTextsUrlOf, lateTextsGlobal } from "./dictionaryTextGroup";
import { claimChunkReload, goneChunkKeyOf, watchChunkFetches } from "./goneChunk";
import * as LateTexts from "./lateTexts";
import { Translator } from "./translator";
import { TranslatorState } from "./translatorState";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "akan-late-texts-"));
fs.mkdirSync(path.join(root, "_akan/dict"), { recursive: true });
const scope = globalThis as { __AKAN_MOUNT__?: string };
const mounted = scope.__AKAN_MOUNT__;
//? A page under a host's path: its files are read from under it.
scope.__AKAN_MOUNT__ = root;
//? The same files for a test that reads an address off the mount: on Windows a folder's path is none (`C:` is a scheme).
const host = "/host";
const page = { window: { location: new URL("https://example.test/memo") }, navigator: { onLine: true } };
const before = Object.fromEntries(
  Object.keys(page).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
);
for (const [name, value] of Object.entries(page))
  Object.defineProperty(globalThis, name, { configurable: true, value, writable: true });
const served = async (url: string, _init?: RequestInit) => {
  const file = url.startsWith(`${host}/`) ? path.join(root, url.slice(host.length)) : url;
  return fs.existsSync(file) ? new Response(Bun.file(file)) : new Response("", { status: 404 });
};
const asked = spyOn(globalThis, "fetch").mockImplementation(served as unknown as typeof fetch) as unknown as Mock<
  typeof served
>;
const turns = async () => {
  for (let turn = 0; turn < 50; turn++) await Promise.resolve();
};
const onLoaded = jest.fn();
LateTexts.install(onLoaded);
afterEach(() => {
  scope.__AKAN_MOUNT__ = root;
  delete TranslatorState.get().activeLocale;
  onLoaded.mockClear();
  asked.mockClear();
  asked.mockImplementation(served);
});
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
  if (mounted === undefined) delete scope.__AKAN_MOUNT__;
  else scope.__AKAN_MOUNT__ = mounted;
  delete (globalThis as Record<string, unknown>)[lateTextsGlobal];
  asked.mockRestore();
  for (const [name, held] of Object.entries(before))
    if (held) Object.defineProperty(globalThis, name, held);
    else delete (globalThis as Record<string, unknown>)[name];
});

const open = (part: string) =>
  (globalThis as unknown as Record<string, (part: string) => Promise<void>>)[lateTextsGlobal]?.(part);

const fileOf = (url: string) => path.join(root, url);
const writeBuild = (lang: string, build: string, late: Record<string, string[]>) => {
  const table = `/_akan/dict/${lang}-groups-${build}.js`;
  const urlOf = (name: string) => `/_akan/dict/${lang}-${build}-${name}.js`;
  const head = `export const lang = ${JSON.stringify(lang)};\nexport const table = ${JSON.stringify(table)};\n`;
  const textsOf = (group: string) => ({ [group]: { title: { t: `${group} ${lang} ${build}` } } });
  for (const group of ["base", "memo", "user"])
    fs.writeFileSync(
      fileOf(urlOf(group)),
      `${head}export const groups = [${JSON.stringify(group)}];\nexport default ${JSON.stringify(textsOf(group))};`,
    );
  const whole = { ...textsOf("base"), ...textsOf("memo"), ...textsOf("user") };
  fs.writeFileSync(fileOf(urlOf("whole")), `${head}export default ${JSON.stringify(whole)};`);
  const files = Object.fromEntries(Object.entries(late).map(([part, names]) => [part, names.map(urlOf)]));
  fs.writeFileSync(fileOf(urlOf("list")), `${head}export const late = ${JSON.stringify(files)};`);
  return {
    urlOf,
    pageOf: (group: string) => `${urlOf(group)},${urlOf("list")}`,
    //? What each build writes at the address none changes.
    writeCurrent: () => fs.writeFileSync(fileOf(currentTextsUrlOf(lang)), JSON.stringify(whole)),
    //? What a deploy of another build does to this one's files.
    drop: (...names: string[]) => {
      for (const name of names) fs.rmSync(fileOf(urlOf(name)));
    },
  };
};
const shown = (lang: string, key: string) => Translator.translateByLocale(lang, key);
const refused = () => Promise.resolve(new Response("", { status: 503 }));

describe("LateTexts", () => {
  test("a part's texts are in once its import() may go on, and its page's own files hold none of them", async () => {
    const { urlOf, pageOf } = writeBuild("la", "1", { memoPart: ["memo"] });
    TranslatorState.get().activeLocale = "la";
    await DictionaryAsset.load(pageOf("base"));
    expect(DictionaryAsset.holdsGroup("la", "memo")).toBe(false);
    const added = spyOn(DictionaryAsset, "add");

    await open("memoPart");
    expect(added.mock.calls).toEqual([[urlOf("memo")]]);
    await open("memoPart");
    await open("partThePageHoldsAllTextsOf");

    expect(added).toHaveBeenCalledTimes(1);
    added.mockRestore();
    expect(asked).not.toHaveBeenCalled();
    expect(shown("la", "memo.title")).toBe("memo la 1");
    expect(DictionaryAsset.holdsGroup("la", "user")).toBe(false);
  });

  test("a page's error texts are named for later as it loads, and a part's once it is open", async () => {
    const { urlOf, pageOf } = writeBuild("lm", "1", { failingPart: ["memo"] });
    const errors = { failingPart: ["/memo-errors.js"], otherPart: ["/other-errors.js"] };
    fs.appendFileSync(
      fileOf(urlOf("list")),
      `\nexport const later = ["/page-errors.js"];\nexport const lateErrors = ${JSON.stringify(errors)};`,
    );
    TranslatorState.get().activeLocale = "lm";
    await DictionaryAsset.load(pageOf("base"));
    expect(DictionaryAsset.takeLater()).toEqual(["/page-errors.js"]);

    await open("failingPart");

    expect(DictionaryAsset.takeLater()).toEqual(["/memo-errors.js"]);
  });

  test("a part that can show any text loads the whole page file, and the page keeps what it had", async () => {
    const { pageOf } = writeBuild("lb", "1", { anyPart: ["whole"] });
    TranslatorState.get().activeLocale = "lb";
    await DictionaryAsset.load(pageOf("base"));

    await open("anyPart");

    expect(DictionaryAsset.holdsEveryGroup("lb")).toBe(true);
    expect([shown("lb", "base.title"), shown("lb", "user.title")]).toEqual(["base lb 1", "user lb 1"]);
  });

  test("a locale or a build new to the page brings the texts of the parts already open", async () => {
    const late = { keptPart: ["user"] };
    TranslatorState.get().activeLocale = "lc";
    await DictionaryAsset.load(writeBuild("lc", "1", late).pageOf("base"));
    await open("keptPart");

    for (const [lang, build] of [
      ["ld", "1"],
      ["lc", "2"],
    ] as const) {
      await LateTexts.loadPage(writeBuild(lang, build, late).pageOf("base"));
      expect(shown(lang, "user.title")).toBe(`user ${lang} ${build}`);
    }
  });

  test("a tab whose build is gone gives its parts the texts of the build that took its place, asked for once", async () => {
    const old = writeBuild("lf", "1", { gonePart: ["memo"], otherPart: ["user"], laterPart: ["user"] });
    TranslatorState.get().activeLocale = "lf";
    await DictionaryAsset.load(old.pageOf("base"));
    old.drop("memo", "user");
    writeBuild("lf", "2", {}).writeCurrent();

    await Promise.all([open("gonePart"), open("otherPart")]);
    await open("laterPart");

    expect([shown("lf", "memo.title"), shown("lf", "user.title")]).toEqual(["memo lf 2", "user lf 2"]);
    expect(shown("lf", "base.title")).toBe("base lf 1");
    expect(asked.mock.calls).toEqual([[`${root}${currentTextsUrlOf("lf")}`, { cache: "no-store" }]]);
    expect(onLoaded).toHaveBeenCalledTimes(3);
  });

  test("once its build is back, a tab that took another's texts shows its own on the next page", async () => {
    const own = writeBuild("lj", "1", { rolledPart: ["memo"], backPart: ["user"] });
    TranslatorState.get().activeLocale = "lj";
    await DictionaryAsset.load(own.pageOf("base"));
    own.drop("memo");
    writeBuild("lj", "2", {}).writeCurrent();
    await open("rolledPart");
    expect([shown("lj", "memo.title"), shown("lj", "user.title")]).toEqual(["memo lj 2", "user lj 2"]);

    writeBuild("lj", "1", { rolledPart: ["memo"], backPart: ["user"] });
    await LateTexts.loadPage(own.pageOf("memo"));
    await open("backPart");

    expect([shown("lj", "memo.title"), shown("lj", "user.title")]).toEqual(["memo lj 1", "user lj 1"]);
  });

  test("a part waits while no text comes, asks once for however many open it, and goes on when they do", async () => {
    const { pageOf, writeCurrent } = writeBuild("lg", "1", { waitingPart: ["missing"] });
    TranslatorState.get().activeLocale = "lg";
    await DictionaryAsset.load(pageOf("base"));
    asked.mockImplementation(refused);
    const waits: number[] = [];
    const later = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => {
      if (ms === LateTexts.waitMs) return 0;
      waits.push(ms);
      if (waits.length === 7) {
        writeCurrent();
        asked.mockImplementation(served);
      }
      queueMicrotask(run);
      return 0;
    }) as unknown as typeof setTimeout);
    try {
      const opened = open("waitingPart");
      expect(open("waitingPart")).toBe(opened);
      await opened;
    } finally {
      later.mockRestore();
    }

    expect(waits).toEqual([500, 1_000, 2_000, 4_000, 8_000, 8_000, 8_000]);
    expect(shown("lg", "memo.title")).toBe("memo lg 1");
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  test("a request that never ends counts as one that failed, for a part's own files and for the newest build's", async () => {
    const { pageOf, writeCurrent } = writeBuild("lh", "1", { stuckPart: ["memo"] });
    writeCurrent();
    TranslatorState.get().activeLocale = "lh";
    await DictionaryAsset.load(pageOf("base"));
    const added = spyOn(DictionaryAsset, "add").mockReturnValue(new Promise(() => undefined));
    asked.mockImplementationOnce(() => new Promise(() => undefined));
    jest.useFakeTimers();
    try {
      const opened = open("stuckPart");
      const pass = async (ms: number, asks: number) => {
        jest.advanceTimersByTime(ms - 1);
        await turns();
        expect(added.mock.calls.length + asked.mock.calls.length).toBe(asks);
        jest.advanceTimersByTime(1);
        await turns();
      };
      await pass(LateTexts.waitMs, 1);
      await pass(LateTexts.waitMs, 2);
      await pass(LateTexts.againMs.first, 2);
      await pass(LateTexts.waitMs, 3);
      await opened;
      expect(shown("lh", "memo.title")).toBe("memo lh 1");
    } finally {
      jest.useRealTimers();
      added.mockRestore();
    }
  });

  test("a build that has no such address, asked twice, fails the part as its gone code would, and once does not", async () => {
    const { pageOf, writeCurrent } = writeBuild("lk", "1", { onceGonePart: ["missing"], gonePart2: ["missing"] });
    TranslatorState.get().activeLocale = "lk";
    await DictionaryAsset.load(pageOf("base"));
    scope.__AKAN_MOUNT__ = host;
    let tries = 0;
    const later = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => {
      //? Past these the part waits in vain: a loop that never ends would not let the test's own limit run.
      if (ms !== LateTexts.waitMs && tries++ < 5) queueMicrotask(run);
      return 0;
    }) as unknown as typeof setTimeout);
    try {
      const address = `https://example.test${host}${currentTextsUrlOf("lk")}`;
      await expect(open("gonePart2")).rejects.toThrow(`Failed to fetch dynamically imported module: ${address}`);
      asked.mockClear();
      asked.mockImplementationOnce(() => Promise.resolve(new Response("", { status: 404 })));
      writeCurrent();
      await open("onceGonePart");
    } finally {
      later.mockRestore();
    }

    expect(asked).toHaveBeenCalledTimes(2);
    expect(shown("lk", "memo.title")).toBe("memo lk 1");
  });

  test("a tab left open over two deploys may load itself anew once for each", async () => {
    TranslatorState.get().activeLocale = "l2";
    const later = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => {
      if (ms !== LateTexts.waitMs) queueMicrotask(run);
      return 0;
    }) as unknown as typeof setTimeout);
    const kept = new Map<string, string>();
    const session = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, to: string) => kept.set(key, to),
      },
    });
    Object.assign(window, { addEventListener: () => undefined, removeEventListener: () => undefined });
    const reloadFor = async (build: string) => {
      scope.__AKAN_MOUNT__ = root;
      await DictionaryAsset.load(writeBuild("l2", build, { [`tabPart${build}`]: ["missing"] }).pageOf("base"));
      scope.__AKAN_MOUNT__ = host;
      const key = await goneChunkKeyOf(await open(`tabPart${build}`)?.catch((error: unknown) => error));
      return !!key && claimChunkReload(key);
    };
    try {
      expect([await reloadFor("1"), await reloadFor("1"), await reloadFor("2"), await reloadFor("2")]).toEqual([
        true,
        false,
        true,
        false,
      ]);
    } finally {
      later.mockRestore();
      if (session) Object.defineProperty(globalThis, "sessionStorage", session);
      else Reflect.deleteProperty(globalThis, "sessionStorage");
    }
  });

  test("the same on a page that came from a reload, which asks the person instead of loading itself anew", async () => {
    TranslatorState.get().activeLocale = "lr";
    await DictionaryAsset.load(writeBuild("lr", "1", { reloadedPart: ["missing"] }).pageOf("base"));
    scope.__AKAN_MOUNT__ = host;
    let tries = 0;
    const later = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => {
      if (ms !== LateTexts.waitMs && tries++ < 5) queueMicrotask(run);
      return 0;
    }) as unknown as typeof setTimeout);
    Object.assign(window, { addEventListener: () => undefined });
    watchChunkFetches();
    const entries = spyOn(performance, "getEntriesByType").mockImplementation((() => [
      { type: "reload" },
    ]) as unknown as typeof performance.getEntriesByType);
    try {
      await expect(open("reloadedPart")).rejects.toThrow("Failed to fetch dynamically imported module");
    } finally {
      later.mockRestore();
      entries.mockRestore();
    }
  });

  test("a part whose texts failed on the way to a page is let through there, and the next page asks again", async () => {
    const late = { keptOpenPart: ["user"] };
    TranslatorState.get().activeLocale = "li";
    await DictionaryAsset.load(writeBuild("li", "1", late).pageOf("base"));
    await open("keptOpenPart");
    const next = writeBuild("li", "2", late);
    fs.renameSync(fileOf(next.urlOf("user")), fileOf("/away.js"));
    await LateTexts.loadPage(next.pageOf("base"));
    expect(DictionaryAsset.holdsGroup("li", "user")).toBe(false);
    fs.renameSync(fileOf("/away.js"), fileOf(next.urlOf("user")));
    await LateTexts.loadPage(next.pageOf("base"));
    expect(shown("li", "user.title")).toBe("user li 2");
  });
});
