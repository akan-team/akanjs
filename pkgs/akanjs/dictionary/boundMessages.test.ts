import { expect, test } from "bun:test";
import { translate } from "./dictionary";

test("a message about a bound names one that is itself allowed", () => {
  const said = (lang: string) => [
    translate(lang, "base.textTooShortError", { minlength: 2 }),
    translate(lang, "base.textTooLongError", { maxlength: 200 }),
    translate(lang, "base.numberTooSmallError", { min: 0 }),
    translate(lang, "base.numberTooBigError", { max: 100 }),
  ];
  expect(said("en")).toEqual([
    "At least 2 characters",
    "At most 200 characters",
    "Must be 0 or more",
    "Must be 100 or less",
  ]);
  expect(said("ko")).toEqual([
    "2자 이상 입력해주세요.",
    "200자 이하로 입력해주세요.",
    "0 이상이어야 합니다.",
    "100 이하여야 합니다.",
  ]);
});

test("a text that names a number reads right for one of it", () => {
  const said = (key: string, name: string, lang = "en") =>
    [1, 2, 1200].map((n) => translate(lang, key as never, { [name]: n }));
  expect(said("base.selectTooShortError", "minlength")).toEqual([
    "Select at least 1 item",
    "Select at least 2 items",
    "Select at least 1,200 items",
  ]);
  expect(said("base.error.tooManyRequests", "seconds")[0]).toBe("Too many requests. Please try again in 1 second.");
  expect(said("base.error.tooManyRequests", "seconds", "ko")[0]).toBe(
    "요청이 너무 많습니다. 1초 후 다시 시도해주세요.",
  );
});
