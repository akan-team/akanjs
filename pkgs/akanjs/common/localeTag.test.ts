import { describe, expect, test } from "bun:test";
import { LocaleTag } from "./localeTag";

const matches = (locales: string[], tags: string[]) => tags.map((tag) => LocaleTag.match(tag, locales));

describe("LocaleTag", () => {
  test("names the Chinese of an app as browsers and search engines do, and leaves a tag as it is", () => {
    expect(["zhChs", "zhCht", "pt_BR", "zh-Hant", "ko"].map((locale) => LocaleTag.of(locale))).toEqual([
      "zh-Hans",
      "zh-Hant",
      "pt-BR",
      "zh-Hant",
      "ko",
    ]);
  });

  test("gives each reader of Chinese the script they read, however the app names the two", () => {
    const readers = ["zh-CN", "zh", "zh-Hans-CN", "zh-SG", "zh-TW", "zh-HK", "zh-Hant-TW"];
    for (const [simplified, traditional] of [
      ["zhChs", "zhCht"],
      ["zh-Hans", "zh-Hant"],
      ["zh-CN", "zh-TW"],
    ] as const) {
      const expected = [...Array(4).fill(simplified), ...Array(3).fill(traditional)];
      expect(matches(["en", simplified, traditional], readers)).toEqual(expected);
      expect(matches(["en", traditional, simplified], readers)).toEqual(expected);
    }
    expect(matches(["en", "zhChs"], ["zh-TW"])).toEqual(["zhChs"]);
  });

  test("prefers the region asked for, and takes another of the language over none", () => {
    expect(matches(["en", "pt-PT", "pt-BR"], ["pt-BR", "PT-br", "pt", "pt-PT", "pt-AO"])).toEqual([
      "pt-BR",
      "pt-BR",
      "pt-BR",
      "pt-PT",
      "pt-PT",
    ]);
    expect(matches(["en", "de", "pt-BR"], ["de-AT", "pt-PT", "en-GB"])).toEqual(["de", "pt-BR", "en"]);
  });

  test("knows Norwegian under both of its names", () => {
    expect(matches(["en", "no"], ["nb-NO", "nb", "no"])).toEqual(["no", "no", "no"]);
    expect(matches(["en", "nb"], ["no", "nb-NO"])).toEqual(["nb", "nb"]);
  });

  test("gives none for a language the app lacks, or for what is no tag", () => {
    expect(matches(["en", "ko"], ["ja-JP", "", "*", "x", "a_b_c", "1"])).toEqual(Array(6).fill(undefined));
  });
});
