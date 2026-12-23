import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { App } from "../command";
import { FontLetters } from "./fontLetters";

describe("FontLetters split", () => {
  let dir: string;
  let letters: FontLetters;
  const font = { name: "probe", paths: [], subsets: ["latin", "ks-x-1001"] } as const;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "akan-font-letters-"));
    await mkdir(path.join(dir, "page"));
    await Bun.write(path.join(dir, "page/_index.tsx"), "안녕");
    letters = new FontLetters({ cwdPath: dir, getPageRoots: async () => [] } as unknown as App);
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("the first file holds what a browser draws by itself, so text cut short does not fetch the second", async () => {
    const [first, rest] = await letters.split({ ...font, paths: [], subsets: [...font.subsets] }, null);
    for (const letter of "안녕…\u00ad“”‘’●") {
      expect([letter, first.includes(letter)]).toEqual([letter, true]);
      expect([letter, rest.includes(letter)]).toEqual([letter, false]);
    }
    expect(rest).toContain("꿩");
  });

  test("a letter the font does not draw is in neither file", async () => {
    const drawn = new Set([..."a안꿩"].map((letter) => letter.codePointAt(0) ?? 0));
    expect(await letters.split({ ...font, paths: [], subsets: [...font.subsets] }, drawn)).toEqual(["a안", "꿩"]);
  });
});
