import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Logger } from "akanjs/common";
import { TranslatorState } from "../client/translatorState";
import { CsrDictionary } from "./CsrDictionary";

const roots: string[] = [];
const fileOf = async (lang: string, title: string) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "akan-csr-dictionary-"));
  roots.push(root);
  const file = path.join(root, `${lang}.js`);
  const dictionary = JSON.stringify({ app: { title: { t: title } } });
  await writeFile(file, `export const lang = ${JSON.stringify(lang)};\nexport default ${dictionary};\n`);
  return file;
};
const titleOf = (lang: string) => TranslatorState.get().langDictionaryMap.get(lang)?.app?.title;

afterEach(async () => {
  const state = TranslatorState.get();
  for (const lang of ["xa", "xb", "xc"]) {
    state.langDictionaryMap.delete(lang);
    state.replacedByLang.delete(lang);
  }
  delete state.locales;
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
});
