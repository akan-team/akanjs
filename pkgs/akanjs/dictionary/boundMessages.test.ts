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
