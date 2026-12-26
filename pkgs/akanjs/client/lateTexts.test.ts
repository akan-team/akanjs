import { afterAll, afterEach, beforeEach, describe, expect, jest, type Mock, spyOn, test } from "bun:test";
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
const page = {
  window: Object.assign(new EventTarget(), { location: new URL("https://example.test/memo") }),
  navigator: { onLine: true },
};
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
//? The longest wait before each try, so a test counts the seconds; a page takes one between that and its half.
const spread = spyOn(Math, "random").mockReturnValue(1);
const isLimit = (ms: number) => ms >= LateTexts.waitMs;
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
  spread.mockRestore();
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
    expect(asked.mock.calls).toEqual([
      [`${root}${currentTextsUrlOf("lf")}`, { cache: "no-store", signal: expect.any(AbortSignal) }],
    ]);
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

  test("a part waits while no text comes, asks once for however many open it, and not at every tab's moment", async () => {
    const { pageOf, writeCurrent } = writeBuild("lg", "1", { waitingPart: ["missing"] });
    TranslatorState.get().activeLocale = "lg";
    await DictionaryAsset.load(pageOf("base"));
    asked.mockImplementation(refused);
    spread.mockReturnValueOnce(0).mockReturnValueOnce(0.5);
    const waits: number[] = [];
    const later = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => {
      if (isLimit(ms)) return 0;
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

    expect(waits).toEqual([250, 750, 2_000, 4_000, 8_000, 8_000, 8_000]);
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
      await pass(LateTexts.waitMs, 2);
      await pass(LateTexts.silentMs.first - 2 * LateTexts.waitMs - LateTexts.againMs.first, 2);
      await pass(2 * LateTexts.againMs.first, 2);
      await pass(LateTexts.waitMs, 2);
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
      if (!isLimit(ms) && tries++ < 5) queueMicrotask(run);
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
      if (!isLimit(ms)) queueMicrotask(run);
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
      if (!isLimit(ms) && tries++ < 5) queueMicrotask(run);
      return 0;
    }) as unknown as typeof setTimeout);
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

  describe("a server slow with the newest texts", () => {
    const texts = new TextEncoder().encode(JSON.stringify({ memo: { title: { t: "늦은 메모" } } }));
    //? Asks for them alone, half a second at a time: `ask` answers each request, by the second it came at.
    const openLate = async (
      lang: string,
      ask: (body: ReadableStreamDefaultController<Uint8Array>) => Promise<void>,
    ) => {
      TranslatorState.get().activeLocale = lang;
      await DictionaryAsset.load(writeBuild(lang, "1", { [`${lang}Part`]: ["missing"] }).pageOf("base"));
      const line = { now: 0, asks: [] as number[], open: 0, most: 0, took: null as number | null };
      asked.mockImplementation((_url, init) => {
        line.asks.push(line.now);
        line.most = Math.max(line.most, ++line.open);
        return new Promise<Response>((resolve, reject) => {
          let body: ReadableStreamDefaultController<Uint8Array> | undefined;
          init?.signal?.addEventListener("abort", () => {
            line.open--;
            reject(new DOMException("aborted", "AbortError"));
          });
          const stream = new ReadableStream<Uint8Array>({ start: (opened) => void (body = opened) });
          if (body) void ask(body).then(() => resolve(new Response(stream)));
        });
      });
      jest.useFakeTimers();
      void open(`${lang}Part`)?.then(() => (line.took = line.now));
      await turns();
      return {
        line,
        pass: async (seconds: number) => {
          for (const end = line.now + seconds; line.now < end;) {
            line.now += 0.5;
            jest.advanceTimersByTime(500);
            await turns();
          }
        },
      };
    };
    const after = (seconds: number) => new Promise<void>((resolve) => setTimeout(resolve, seconds * 1_000));
    const send = (body: ReadableStreamDefaultController<Uint8Array>) => {
      body.enqueue(texts);
      body.close();
    };
    let gone: Mock<typeof DictionaryAsset.addPart>;
    beforeEach(() => {
      gone = spyOn(DictionaryAsset, "addPart").mockRejectedValue(new Error("gone"));
    });
    afterEach(() => {
      jest.useRealTimers();
      gone.mockRestore();
    });

    test("a cold server is waited for over the one request, whether its answer or only its texts come late", async () => {
      const { line, pass } = await openLate("sa", async (body) => {
        await after(12);
        send(body);
      });
      await pass(12);
      expect(line).toMatchObject({ asks: [0], took: 12 });
      expect(shown("sa", "memo.title")).toBe("늦은 메모");
      jest.useRealTimers();

      const late = await openLate("sb", (body) => Promise.resolve(void after(12).then(() => send(body))));
      await late.pass(12);
      expect(late.line).toMatchObject({ asks: [0], took: 12 });
    });

    test("one that is silent for longer is asked once more and given longer", async () => {
      const { line, pass } = await openLate("sc", async (body) => {
        await after(45);
        send(body);
      });
      await pass(80);
      expect(line).toMatchObject({ asks: [0, 32], most: 1, took: 77 });
    });

    test("one that hangs costs a tab one request at a time, ended after 30 and 60 seconds, the same for the next build", async () => {
      let isHanging = true;
      const answer = async (body: ReadableStreamDefaultController<Uint8Array>) => {
        if (isHanging) await new Promise(() => undefined);
        send(body);
      };
      const { line, pass } = await openLate("sd", answer);
      await pass(167.5);
      isHanging = false;
      await pass(0.5);
      expect(line).toMatchObject({ asks: [0, 32, 100, 168], most: 1, took: 168 });
      jest.useRealTimers();

      isHanging = true;
      const next = await openLate("se", answer);
      await next.pass(32);
      expect(next.line.asks).toEqual([0, 32]);
      isHanging = false;
      await next.pass(68);
      expect(next.line.took).toBe(100);
    });

    test("a line that breaks off between two pieces is given up sooner", async () => {
      let isBroken = true;
      const { line, pass } = await openLate("sf", async (body) => {
        if (isBroken) body.enqueue(texts.slice(0, 5));
        else send(body);
        isBroken = false;
      });
      await pass(11);
      expect(line).toMatchObject({ asks: [0, 10.5], took: 10.5 });
    });

    test("a try that waits is made at once when the browser's line is back", async () => {
      let isCut = true;
      const { line, pass } = await openLate("sg", async (body) => {
        if (isCut) body.error(new TypeError("network"));
        else send(body);
      });
      await pass(1);
      isCut = false;
      expect(line).toMatchObject({ asks: [0, 0.5], took: null });
      window.dispatchEvent(new Event("online"));
      await turns();
      expect(line).toMatchObject({ asks: [0, 0.5, 1], took: 1 });
    });
  });

  test("a part's own files that hang are not asked for again while they do", async () => {
    const { pageOf } = writeBuild("lx", "1", { hungPart: ["memo"] });
    TranslatorState.get().activeLocale = "lx";
    await DictionaryAsset.load(pageOf("base"));
    const own = Promise.withResolvers<void>();
    const added = spyOn(DictionaryAsset, "addPart").mockReturnValue(own.promise);
    asked.mockImplementation(refused);
    jest.useFakeTimers();
    try {
      const opened = open("hungPart");
      for (const wait of [500, 1_000, 2_000])
        for (const ms of [LateTexts.waitMs, wait]) {
          await turns();
          jest.advanceTimersByTime(ms);
        }
      await turns();
      expect([added.mock.calls.length, asked.mock.calls.length]).toEqual([1, 3]);
      own.resolve();
      await opened;
    } finally {
      jest.useRealTimers();
      added.mockRestore();
    }
  });

  test("a slow line that still brings the newest texts is waited for by every try, over the one request", async () => {
    const { pageOf } = writeBuild("lw", "1", { slowPart: ["missing"] });
    TranslatorState.get().activeLocale = "lw";
    await DictionaryAsset.load(pageOf("base"));
    const gone = spyOn(DictionaryAsset, "addPart").mockRejectedValue(new Error("gone"));
    let line: ReadableStreamDefaultController<Uint8Array> | undefined;
    const signals: (AbortSignal | null | undefined)[] = [];
    asked.mockImplementation((_url, init) => {
      signals.push(init?.signal);
      return Promise.resolve(new Response(new ReadableStream<Uint8Array>({ start: (opened) => void (line = opened) })));
    });
    const texts = new TextEncoder().encode(JSON.stringify({ memo: { title: { t: "천천히" } } }));
    jest.useFakeTimers();
    try {
      const opened = open("slowPart");
      await turns();
      for (const byte of texts) {
        jest.advanceTimersByTime(LateTexts.silentMs.between - 1_000);
        line?.enqueue(new Uint8Array([byte]));
        await turns();
      }
      line?.close();
      await turns();
      jest.useRealTimers();
      expect(signals).toHaveLength(1);
      await opened;
      expect(shown("lw", "memo.title")).toBe("천천히");
    } finally {
      jest.useRealTimers();
      gone.mockRestore();
    }
  });

  describe("on the way to a page of a newer build", () => {
    //? A file that is asked for and does not come until `arrive`, as from a server that hangs on it.
    const held = (url: string) => {
      const gate = Promise.withResolvers<void>();
      const askedFor = Promise.withResolvers<void>();
      const name = `__AKAN_HELD_${Bun.hash(url)}`;
      Object.assign(globalThis, { [name]: { gate: gate.promise, ask: askedFor.resolve } });
      const file = fileOf(url);
      fs.writeFileSync(file, `${name}.ask();\nawait ${name}.gate;\n${fs.readFileSync(file, "utf8")}`);
      return { arrive: gate.resolve, asked: askedFor.promise };
    };
    const openOn = async (lang: string, late: Record<string, string[]>) => {
      TranslatorState.get().activeLocale = lang;
      await DictionaryAsset.load(writeBuild(lang, "1", late).pageOf("base"));
      for (const part of Object.keys(late)) await open(part);
      return writeBuild(lang, "2", late);
    };
    const titles = (lang: string) => ["base", "user"].map((group) => shown(lang, `${group}.title`));
    const limits: (() => void)[] = [];
    const withLimits = async (run: () => Promise<void>) => {
      limits.length = 0;
      const timers = spyOn(globalThis, "setTimeout").mockImplementation(((
        pass: (value?: unknown) => void,
        ms: number,
        value?: unknown,
      ) => {
        if (ms === LateTexts.waitMs) limits.push(() => pass(value));
        return 0;
      }) as unknown as typeof setTimeout);
      try {
        await run();
      } finally {
        timers.mockRestore();
      }
    };
    const passLimit = async () => {
      for (const pass of limits.splice(0)) pass();
      await turns();
    };

    test("the screen keeps its texts until those of the parts open on it are in, then takes all at once", async () => {
      const next = await openOn("na", { shownPart: ["user"] });
      const user = held(next.urlOf("user"));

      const sights = new Set<string>();
      const loading = LateTexts.loadPage(next.pageOf("base"));
      await user.asked;
      expect(titles("na")).toEqual(["base na 1", "user na 1"]);
      user.arrive();
      for (let turn = 0; turn < 100 && sights.size < 2; turn++, await Bun.sleep(1))
        for (let draw = 0; draw < 200; draw++, await Promise.resolve()) sights.add(titles("na").join(", "));
      await loading;

      expect([...sights]).toEqual(["base na 1, user na 1", "base na 2, user na 2"]);
    });

    test("a move left for another page puts nothing in under that one", async () => {
      const late = { leftPart: ["user"] };
      const next = await openOn("nf", late);
      const user = held(next.urlOf("user"));
      let isLeft = false;

      const left = LateTexts.loadPage(next.pageOf("base"), () => !isLeft);
      await user.asked;
      isLeft = true;
      await LateTexts.loadPage(writeBuild("nf", "1", late).pageOf("memo"));
      user.arrive();
      await left;

      expect([...titles("nf"), shown("nf", "memo.title")]).toEqual(["base nf 1", "user nf 1", "memo nf 1"]);
    });

    test("a page asks for no newest texts where it holds them, nor for a part's where its own file holds every one", async () => {
      const late = { filledPart: ["user"] };
      TranslatorState.get().activeLocale = "ng";
      const own = writeBuild("ng", "1", late);
      await DictionaryAsset.load(own.pageOf("base"));
      own.drop("user");
      writeBuild("ng", "2", late).writeCurrent();
      await open("filledPart");
      expect(asked).toHaveBeenCalledTimes(1);
      await LateTexts.loadPage(own.pageOf("memo"));
      expect(asked).toHaveBeenCalledTimes(1);

      const next = writeBuild("ng", "3", late);
      next.drop("user");
      await LateTexts.loadPage(`${next.urlOf("whole")},${next.urlOf("list")}`);
      expect(asked).toHaveBeenCalledTimes(1);
      expect(titles("ng")).toEqual(["base ng 3", "user ng 3"]);
    });

    test("the page waits no longer than for a part, and texts that come later still go in", async () => {
      const next = await openOn("nb", { hangingPart: ["user"] });
      const user = held(next.urlOf("user"));
      asked.mockImplementation(() => new Promise(() => undefined));

      await withLimits(async () => {
        const loading = LateTexts.loadPage(next.pageOf("base"));
        await user.asked;
        for (const waits of [1, 2]) {
          expect(limits.length).toBeGreaterThan(0);
          expect([waits, ...titles("nb")]).toEqual([waits, "base nb 1", "user nb 1"]);
          await passLimit();
        }
        await loading;
      });
      expect(shown("nb", "base.title")).toBe("base nb 2");
      expect(DictionaryAsset.holdsGroup("nb", "user")).toBe(false);

      user.arrive();
      for (let turn = 0; turn < 100 && !DictionaryAsset.holdsGroup("nb", "user"); turn++) await Bun.sleep(5);
      expect(titles("nb")).toEqual(["base nb 2", "user nb 2"]);
    });

    test("a part whose own file is gone there takes the newest build's texts with the page", async () => {
      const next = await openOn("nc", { lostPart: ["user"], keptPart3: ["memo"] });
      next.drop("user");
      const answer = Promise.withResolvers<Response>();
      const isAsked = Promise.withResolvers<void>();
      asked.mockImplementation(() => {
        isAsked.resolve();
        return answer.promise;
      });

      const loading = LateTexts.loadPage(next.pageOf("base"));
      await isAsked.promise;
      expect([...titles("nc"), shown("nc", "memo.title")]).toEqual(["base nc 1", "user nc 1", "memo nc 1"]);
      answer.resolve(Response.json({ user: { title: { t: "user nc 3" } }, memo: { title: { t: "memo nc 3" } } }));
      await loading;

      expect([...titles("nc"), shown("nc", "memo.title")]).toEqual(["base nc 2", "user nc 3", "memo nc 2"]);
    });

    test("a page whose own file does not come leaves the screen the texts it has", async () => {
      const next = await openOn("nd", { stayingPart: ["user"] });
      next.drop("memo");

      await expect(LateTexts.loadPage(`${next.pageOf("base")},${next.urlOf("memo")}`)).rejects.toThrow();

      expect(titles("nd")).toEqual(["base nd 1", "user nd 1"]);
    });

    test("a part opened during the wait shows its texts on both pages", async () => {
      const late = { waitedPart: ["user"], openedMeanwhile: ["memo"] };
      TranslatorState.get().activeLocale = "ne";
      await DictionaryAsset.load(writeBuild("ne", "1", late).pageOf("base"));
      await open("waitedPart");
      const next = writeBuild("ne", "2", late);
      const user = held(next.urlOf("user"));

      const loading = LateTexts.loadPage(next.pageOf("base"));
      await user.asked;
      await open("openedMeanwhile");
      expect(shown("ne", "memo.title")).toBe("memo ne 1");
      user.arrive();
      await loading;
      for (let turn = 0; turn < 100 && !DictionaryAsset.holdsGroup("ne", "memo"); turn++) await Bun.sleep(5);

      expect([...titles("ne"), shown("ne", "memo.title")]).toEqual(["base ne 2", "user ne 2", "memo ne 2"]);
    });
  });
});
