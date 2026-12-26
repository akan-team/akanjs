import { describe, expect, it } from "bun:test";

import { RichTextFinder } from "./richTextFinder";

const found = (text: string, find: string, breaks: number[] = []) => {
  const answer = new RichTextFinder({ text, breaks }).find(find);
  return "span" in answer ? { at: answer.span.start, words: text.slice(answer.span.start, answer.span.end) } : answer;
};

describe("RichTextFinder", () => {
  it("finds the words whatever whitespace stands between them", () => {
    expect(found("one  two\nthree", "two three")).toEqual({ at: 5, words: "two\nthree" });
    expect(found("one two", " two ")).toEqual({ at: 4, words: "two" });
  });

  it("drops the quotes a quoted phrase came with", () => {
    expect(found("say hello there", "“hello”")).toEqual({ at: 4, words: "hello" });
    expect(found("say “hello” there", "“hello”")).toEqual({ at: 4, words: "“hello”" });
  });

  it("finds nothing for words the text does not hold", () => {
    expect(found("one two", "three")).toEqual({ problem: "missing" });
    expect(found("nothing is lost", "no thing")).toEqual({ problem: "missing" });
    expect(found("one two", " ")).toEqual({ problem: "missing" });
  });

  it("passes over the same letters inside other words", () => {
    expect(found("The visitor asks what this is, and is it open today.", "is it")).toEqual({ at: 35, words: "is it" });
    expect(found("a cat, catalog, cat a", "cat a")).toEqual({ at: 16, words: "cat a" });
    expect(found("catalog of a cat", "cat")).toEqual({ at: 13, words: "cat" });
    expect(found("이사 가는 날에 이 사람이 온다", "이 사람")).toEqual({ at: 9, words: "이 사람" });
  });

  it("refuses words that stand only inside another one, and names it", () => {
    expect(found("a catalog of books", "cat")).toEqual({ problem: "inside", word: "catalog" });
    expect(found("ten 10,000 won", "10")).toEqual({ problem: "inside", word: "10,000" });
    expect(found("version 3.5 is out", "5")).toEqual({ problem: "inside", word: "3.5" });
    expect(found("the snake_case name", "snake")).toEqual({ problem: "inside", word: "snake_case" });
  });

  it("refuses words that stand more than once, and says how often", () => {
    expect(found("a cat and a cat, not a catalog", "cat")).toEqual({ problem: "many", count: 2 });
    expect(found("two  words, two words", "two words")).toEqual({ problem: "many", count: 2 });
    expect(found("a cat and a cat, not a catalog", "cat, not")).toEqual({ at: 12, words: "cat, not" });
  });

  it("reads a Korean noun as whole with a particle on it", () => {
    for (const text of ["이사를 한다", "이사에서는 안 된다", "이사까지도 마쳤다", "이사들은 온다", "이사입니다"])
      expect(found(text, "이사")).toEqual({ at: 0, words: "이사" });
    expect(found("지난 회의의 기록", "회의")).toEqual({ at: 3, words: "회의" });
  });

  it("refuses a Korean word that goes on as another one", () => {
    expect(found("이사회에서 정했다", "이사")).toEqual({ problem: "inside", word: "이사회에서" });
    expect(found("주간회의를 연다", "회의")).toEqual({ problem: "inside", word: "주간회의를" });
    expect(found("사과를 샀다", "사")).toEqual({ problem: "inside", word: "사과를" });
    expect(found("이사회가 이사를 정했다", "이사")).toEqual({ at: 5, words: "이사" });
    expect(found("이사가 오고 이사는 간다", "이사")).toEqual({ problem: "many", count: 2 });
  });

  it("sees a border where the script changes, and none to look for in unspaced ones", () => {
    expect(found("새 API를 쓴다", "API")).toEqual({ at: 2, words: "API" });
    expect(found("사과 3개", "3")).toEqual({ at: 3, words: "3" });
    expect(found("今日の会議は長い", "会議")).toEqual({ at: 3, words: "会議" });
    expect(found("会議の後の会議", "会議")).toEqual({ problem: "many", count: 2 });
  });

  it("takes a line break, which leaves no character in the text, as the space it is read as", () => {
    const text = "first linesecond line";
    expect(found(text, "line second", [10])).toEqual({ at: 6, words: "linesecond" });
    expect(found(text, "linesecond", [10])).toEqual({ at: 6, words: "linesecond" });
    expect(found(text, "second", [10])).toEqual({ at: 10, words: "second" });
    expect(found(text, "second")).toEqual({ problem: "inside", word: "linesecond" });
  });

  it("reads a pattern's own signs as text", () => {
    expect(found("costs $5 (or less)", "$5 (or")).toEqual({ at: 6, words: "$5 (or" });
    expect(found("abc", ".")).toEqual({ problem: "missing" });
  });
});
