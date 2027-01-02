import { afterEach, describe, expect, jest, spyOn, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Logger } from "akanjs/common";
import { DictionaryAsset } from "../client/dictionaryAsset";
import { Translator } from "../client/translator";
import { TranslatorState } from "../client/translatorState";
import { until } from "../test/until";
import { CsrDictionary, restMs } from "./CsrDictionary";

const roots: string[] = [];
const fileOf = async (lang: string, title: string) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "akan-csr-dictionary-"));
  roots.push(root);
  const file = path.join(root, `${lang}.js`);
  const dictionary = JSON.stringify({ app: { title: { t: title } } });
  await writeFile(file, `export const lang = ${JSON.stringify(lang)};\nexport default ${dictionary};\n`);
  return file;
};
const appOf = async (lang: string, described: Record<string, string>) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "akan-csr-dictionary-"));
  roots.push(root);
  const write = async (name: string, lines: string[]) => {
    const file = path.join(root, name);
    await writeFile(file, [`export const lang = ${JSON.stringify(lang)};`, ...lines].join("\n"));
    return file;
  };
  const parts: Record<string, string> = {};
  for (const [module, desc] of Object.entries(described))
    parts[`${module}#desc`] = await write(`${module}.js`, [
      `(globalThis.__xReads ??= []).push("${lang} ${module}");`,
      `export default ${JSON.stringify({ [module]: { name: { desc: { t: desc } } } })};`,
    ]);
  const labels = Object.fromEntries(
    Object.keys(described).map((module) => [module, { name: { t: `${module} name` } }]),
  );
  const page = await write("page.js", [
    `export const parts = ${JSON.stringify(parts)};`,
    `export default ${JSON.stringify(labels)};`,
  ]);
  return { page, parts };
};
const scope = globalThis as {
  __xReads?: string[];
  __xHeld?: Promise<void>;
  __AKAN_LATE_TEXTS__?: (groups: string) => Promise<void>;
  __AKAN_START_TEXTS__?: string;
};
const textOf = (lang: string, key: string) => Translator.translateByLocale(lang, key);
const titleOf = (lang: string) => TranslatorState.get().langDictionaryMap.get(lang)?.app?.title;

afterEach(async () => {
  const state = TranslatorState.get();
  for (const lang of ["xa", "xb", "xc"]) {
    state.langDictionaryMap.delete(lang);
    state.replacedByLang.delete(lang);
  }
  delete state.locales;
  delete state.groups;
  delete scope.__xReads;
  delete scope.__xHeld;
  delete scope.__AKAN_LATE_TEXTS__;
  delete scope.__AKAN_START_TEXTS__;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("CsrDictionary", () => {
  test("reads a locale's file once, and has nothing pending for a locale that is in or that no file holds", async () => {
    CsrDictionary.install({ xa: await fileOf("xa", "Title"), xb: await fileOf("xb", "제목") });

    const first = CsrDictionary.pending("xa");
    expect(CsrDictionary.pending("xa")).toBe(first);
    expect(await first).toBe(true);
    expect(titleOf("xa")).toEqual({ t: "Title" });
    expect(titleOf("xb")).toBeUndefined();
    expect(CsrDictionary.pending("xa")).toBeNull();
    expect(CsrDictionary.pending("xc")).toBeNull();
  });

  test("is what the translator's locale slot asks, so the router waits on it", async () => {
    CsrDictionary.install({ xb: await fileOf("xb", "제목") });

    expect(await TranslatorState.get().locales?.pending("xb")).toBe(true);
    expect(titleOf("xb")).toEqual({ t: "제목" });
  });

  test("settles false on a file that fails to load, and tries it again at the next ask", async () => {
    const logged = spyOn(Logger, "error").mockImplementation(() => undefined);
    const file = await fileOf("xa", "Title");
    await rm(file);
    CsrDictionary.install({ xa: file });

    expect(await CsrDictionary.pending("xa")).toBe(false);
    expect(logged.mock.calls.map(([message]) => String(message))).toEqual([
      expect.stringContaining('the "xa" dictionary failed to load'),
    ]);
    await writeFile(file, 'export const lang = "xa";\nexport default {"app":{"title":{"t":"Title"}}};\n');
    expect(await CsrDictionary.pending("xa")).toBe(true);
    expect(titleOf("xa")).toEqual({ t: "Title" });
    logged.mockRestore();
  });

  test("gives a page the descriptions it can show before it draws, and reads no other module's", async () => {
    CsrDictionary.install({ xa: (await appOf("xa", { user: "Who signs in", memo: "A note" })).page });
    const start = CsrDictionary.pending("xa");
    await scope.__AKAN_LATE_TEXTS__?.("user#desc,nothing#desc");

    expect(textOf("xa", "user.name.desc")).toBe("Who signs in");
    expect(textOf("xa", "user.name")).toBe("user name");
    expect(scope.__xReads).toEqual(["xa user"]);
    expect(await start).toBe(true);
    await scope.__AKAN_LATE_TEXTS__?.("user#desc");
    await scope.__AKAN_LATE_TEXTS__?.("*#desc");
    expect(textOf("xa", "memo.name.desc")).toBe("A note");
    expect(scope.__xReads).toEqual(["xa user", "xa memo"]);
  });

  test("has the first draw wait for the descriptions the build's entry names", async () => {
    scope.__AKAN_START_TEXTS__ = "memo#desc";
    CsrDictionary.install({ xa: (await appOf("xa", { user: "Who signs in", memo: "A note" })).page });

    expect(await CsrDictionary.pending("xa")).toBe(true);
    expect(textOf("xa", "memo.name.desc")).toBe("A note");
    expect(scope.__xReads).toEqual(["xa memo"]);
    expect(CsrDictionary.pending("xa")).toBeNull();
  });

  test("has a turn to another language wait for the descriptions the open pages can show", async () => {
    const [en, ko] = [await appOf("xa", { user: "Who signs in" }), await appOf("xb", { user: "로그인하는 사람" })];
    CsrDictionary.install({ xa: en.page, xb: ko.page });
    await CsrDictionary.pending("xa");
    await scope.__AKAN_LATE_TEXTS__?.("user#desc");
    expect(scope.__xReads).toEqual(["xa user"]);

    expect(await TranslatorState.get().locales?.pending("xb")).toBe(true);
    expect(textOf("xb", "user.name.desc")).toBe("로그인하는 사람");
    expect(TranslatorState.get().locales?.pending("xa")).toBeNull();
  });

  test("opens a page in the language on screen while the file of another one is on its way", async () => {
    const [en, ko] = [await appOf("xa", { user: "Who signs in" }), await appOf("xb", { user: "로그인하는 사람" })];
    await writeFile(ko.page, `await globalThis.__xHeld;\n${await Bun.file(ko.page).text()}`);
    const held = Promise.withResolvers<void>();
    scope.__xHeld = held.promise;
    CsrDictionary.install({ xa: en.page, xb: ko.page });
    await CsrDictionary.pending("xa");
    const turn = CsrDictionary.pending("xb");

    await scope.__AKAN_LATE_TEXTS__?.("user#desc");
    expect(textOf("xa", "user.name.desc")).toBe("Who signs in");
    held.resolve();
    expect(await turn).toBe(true);
    expect(textOf("xb", "user.name.desc")).toBe("로그인하는 사람");
  });

  test("draws a page whose descriptions never come without them, and again once they do", async () => {
    let redrawn = 0;
    const { page, parts } = await appOf("xa", { user: "Who signs in", memo: "A note" });
    const file = parts["user#desc"] ?? "";
    await writeFile(file, `await globalThis.__xHeld;\n${await Bun.file(file).text()}`);
    const held = Promise.withResolvers<void>();
    scope.__xHeld = held.promise;
    CsrDictionary.install({ xa: page }, () => redrawn++);
    await CsrDictionary.pending("xa");
    jest.useFakeTimers();
    const opened = scope.__AKAN_LATE_TEXTS__?.("user#desc");
    await scope.__AKAN_LATE_TEXTS__?.("memo#desc");
    expect(textOf("xa", "memo.name.desc")).toBe("A note");
    jest.advanceTimersByTime(10_000);
    jest.useRealTimers();
    await opened;

    expect(textOf("xa", "user.name.desc")).toBe("");
    held.resolve();
    await until(() => redrawn > 0);
    expect(textOf("xa", "user.name.desc")).toBe("Who signs in");
  });

  test("reads the other descriptions once the first page has had its time, so a key that comes as data finds its text", async () => {
    let redrawn = 0;
    const { page } = await appOf("xa", { user: "Who signs in", memo: "A note" });
    CsrDictionary.install({ xa: page }, () => redrawn++);
    jest.useFakeTimers();
    await CsrDictionary.pending("xa");
    jest.advanceTimersByTime(restMs - 1);
    expect(scope.__xReads).toBeUndefined();
    jest.advanceTimersByTime(1);
    jest.useRealTimers();
    //? Read off the dictionary itself: `ready` would ask for the files.
    const held = () => JSON.stringify(TranslatorState.get().langDictionaryMap.get("xa"));
    await until(() => ["Who signs in", "A note"].every((text) => held().includes(text)));

    expect(textOf("xa", "memo.name.desc")).toBe("A note");
    expect(textOf("xa", "user.name.desc")).toBe("Who signs in");
    expect(redrawn).toBe(0);
  });

  test("draws the page again, once, where a key that came as data names a description no page waited for", async () => {
    let redrawn = 0;
    CsrDictionary.install({ xa: (await appOf("xa", { user: "Who signs in", memo: "A note" })).page }, () => redrawn++);
    await CsrDictionary.pending("xa");

    expect([textOf("xa", "user.name.desc"), textOf("xa", "user.name.desc"), textOf("xa", "memo.name.desc")]).toEqual([
      "",
      "",
      "",
    ]);
    await until(() => redrawn > 0);
    expect(redrawn).toBe(1);
    expect([textOf("xa", "user.name.desc"), textOf("xa", "memo.name.desc")]).toEqual(["Who signs in", "A note"]);
  });

  test("shows a key no dictionary holds as it is, and asks for nothing", async () => {
    let redrawn = 0;
    CsrDictionary.install({ xa: (await appOf("xa", { user: "Who signs in" })).page }, () => redrawn++);
    await CsrDictionary.pending("xa");

    for (const key of ["ghost.name.desc", "user.gone", "ghost.error.gone"]) {
      expect(textOf("xa", key)).toBe(key);
      expect(Translator.ready("xa", key)).toBeNull();
    }
    expect(scope.__xReads).toBeUndefined();
    await CsrDictionary.pending("xa");
    await scope.__AKAN_LATE_TEXTS__?.("user#desc");
    expect(textOf("xa", "user.gone.desc")).toBe("user.gone.desc");
    expect(redrawn).toBe(0);
  });

  test("a toast waits for its description", async () => {
    CsrDictionary.install({ xa: (await appOf("xa", { user: "Who signs in" })).page });
    await CsrDictionary.pending("xa");

    expect(await Translator.ready("xa", "user.name.desc")).toBe(true);
    expect(textOf("xa", "user.name.desc")).toBe("Who signs in");
    expect(Translator.ready("xa", "user.name.desc")).toBeNull();
  });

  test("leaves a description out where its file does not come, and tries again on the next page", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => undefined);
    let redrawn = 0;
    const { page, parts } = await appOf("xa", { user: "Who signs in" });
    const file = parts["user#desc"] ?? "";
    const source = await Bun.file(file).text();
    await rm(file);
    CsrDictionary.install({ xa: page }, () => redrawn++);
    await CsrDictionary.pending("xa");
    await scope.__AKAN_LATE_TEXTS__?.("user#desc");

    expect(textOf("xa", "user.name.desc")).toBe("");
    expect(logged).toHaveBeenCalledTimes(1);
    await writeFile(file, source);
    expect(textOf("xa", "user.name.desc")).toBe("");
    DictionaryAsset.moved();
    expect(textOf("xa", "user.name.desc")).toBe("");
    await until(() => redrawn > 0);
    expect(textOf("xa", "user.name.desc")).toBe("Who signs in");
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});
