import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import path from "node:path";
import type { AppExecutor } from "../executors/appExecutor";
import { demoFiles, evaluate, writeWorkspace } from "../executors/clientRuntime.fixture";
import { tempDirs, writeText } from "../test/testHelpers";
import { DictionaryTexts } from "./dictionaryTexts";
import { LocaleFiles } from "./localeFiles";

const tempRoot = tempDirs("akan-locale-files-");

describe("LocaleFiles", () => {
  const appWith = async (files: Record<string, string>) => {
    const root = await tempRoot();
    for (const [name, source] of Object.entries(files)) await writeText(path.join(root, "lib/__locale", name), source);
    return root;
  };
  const refusalOf = async (files: Record<string, string>) =>
    await LocaleFiles.read(await appWith(files), ["en", "ja"]).then(
      () => null,
      (error: Error) => error.message.split("\n"),
    );

  test("reads one file for each language, and nothing where the folder is missing", async () => {
    expect(await LocaleFiles.read(await tempRoot(), ["en"])).toEqual({});
    const files = { "ja.json": '{ "task.title": "題名" }', "en.json": "{}" };
    expect(await LocaleFiles.read(await appWith(files), ["en", "ja"])).toEqual({
      en: {},
      ja: { "task.title": "題名" },
    });
  });

  test("takes a blank file as none, and an empty object as a language with no text yet", async () => {
    expect(await LocaleFiles.read(await appWith({ "en.json": "{}", "ja.json": "\n" }), ["en", "ja"])).toEqual({
      en: {},
    });
  });

  test("names every file it cannot take, and why", async () => {
    expect(await refusalOf({ "ja.json": '{ "task": { "title": "題名" } }', "fr.json": "{}" })).toEqual([
      "Fix these texts:",
      '- lib/__locale/fr.json: i18n.locales in akan.config.ts lists en, ja, so no page is served in "fr"; add it there, or remove the file',
      '- lib/__locale/ja.json: "task" holds no text; each key is written out, as in "task.title"',
    ]);
    expect((await refusalOf({ "ja.json": '{ "task.title": ' }))?.[1]).toStartWith(
      "- lib/__locale/ja.json: it is not valid JSON (",
    );
    expect(await refusalOf({ "ja.json": '["題名"]' })).toEqual([
      "Fix these texts:",
      "- lib/__locale/ja.json: it holds no object of texts by key",
    ]);
  });
});

describe("a language in one file, from sync to the texts of the app", () => {
  let temp: Awaited<ReturnType<typeof writeWorkspace>>;
  let app: AppExecutor;
  const locale = (lang: string) => path.join(temp.root, `apps/demo/lib/__locale/${lang}.json`);
  const dictFile = () => path.join(temp.root, "apps/demo/lib/dict.ts");
  const write = async (lang: string, texts: Record<string, string>) => {
    await writeText(locale(lang), JSON.stringify(texts));
    return await app.scan({ refresh: true });
  };
  const refusalOf = async (texts: Record<string, string>) =>
    await write("ja", texts).then(
      () => null,
      (error: Error) => error.message,
    );
  const textsNow = async () => {
    const info = await app.scan({ refresh: true });
    const texts = await DictionaryTexts.read(app.cwdPath, temp.root, info.type === "app" ? info.localeTexts : {});
    if (!texts) throw new Error("the fixture app has no dictionary");
    return texts;
  };

  beforeAll(async () => {
    const i18n = 'export default { i18n: { defaultLocale: "en", locales: ["en", "ko", "ja"] } };\n';
    temp = await writeWorkspace({ appFiles: { ...demoFiles, "akan.config.ts": i18n }, kept: true });
    app = temp.app;
  }, 60_000);

  afterAll(async () => {
    await rm(temp.root, { recursive: true, force: true });
  });

  test("an app without the folder has the dictionary it had", async () => {
    const source = await Bun.file(dictFile()).text();
    expect(source).not.toContain("__locale");
    expect(source).toEndWith("__Error_Key__ } = makeTrans(dictionary);\n");
  });

  test("sync refuses a key and a value no text has, and names the nearest key", async () => {
    expect(await refusalOf({ "base.error.tooManyRequest": "x" })).toBe(
      'Fix these texts:\n- lib/__locale/ja.json: "base.error.tooManyRequest" is no key of a dictionary here; did you mean "base.error.tooManyRequests"?',
    );
    expect(await refusalOf({ "base.error.tooManyRequests": "{second}秒" })).toBe(
      'Fix these texts:\n- lib/__locale/ja.json: "base.error.tooManyRequests" writes {second}, and that text is given {seconds}',
    );
    expect(await refusalOf({ "base.ok": "{n, plural, other {#}}" })).toBe(
      'Fix these texts:\n- lib/__locale/ja.json: "base.ok" writes {n}, and that text is given no value',
    );
    expect(
      await refusalOf({ "base.error.tooManyRequests": "{seconds}秒後{br}もう一度", "base.ok": "了解{br}" }),
    ).toBeNull();
  }, 60_000);

  test("a text of the framework, of a library and of the app come from the file, and the rest from the default", async () => {
    await write("ko", { "base.ok": "좋아요" });
    await write("ja", { "base.ok": "了解", "item.modelName": "品物", "demo.signal.ping": "ピング" });
    const read = `const { translate, getAllDictionary } = await import("./apps/demo/lib/dict.ts");
      const kit = await import("./libs/kit/lib/dict.ts");
      const keys = ["base.ok", "item.modelName", "demo.signal.ping", "base.cancel"];
      console.log(JSON.stringify({
        ja: keys.map((key) => translate("ja", key)), ko: translate("ko", "base.ok"), en: translate("en", "base.ok"),
        kit: kit.translate("ja", "base.ok"), kitTree: Object.keys(kit.getAllDictionary()), all: getAllDictionary().ja,
      }));`;
    expect(await evaluate(temp.root, read)).toEqual({
      ja: ["了解", "品物", "ピング", "Cancel"],
      ko: "좋아요",
      en: "OK",
      kit: "了解",
      kitTree: ["en", "ko"],
      all: {
        base: { ok: { t: "了解" } },
        demo: { signal: { ping: { t: "ピング" } } },
        item: { modelName: { t: "品物" } },
      },
    });
  }, 60_000);

  test("what is exported, translated and saved is the whole language", async () => {
    await write("ja", {});
    const before = await textsNow();
    const [, , none] = before.coverage(["en", "ko", "ja"]);
    expect(none?.texts.written).toBe(0);
    const i18n = { locales: ["en", "ko", "ja"], defaultLocale: "en" };
    expect(before.lacking(i18n, "demo")).toEqual([
      expect.stringMatching(
        /^Locale "ja" has 0 of \d+ texts and 0 of \d+ API descriptions; the others are shown in "en"\./,
      ),
    ]);
    expect(before.lacking(i18n, "demo")[0]).toContain("akan export-locale demo --lang ja");
    const missing = before.missing("ja", "en");
    const screens = before.missing("ja", "en", { screens: true });
    expect(Object.keys(missing)).toHaveLength((none?.texts.total ?? 0) + (none?.api.total ?? 0));
    expect(Object.keys(missing).slice(0, none?.texts.total)).toEqual(Object.keys(screens));
    expect(screens["base.ok"]).toBe("OK");
    await write("ja", missing);
    const after = await textsNow();
    const [, , ja] = after.coverage(["en", "ko", "ja"]);
    expect(ja?.texts.written).toBe(ja?.texts.total ?? -1);
    expect(ja?.api.written).toBe(ja?.api.total ?? -1);
    expect(after.missing("ja", "en")).toEqual({});
    expect(after.warning()).toBeNull();
    expect(after.lacking(i18n, "demo")).toEqual([]);
  }, 60_000);

  test("a dictionary that does not load leaves no file unchecked in silence", async () => {
    await writeText(locale("ja"), "{}");
    await writeText(
      path.join(temp.root, "apps/demo/lib/_demo/demo.dictionary.ts"),
      'throw new Error("half written");\n',
    );
    await expect(app.scan({ refresh: true })).rejects.toThrow(/lib\/dict\.ts could not be loaded[^]*half written/);
  }, 60_000);
});

test("an app in a language no dictionary has shows another language's texts, not their keys, without a file", async () => {
  const i18n = 'export default { i18n: { defaultLocale: "ja", locales: ["ja", "en"] } };\n';
  const { root } = await writeWorkspace({ appFiles: { ...demoFiles, "akan.config.ts": i18n } });
  expect(await Bun.file(path.join(root, "apps/demo/lib/dict.ts")).text()).toEndWith(
    '__Error_Key__ } = makeTrans(dictionary, { defaultLocale: "ja" });\n',
  );
  const read = `const { getAllDictionary } = await import("./apps/demo/lib/dict.ts");
    const { ja, en } = getAllDictionary();
    console.log(JSON.stringify({ ja: [ja?.base?.optional?.t, ja?.item?.modelName?.t], en: en.base.optional.t }));`;
  expect(await evaluate(root, read)).toEqual({ ja: ["(optional)", "Item"], en: "(optional)" });
}, 60_000);
