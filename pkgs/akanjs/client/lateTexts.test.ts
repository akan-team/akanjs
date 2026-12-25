import { afterAll, afterEach, describe, expect, jest, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DictionaryAsset } from "./dictionaryAsset";
import { lateTextsGlobal, lateTextsUrlOf } from "./dictionaryTextGroup";
import * as LateTexts from "./lateTexts";
import { Translator } from "./translator";
import { TranslatorState } from "./translatorState";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "akan-late-texts-"));
const onLoaded = jest.fn();
LateTexts.install(onLoaded);
afterEach(() => {
  delete TranslatorState.get().activeLocale;
  onLoaded.mockClear();
});
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
  delete (globalThis as Record<string, unknown>)[lateTextsGlobal];
});

const open = (part: string) =>
  (globalThis as unknown as Record<string, (part: string) => Promise<void>>)[lateTextsGlobal]?.(part);

const writeBuild = (
  lang: string,
  build: string,
  late: (urlOf: (group: string) => string) => Record<string, unknown>,
) => {
  const table = path.join(root, `${lang}-groups-${build}.js`);
  const urlOf = (group: string) => path.join(root, `${lang}-${build}-${group}.js`);
  const head = `export const lang = ${JSON.stringify(lang)};\nexport const table = ${JSON.stringify(table)};\n`;
  const textsOf = (group: string) => ({ [group]: { title: { t: `${group} ${lang} ${build}` } } });
  for (const group of ["base", "memo", "user"])
    fs.writeFileSync(
      urlOf(group),
      `${head}export const groups = [${JSON.stringify(group)}];\nexport default ${JSON.stringify(textsOf(group))};`,
    );
  fs.writeFileSync(
    urlOf("whole"),
    `${head}export default ${JSON.stringify({ ...textsOf("base"), ...textsOf("memo"), ...textsOf("user") })};`,
  );
  fs.writeFileSync(table, `export const files = [];\nexport default {};`);
  for (const [part, files] of Object.entries(late(urlOf)))
    fs.writeFileSync(lateTextsUrlOf(table, part), `export default ${JSON.stringify(files)};`);
  return urlOf;
};
const shown = (lang: string, key: string) => Translator.translateByLocale(lang, key);

describe("LateTexts", () => {
  test("a part's texts are in once its import() may go on, and its page's own files hold none of them", async () => {
    const urlOf = writeBuild("la", "1", (url) => ({
      memoPart: [
        [url("base"), ["base"]],
        [url("memo"), ["memo"]],
      ],
    }));
    TranslatorState.get().activeLocale = "la";
    await DictionaryAsset.load(urlOf("base"));
    expect(DictionaryAsset.holdsGroup("la", "memo")).toBe(false);
    const added = spyOn(DictionaryAsset, "add");

    await open("memoPart");

    expect(added.mock.calls).toEqual([[urlOf("memo")]]);
    added.mockRestore();
    expect(shown("la", "memo.title")).toBe("memo la 1");
    expect(DictionaryAsset.holdsGroup("la", "user")).toBe(false);
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  test("a part that can show any text loads the whole page file, and the page keeps what it had", async () => {
    const urlOf = writeBuild("lb", "1", (url) => ({ anyPart: url("whole") }));
    TranslatorState.get().activeLocale = "lb";
    await DictionaryAsset.load(urlOf("base"));

    await open("anyPart");

    expect(DictionaryAsset.holdsEveryGroup("lb")).toBe(true);
    expect([shown("lb", "base.title"), shown("lb", "user.title")]).toEqual(["base lb 1", "user lb 1"]);
  });

  test("a locale or a build new to the page brings the texts of the parts already open", async () => {
    const files = (url: (group: string) => string) => ({ keptPart: [[url("user"), ["user"]]] });
    const first = writeBuild("lc", "1", files);
    TranslatorState.get().activeLocale = "lc";
    await DictionaryAsset.load(first("base"));
    await open("keptPart");

    for (const [lang, build] of [
      ["ld", "1"],
      ["lc", "2"],
    ] as const) {
      const urlOf = writeBuild(lang, build, files);
      await LateTexts.loadPage(urlOf("base"));
      expect(shown(lang, "user.title")).toBe(`user ${lang} ${build}`);
    }
  });

  test("a part with no list goes on, and one opened where the page holds every text asks for nothing", async () => {
    const urlOf = writeBuild("le", "1", () => ({}));
    TranslatorState.get().activeLocale = "le";
    await DictionaryAsset.load(urlOf("base"));
    await open("unknownPart");
    await DictionaryAsset.load(urlOf("whole"));
    const asked = [spyOn(DictionaryAsset, "load"), spyOn(DictionaryAsset, "add")];
    await open("otherPart");
    for (const ask of asked) {
      expect(ask).not.toHaveBeenCalled();
      ask.mockRestore();
    }
  });

  test("a text file that does not come lets the part through, and the next page asks for it again", async () => {
    const urlOf = writeBuild("lf", "1", (url) => ({ failingPart: [[url("missing"), ["memo"]]] }));
    TranslatorState.get().activeLocale = "lf";
    await DictionaryAsset.load(urlOf("base"));
    await open("failingPart");
    expect(DictionaryAsset.holdsGroup("lf", "memo")).toBe(false);

    fs.copyFileSync(urlOf("memo"), urlOf("missing"));
    const added = spyOn(DictionaryAsset, "add");
    await LateTexts.loadPage(urlOf("base"));
    expect(added.mock.calls.map(([url]) => url)).toContain(urlOf("missing"));
    added.mockRestore();
  });

  test("a request that never ends holds a part back for no longer than the wait", async () => {
    const urlOf = writeBuild("lg", "1", (url) => ({ stuckPart: [[url("memo"), ["memo"]]] }));
    TranslatorState.get().activeLocale = "lg";
    await DictionaryAsset.load(urlOf("base"));
    const added = spyOn(DictionaryAsset, "add").mockReturnValue(new Promise(() => undefined));
    jest.useFakeTimers();
    try {
      const opened = open("stuckPart");
      let isOpen = false;
      void opened?.then(() => (isOpen = true));
      jest.advanceTimersByTime(LateTexts.waitMs - 1);
      await Promise.resolve();
      expect(isOpen).toBe(false);
      jest.advanceTimersByTime(1);
      await opened;
      expect(isOpen).toBe(true);
    } finally {
      jest.useRealTimers();
      added.mockRestore();
    }
  });
});
