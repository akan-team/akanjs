import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { DictionaryTexts } from "./dictionaryTexts";

const tempRoot = tempDirs("akan-dictionary-texts-");

const textsOf = (texts: { [key: string]: [en: string, ko: string] }) =>
  new DictionaryTexts(
    Object.fromEntries(
      ["en", "ko"].map((lang, idx) => [
        lang,
        { task: Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, { t: text[idx] }])) },
      ]),
    ),
  );

describe("DictionaryTexts", () => {
  test("has nothing to say of texts that fit together", () => {
    const texts = textsOf({
      left: ["{n, plural, one {# task of {name}} other {# tasks of {name}}}", "{name}의 작업 {n}개"],
      shown: ["Pass { duringRender: true } or { id, name }", "{ duringRender: true }나 { id, name }"],
      price: ["{ price } won", "{price, number}원"],
      broken: ["{name} left{br}{n} stay", "{name} 퇴장, {n}명 남음"],
    });
    expect(texts.warning()).toBeNull();
  });

  test("names a placeholder one language lacks and one that cannot be read", () => {
    const texts = textsOf({
      left: ["{n, plural, one {# task}}", "작업 {count}개"],
      due: ["Due {at, date, full}", "마감 {at}"],
      icu: ["Due {at, date, dd/MM/yyyy}", "마감 {at}"],
      nested: ["{n, plural, other {{m, plural, one {#}} of #}}", "{m}/{n}"],
    });
    expect(texts.warning()?.split("\n")).toEqual([
      "Check these dictionary texts:",
      '  task.left (en): "{n, plural, one {# task}" cannot be read, so it is shown as written',
      "  task.left (en): no {count}, which another language of it has",
      "  task.left (ko): no {n}, which another language of it has",
      '  task.due (en): "{at, date, full}" cannot be read, so it is shown as written',
      '  task.icu (en): "{at, date, dd/MM/yyyy}" cannot be read, so it is shown as written',
      '  task.nested (en): "{m, plural, one {#}" cannot be read, so it is shown as written',
    ]);
  });

  test("names a date in an app whose days are nobody's in particular", () => {
    const texts = textsOf({
      due: ["Due {at, date, short}", "마감 {at, date, M월 D일}"],
      left: ["{n, plural, one {# by {at, date}} other {#}}", "{n} {at}"],
    });
    expect(texts.warning()).toBeNull();
    const until = "is shown as written until `i18n.timeZone` in akan.config.ts says whose day it is";
    expect(texts.warning({ isZoned: false })?.split("\n").slice(1)).toEqual([
      `  task.due (en): "{at, date, short}" ${until}`,
      `  task.due (ko): "{at, date, M월 D일}" ${until}`,
      `  task.left (en): "{at, date}" ${until}`,
    ]);
  });

  test("names a mistyped plural, and an apostrophe that quotes the end of a form", () => {
    const texts = textsOf({
      cased: ["{n, Plural, one {#} other {#}}", "{n}"],
      named: ["{n, plurals, other {# files}}", "{n}"],
      comma: ["{n, plural one {#} other {#}}", "{n}"],
      owned: ["{n, plural, one {# user's} other {# users'}}", "{n}"],
    });
    const quoting = "; write '' for an apostrophe before a brace";
    expect(texts.warning()?.split("\n").slice(1)).toEqual([
      '  task.cased (en): "{n, Plural, one {#}" cannot be read, so it is shown as written',
      '  task.named (en): "{n, plurals, other {# files}" cannot be read, so it is shown as written',
      '  task.comma (en): "{n, plural one {#}" cannot be read, so it is shown as written',
      `  task.owned (en): "{n, plural, one {# user's}" cannot be read, so it is shown as written${quoting}`,
    ]);
  });

  test("names the forms a language counts with and a text leaves out", () => {
    const inLanguages = (texts: { [lang: string]: string }) =>
      new DictionaryTexts(
        Object.fromEntries(Object.entries(texts).map(([lang, t]) => [lang, { task: { files: { t } } }])),
      );
    const both = "{n, plural, one {# plik} other {# pliki}}";
    expect(inLanguages({ en: both, pl: both, ru: "{n, plural, =0 {нет} other {#}}", ko: both }).warning()).toBe(
      "Check these dictionary texts:\n  task.files (pl): no form for `few`, `many`, which its language counts with",
    );
    expect(
      inLanguages({ en: "{n, plural, =1 {one} few {#} other {#}}", fr: both, "no locale!": both }).warning(),
    ).toBeNull();
    expect(inLanguages({ en: "{a, plural, other {{n, plural, two {#} other {#}}}}" }).warning()).toContain("for `one`");
  });

  test("lists ten and counts the rest", () => {
    const many = Object.fromEntries(
      Array.from({ length: 13 }, (_, idx) => [`t${idx}`, ["{n}", ""] as [string, string]]),
    );
    const lines = textsOf(many).warning()?.split("\n") ?? [];
    expect(lines).toHaveLength(12);
    expect(lines.at(-1)).toBe("  … and 3 more");
  });

  test("reads the generated dictionary, whatever its modules print, and says why where it does not load", async () => {
    const root = await tempRoot();
    const app = path.join(root, "apps/demo");
    expect(await DictionaryTexts.read(app, root)).toBeNull();
    const tree = {
      en: { task: { left: { t: "{n} left", desc: { t: "{x}" } } } },
      ko: { task: { left: { t: "남음", desc: { t: "y" } } } },
    };
    await writeText(
      path.join(app, "lib/dict.ts"),
      `console.log("loading");\nconst tree = ${JSON.stringify(tree)};\nexport const dictionary = { task: { dict: { _registerToRoot: (_, into) => Object.assign(into, tree) } } };\n`,
    );
    expect((await DictionaryTexts.read(app, root))?.warning()).toBe(
      "Check these dictionary texts:\n  task.left (ko): no {n}, which another language of it has",
    );
    await writeText(path.join(app, "lib/dict.ts"), 'throw new Error("half written");\n');
    await expect(DictionaryTexts.read(app, root)).rejects.toThrow("half written");
  });

  test("lists what a language has yet to get, the API's descriptions last", () => {
    const texts = new DictionaryTexts(
      {
        en: { task: { signal: { open: { t: "Open", desc: { t: "Opens a task" } } }, title: { t: "Title" } } },
        ko: { task: { title: { t: "제목" } }, memo: { note: { t: "메모" } } },
      },
      { ja: { "task.title": "題名" } },
    );
    expect(Object.entries(texts.missing("ja", "en"))).toEqual([
      ["task.signal.open", "Open"],
      ["memo.note", "메모"],
      ["task.signal.open.desc", "Opens a task"],
    ]);
    expect(texts.missing("ja", "en", { screens: true })).toEqual({ "task.signal.open": "Open", "memo.note": "메모" });
    expect(texts.coverage(["ja"])).toEqual([
      { locale: "ja", texts: { written: 1, total: 3 }, api: { written: 0, total: 1 } },
    ]);
  });
});
