import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DictionaryAsset } from "./dictionaryAsset";
import { DictionaryGroups } from "./dictionaryGroups";
import { dictionaryTextGroupOf } from "./dictionaryTextGroup";
import { Translator } from "./translator";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "akan-dictionary-kinds-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
DictionaryGroups.install();

const scope = globalThis as { window?: unknown };
let reports: ReturnType<typeof spyOn>;
beforeEach(() => {
  scope.window = globalThis;
  reports = spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  delete scope.window;
  reports.mockRestore();
});

const filesOf: Record<string, object> = {
  page: { base: { error: { requestFailed: { t: "Request failed" } } }, memo: { title: { t: "Title" } } },
  "memo#error": { memo: { error: { notFound: { t: "No memo {id}" } } } },
  "memo#desc": { memo: { title: { desc: { t: "What the memo is called" } } } },
};
const writeBuild = (
  lang: string,
  tableOf: Record<string, number> = { base: 0, memo: 0, "memo#error": 1, "memo#desc": 2 },
) => {
  const table = path.join(root, `${lang}-groups.js`);
  const files = Object.entries(filesOf).map(([name, texts], idx) => {
    const file = path.join(root, `${lang}-${idx}.js`);
    const groups = name === "page" ? ["base", "memo"] : [name];
    const later = name === "page" ? `export const later = [${JSON.stringify(path.join(root, `${lang}-1.js`))}];` : "";
    fs.writeFileSync(
      file,
      `export const lang = ${JSON.stringify(lang)}; export const table = ${JSON.stringify(table)}; ${later}
export const groups = ${JSON.stringify(groups)}; export default ${JSON.stringify(texts)};`,
    );
    return file;
  });
  fs.writeFileSync(table, `export const files = ${JSON.stringify(files)}; export default ${JSON.stringify(tableOf)};`);
  return files as [string, string, string];
};
const drawnTwice = async (lang: string, key: string) => {
  let redraws = 0;
  DictionaryGroups.install(() => redraws++);
  const first = Translator.translateByLocale(lang, key);
  await DictionaryGroups.pending(lang, key);
  await Promise.resolve();
  DictionaryGroups.install(() => undefined);
  return { first, redraws, second: Translator.translateByLocale(lang, key) };
};

describe("dictionaryTextGroupOf", () => {
  test("cuts a module's errors and descriptions from its labels, and leaves what a page must always have", () => {
    const groups: Record<string, string> = {
      "memo.title": "memo",
      "memo.title.desc": "memo#desc",
      "memo.error.notFound": "memo#error",
      "memo.error.title.desc": "memo#error",
      "memo.desc": "memo",
      "memo.error": "memo",
      "memo.query.byTag.desc": "memo#desc",
      "memo.signal.createMemo.desc": "memo",
      "base.error.requestFailed": "base",
      memo: "",
      "Hello. A sentence. With a desc": "Hello",
    };
    for (const [key, group] of Object.entries(groups)) expect(dictionaryTextGroupOf(key), key).toBe(group);
  });
});

describe("a module's errors and descriptions loaded apart from its labels", () => {
  test("a text on its way is blank, never its key, and the page is drawn again once it is in", async () => {
    const [page] = writeBuild("ka");
    await DictionaryAsset.load(page);

    expect(await drawnTwice("ka", "memo.error.notFound")).toEqual({ first: "", redraws: 1, second: "No memo {id}" });
    expect(await drawnTwice("ka", "memo.title.desc")).toEqual({
      first: "",
      redraws: 1,
      second: "What the memo is called",
    });
    expect(Translator.translateByLocale("ka", "memo.title")).toBe("Title");
  });

  test("a key no dictionary holds shows itself once that is known, as one of a loaded module always did", async () => {
    const [page] = writeBuild("kb");
    await DictionaryAsset.load(page);

    expect(await drawnTwice("kb", "memo.error.unwritten")).toEqual({
      first: "",
      redraws: 1,
      second: "memo.error.unwritten",
    });
    expect(await drawnTwice("kb", "memo.error.unwritten")).toMatchObject({ redraws: 0 });
  });

  test("an error whose file is gone after a deploy says the request failed, and a description stays blank", async () => {
    const [page, errors, descriptions] = writeBuild("kc");
    await DictionaryAsset.load(page);
    fs.rmSync(errors);
    fs.rmSync(descriptions);

    expect(await drawnTwice("kc", "memo.error.notFound")).toEqual({ first: "", redraws: 1, second: "Request failed" });
    expect(await drawnTwice("kc", "memo.title.desc")).toEqual({ first: "", redraws: 1, second: "" });
    await DictionaryAsset.load(page);
    expect(await drawnTwice("kc", "memo.error.notFound")).toEqual({
      first: "Request failed",
      redraws: 0,
      second: "Request failed",
    });
  });

  test("the errors loaded once the page is idle outlast the build that served them", async () => {
    const [page, errors] = writeBuild("kd");
    DictionaryAsset.takeLater();
    await DictionaryAsset.load(page);
    const later = DictionaryAsset.takeLater();
    expect(later).toEqual([errors]);
    expect(DictionaryAsset.takeLater()).toEqual([]);
    await Promise.all(later.map((url) => DictionaryAsset.add(url)));
    fs.rmSync(errors);

    expect(Translator.ready("kd", "memo.error.notFound")).toBeNull();
    expect(Translator.translateByLocale("kd", "memo.error.notFound", { id: "m1" })).toBe("No memo m1");
  });

  test("each of two locales in one session gets its own", async () => {
    const [english] = writeBuild("ke");
    const [korean] = writeBuild("kf");
    await DictionaryAsset.load(english);
    await DictionaryAsset.load(korean);
    expect(DictionaryAsset.takeLater()).toHaveLength(2);

    expect(await Translator.ready("ke", "memo.error.notFound")).toBe(true);
    expect(Translator.ready("ke", "memo.error.notFound")).toBeNull();
    expect(Translator.ready("kf", "memo.error.notFound")).toBeInstanceOf(Promise);
  });

  test("a table that knows modules only, from a server not yet deployed, answers with the module's file", async () => {
    const [page] = writeBuild("kg", { base: 0, memo: 1 });
    await DictionaryAsset.load(page);

    expect(await Translator.ready("kg", "memo.error.notFound")).toBe(true);
    expect(Translator.translateByLocale("kg", "memo.error.notFound", { id: "m1" })).toBe("No memo m1");
  });
});
