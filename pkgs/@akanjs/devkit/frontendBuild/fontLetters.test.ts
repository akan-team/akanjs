import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ReactFont } from "akanjs/client";
import type { App } from "../command";
import { FontLetters } from "./fontLetters";
import { COMMON_HANGUL, FREQUENT_HANGUL } from "./hangulLetters";

describe("FontLetters split", () => {
  let dir: string;

  const fontOf = (font: Partial<ReactFont> = {}): ReactFont => ({
    name: "probe",
    paths: [],
    subsets: ["latin", "ks-x-1001"],
    ...font,
  });
  const lettersOf = async (font: ReactFont, drawn: string | null = null) => {
    const letters = new FontLetters({ cwdPath: dir, getPageRoots: async () => [] } as unknown as App);
    const slices = await letters.split(font, drawn === null ? null : codesOf(drawn));
    return slices.map(({ text }) => text);
  };
  const codesOf = (text: string) => new Set([...text].map((letter) => letter.codePointAt(0) ?? 0));
  const writePage = (text: string) => Bun.write(path.join(dir, "page/_index.tsx"), text);

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "akan-font-letters-"));
    await mkdir(path.join(dir, "page"));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("lists 1,600 letters of KS X 1001 once each", async () => {
    const whole = await new FontLetters({ cwdPath: dir } as unknown as App).of(fontOf());
    expect([COMMON_HANGUL.length, FREQUENT_HANGUL.length]).toEqual([1200, 400]);
    const listed = new Set(COMMON_HANGUL + FREQUENT_HANGUL);
    expect(listed.size).toBe(1600);
    expect(listed.isSubsetOf(new Set(whole))).toBe(true);
  });

  test("the first slice holds common Hangul and what stands beside it in Korean text", async () => {
    const [first, ...rest] = await lettersOf(fontOf());
    for (const letter of `Az09${COMMON_HANGUL}ㅋㅠ…\u00ad“”‘’●♥※㎡㈜°×`) {
      expect([letter, first.includes(letter)]).toEqual([letter, true]);
      expect([letter, rest.some((slice) => slice.includes(letter))]).toEqual([letter, false]);
    }
  });

  test("the words of menus, dates, shops and settings need no second file", async () => {
    const words =
      "캘린더 챗봇 챌린지 숏폼 갤러리 펀드 뱃지 스팸함 켬 끔 꺼짐 켜짐 옅게 얇게 굵게 글꼴 낱개 빼기 볶음밥 햄버거 쌀국수 샵 팟캐스트 " +
      "뒤로 앞으로 저장했습니다 지웠습니다 찾을 수 없습니다 꺾은선 붙여넣기 되돌리기 새로고침 넥타이 립밤 콜센터 즐겨찾기";
    expect([...new Set(words.replaceAll(" ", ""))].filter((letter) => !COMMON_HANGUL.includes(letter))).toEqual([]);
  });

  test("the rest is cut by script, Han letters five hundred at a time", async () => {
    const [, frequent, hangul, symbols, kana, ...han] = await lettersOf(fontOf());
    expect(new Set(frequent)).toEqual(new Set(FREQUENT_HANGUL));
    expect([...hangul]).toHaveLength(750);
    expect(symbols).toContain("Ω");
    expect(kana).toContain("あ");
    expect(han).toHaveLength(10);
    for (const slice of han) expect(slice).toMatch(/^\p{Script=Han}{1,500}$/u);
  });

  test("the slices hold every letter of the subsets, each in one of them", async () => {
    const font = fontOf({ subsets: ["latin", "latin-ext", "ks-x-1001"], subsetText: "뷁" });
    const slices = await lettersOf(font);
    const whole = await new FontLetters({ cwdPath: dir } as unknown as App).of(font);
    expect(slices.join("")).toHaveLength(new Set(whole).size);
    expect(new Set(slices.join(""))).toEqual(new Set(whole));
  });

  test("a change of the app's text moves no letter", async () => {
    await writePage("안녕");
    const before = await lettersOf(fontOf());
    await writePage("안녕 꿩 갂 漢");
    expect(await lettersOf(fontOf())).toEqual(before);
  });

  test("letters the app names itself are in the first slice", async () => {
    await writePage("꿩");
    expect((await lettersOf(fontOf()))[0]).not.toContain("꿩");
    expect((await lettersOf(fontOf({ subsetText: "漢꿩" })))[0]).toContain("漢");
    expect((await lettersOf(fontOf({ subsets: ["latin", "ks-x-1001", "auto"] })))[0]).toContain("꿩");
  });

  test("Latin past Western Europe's is a slice of its own", async () => {
    const [first, ext, ...rest] = await lettersOf(fontOf({ subsets: ["latin", "latin-ext"] }));
    expect(first).toContain("é");
    expect(ext).toContain("ł");
    expect(rest).toEqual([]);
  });

  test("a letter the font does not draw is in no slice", async () => {
    expect(await lettersOf(fontOf(), "a안꿩")).toEqual(["a안", "꿩"]);
  });
});
