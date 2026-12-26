import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { dayjs } from "akanjs/base";
import { interpolateTranslation } from "./interpolateTranslation";

const nbsp = "\u00a0";

describe("interpolateTranslation", () => {
  test("returns the message untouched when no data is given", () => {
    expect(interpolateTranslation("Hello {name}", undefined)).toBe("Hello {name}");
    expect(interpolateTranslation("{n, plural, one {# item} other {# items}}", undefined, "en")).toBe(
      "{n, plural, one {# item} other {# items}}",
    );
  });

  test("fills every placeholder the data names", () => {
    expect(
      interpolateTranslation("{greeting} {name}, you have {count}", { greeting: "Hi", name: "Ada", count: 3 }),
    ).toBe("Hi Ada, you have 3");
  });

  test("leaves a placeholder the data does not name as written", () => {
    expect(interpolateTranslation("Hello {name}", { other: "Ada" })).toBe("Hello {name}");
  });

  test("renders a doubled, empty or unterminated brace as typed", () => {
    expect(interpolateTranslation("Hello {{name}}", { name: "Ada" })).toBe("Hello {{name}}");
    expect(interpolateTranslation("{} and {name", { name: "Ada" })).toBe("{} and {name");
    expect(interpolateTranslation("{}{name}", { name: "Ada" })).toBe("{}Ada");
  });

  test("stays linear on a run of braces nothing closes", () => {
    const message = `}${"{".repeat(100_000)}`;
    expect(interpolateTranslation(message, { name: "Ada" })).toBe(message);
    const unclosed = "{a, plural, other { {} ".repeat(10_000);
    expect(interpolateTranslation(unclosed, { a: 1 })).toBe(unclosed);
    const broken = `${"{a, plural, one {{} ".repeat(1_000)}${"} two}".repeat(1_000)}`;
    expect(interpolateTranslation(broken, { a: 1 })).toBe(broken);
  });

  const items: { [lang: string]: string } = {
    en: "{n, plural, =0 {no items} one {# item} other {# items}}",
    ko: "{n, plural, =0 {항목 없음} other {#개}}",
    ru: "{n, plural, one {# товар} few {# товара} many {# товаров} other {# товара}}",
    pl: "{n, plural, one {# plik} few {# pliki} many {# plików} other {# pliku}}",
    ar: "{n, plural, zero {لا شيء} one {واحد} two {اثنان} few {# قليل} many {# كثير} other {# آخر}}",
    zhChs: "{n, plural, =0 {没有} other {# 项}}",
  };
  test.each([
    ["en", ["no items", "1 item", "2 items", "5 items", "21 items", "1.5 items"]],
    ["ko", ["항목 없음", "1개", "2개", "5개", "21개", "1.5개"]],
    ["ru", ["0 товаров", "1 товар", "2 товара", "5 товаров", "21 товар", "1,5 товара"]],
    ["pl", ["0 plików", "1 plik", "2 pliki", "5 plików", "21 plików", "1,5 pliku"]],
    ["ar", ["لا شيء", "واحد", "اثنان", "5 قليل", "21 كثير", "1.5 آخر"]],
    ["zhChs", ["没有", "1 项", "2 项", "5 项", "21 项", "1.5 项"]],
  ])("counts by the rules of %s", (lang, shown) => {
    expect([0, 1, 2, 5, 21, 1.5].map((n) => interpolateTranslation(items[lang] ?? "", { n }, lang))).toEqual(shown);
  });

  test("writes a number with the separators of the language, and an unknown language as English", () => {
    const price = (lang?: string) => interpolateTranslation("{n, number}", { n: 1234567.891 }, lang);
    expect([price(), price("en"), price("zhChs"), price("no locale!"), price("xx")]).toEqual(
      Array(5).fill("1,234,567.891"),
    );
    expect([price("ru"), price("de")]).toEqual([`1${nbsp}234${nbsp}567,891`, "1.234.567,891"]);
    expect(interpolateTranslation("{n}", { n: 1234567.891 }, "de")).toBe("1234567.891");
  });

  test("a form holds other placeholders and other counts, and `#` is the count around it", () => {
    const text =
      "{n, plural, one {{name} sent # of {max, number}} other {# from {name}: {m, plural, one {# file} other {# files}}, # in all}}";
    expect(interpolateTranslation(text, { n: 1, name: "A#", max: 2000 })).toBe("A# sent 1 of 2,000");
    expect(interpolateTranslation(text, { n: 1200, name: "Ada", m: 1 })).toBe("1,200 from Ada: 1 file, 1,200 in all");
    expect(interpolateTranslation(text, { n: 2, name: "Ada" })).toBe(
      "2 from Ada: {m, plural, one {# file} other {# files}}, 2 in all",
    );
    expect(interpolateTranslation("#{n} of {n, plural, other {#}}", { n: 3 })).toBe("#3 of 3");
  });

  test("a count given as text counts, and one that is no number takes `other`", () => {
    const text = "{n, plural, =1 {one} one {# item} other {# items}}, {n, number}";
    expect(interpolateTranslation(text, { n: "1" })).toBe("one, 1");
    expect(interpolateTranslation(text, { n: "1.2k" })).toBe("1.2k items, 1.2k");
    expect(interpolateTranslation(text, { n: "" })).toBe(" items, ");
    expect(interpolateTranslation(text, { n: null })).toBe("null items, null");
    expect(interpolateTranslation(text, { n: Number.NaN })).toBe("NaN items, NaN");
  });

  test.each([
    "{n, plural, one {# item}}",
    "{n, plural, one {# item} other {# items}",
    "{n, plural, one {# item} other # items}",
    "{n, plural, one {a} one {b} other {c}}",
    "{n, plural, offset:1 one {a} other {b}}",
    "{n, plural}",
    "{n, number, percent}",
    "{n, date, short}",
    "{ id, name, args }",
    "{{n, plural, other {x}}}",
  ])("shows what it cannot read as written: %s", (text) => {
    expect(interpolateTranslation(`a ${text} b {n}`, { n: 1, id: 1 })).toBe(`a ${text} b 1`);
  });

  test.each([
    ["{n, plural, one {a dog's} other {don't #, it's #}}", "don't 2, it's 2"],
    ["It isn't {n, number}, is it?", "It isn't 2, is it?"],
    [
      "{n, plural, other {<a href=\"'#'cart\" style=\"color:'#fff'\">#</a> &'#'8250;}}",
      '<a href="#cart" style="color:#fff">2</a> &#8250;',
    ],
    ["{n, plural, other {'{'#'}' and '{#}'}}", "{2} and {#}"],
    ["{n, plural, other {# users''}} of ''{name}''", "2 users' of 'Ada'"],
    ["{n, plural, other {'#''s' #''s}}", "#'s 2's"],
    ["'#1' of {n, plural, other {#}}", "'#1' of 2"],
    ["{n, number} of '{name}", "2 of {name}"],
  ])("a text that counts quotes with an apostrophe as ICU does: %s", (text, shown) => {
    expect(interpolateTranslation(text, { n: 2, name: "Ada" })).toBe(shown);
  });

  test.each([
    ["Can't find '{name}'", "Can't find 'Ada'"],
    ["l'{name} n''est pas {là}", "l'Ada n''est pas {là}"],
    ["It's '{n, plural, other {#'s}}'", "It's '{n, plural, other {#'s}}'"],
    ["{n, plural, other {# users'}} of {name}", "{n, plural, other {# users'}} of Ada"],
  ])("a text that does not count has its apostrophes as typed: %s", (text, shown) => {
    expect(interpolateTranslation(text, { n: 2, name: "Ada" })).toBe(shown);
  });
});

describe("a date in a text", () => {
  const own = process.env.TZ;
  const at = new Date("2026-12-25T02:30:00Z");
  beforeEach(() => {
    process.env.AKAN_PUBLIC_TIME_ZONE = process.env.TZ = "America/New_York";
  });
  afterEach(() => {
    process.env.TZ = own;
    delete process.env.AKAN_PUBLIC_TIME_ZONE;
  });
  const shown = (message: string, lang = "en", value: unknown = at) =>
    interpolateTranslation(message, { at: value }, lang);

  test("is written in the app's zone and the words of the text's language", async () => {
    await import("dayjs/locale/ko");
    await import("dayjs/locale/de");
    await import("dayjs/locale/zh-cn");
    const styles = (lang: string) =>
      ["{at, date, short}", "{at, date}", "{at, date, medium}", "{ at , date , long }"].map((text) =>
        shown(text, lang),
      );
    expect(styles("en")).toEqual(["12/24/2026", "Dec 24, 2026", "Dec 24, 2026", "December 24, 2026"]);
    expect(styles("ko")).toEqual(["2026.12.24.", "2026년 12월 24일", "2026년 12월 24일", "2026년 12월 24일"]);
    expect(styles("de")).toEqual(["24.12.2026", "24. Dez. 2026", "24. Dez. 2026", "24. Dezember 2026"]);
    expect(styles("zhChs")[3]).toBe("2026年12月24日");
    expect(styles("no locale!")[0]).toBe("12/24/2026");
  });

  test("takes a dayjs format, and what a date comes as", async () => {
    await import("dayjs/locale/ko");
    expect(shown("{at, date, ddd, MMM D [at] h:mm A}까지", "ko")).toBe("목, 12월 24 at 9:30 오후까지");
    expect(shown("by {at, date, M월 D일}")).toBe("by 12월 24일");
    expect([dayjs(at), at.toISOString(), at.getTime()].map((value) => shown("{at, date}", "en", value))).toEqual(
      Array(3).fill("Dec 24, 2026"),
    );
    expect(shown("{at, date}", "en", "soon")).toBe("soon");
    expect(interpolateTranslation("{at, date}", {})).toBe("{at, date}");
    expect(interpolateTranslation("{n, plural, one {# by {at, date}} other {#}}", { n: 1, at })).toBe(
      "1 by Dec 24, 2026",
    );
  });

  test.each(["{at, date, full}", "{at, date, yyyy-MM-dd}", "{at, date, relative}", "{at, date, }", "{at, dates}"])(
    "leaves what it cannot write as typed: %s",
    (text) => {
      expect(shown(text)).toBe(text);
    },
  );

  test("stays as typed in an app that names no zone, where the server and a visitor differ on the day", () => {
    delete process.env.AKAN_PUBLIC_TIME_ZONE;
    expect(shown("by {at, date, short}")).toBe("by {at, date, short}");
  });
});
