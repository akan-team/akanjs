import { describe, expect, test } from "bun:test";
import path from "node:path";
import subsetFont from "subset-font";
import { FontSubsetter } from "./fontSubsetter";
import { FontTables } from "./fontTables";

const fontsDir = path.resolve(import.meta.dir, "../../../../libs/shared/public/fonts");
const sourceOf = async (name: string) => Buffer.from(await Bun.file(path.join(fontsDir, name)).arrayBuffer());

const losingWeights =
  (isLost: (options: Parameters<typeof subsetFont>[2]) => boolean): typeof subsetFont =>
  (font, text, options) =>
    subsetFont(font, text, isLost(options) ? { ...options, variationAxes: { wght: 400 } } : options);

describe("FontSubsetter", () => {
  test("takes the part of the declared range the font has, in either order", async () => {
    const source = await sourceOf("NotoSansKR.ttf");
    for (const [weight, range] of [
      ["700 400", { min: 400, max: 700 }],
      ["normal bold", { min: 400, max: 700 }],
      ["1 300", { min: 100, max: 300 }],
      ["950 1000", { min: 100, max: 900 }],
    ] as const) {
      const { bytes } = await (await FontSubsetter.open(source, weight)).subset("ab");
      expect((await FontTables.read(bytes ?? Buffer.alloc(0)))?.axisRange("wght")).toEqual(range);
    }
  }, 60_000);

  test("reports the whole axis when only the limited subset loses the weights, or cannot be made", async () => {
    const source = await sourceOf("NotoSansKR.ttf");
    const refusing: typeof subsetFont = async (font, text, options) => {
      if (options?.variationAxes) throw new Error("harfbuzz returned zero");
      return await subsetFont(font, text, options);
    };
    for (const subset of [losingWeights((options) => !!options?.variationAxes), refusing]) {
      const { bytes, isAxisKept } = await (
        await FontSubsetter.open(source, "400 700", { subsetFont: subset })
      ).subset("ab");
      expect(isAxisKept).toBe(true);
      expect((await FontTables.read(bytes ?? Buffer.alloc(0)))?.axisRange("wght")).toEqual({ min: 100, max: 900 });
    }
  }, 60_000);

  test("answers no bytes when every subset loses the weights, and the whole file still has them", async () => {
    const source = await subsetFont(await sourceOf("NotoSansKR.ttf"), "abc", { targetFormat: "sfnt" });
    const subsetter = await FontSubsetter.open(source, "400 700", { subsetFont: losingWeights(() => true) });
    expect((await subsetter.subset("ab")).bytes).toBeNull();
    const whole = await FontTables.read(await subsetter.whole());
    expect(whole?.has("gvar")).toBe(true);
    expect([...(whole?.codePoints() ?? [])]).toEqual([0x61, 0x62, 0x63]);
  }, 60_000);

  test("packs the same letters and weights as WOFF, for a page on this machine", async () => {
    const subsetter = await FontSubsetter.open(await sourceOf("NotoSansKR.ttf"), "400 700", { format: "woff" });
    const { bytes, isAxisKept } = await subsetter.subset("ab가");
    expect(isAxisKept).toBe(false);
    for (const [font, letters] of [
      [bytes ?? Buffer.alloc(0), 3],
      [await subsetter.whole(), subsetter.tables?.codePoints()?.size ?? 0],
    ] as const) {
      expect(font.toString("latin1", 0, 4)).toBe("wOFF");
      const tables = await FontTables.read(font);
      expect(tables?.has("gvar")).toBe(true);
      expect(tables?.codePoints()?.size).toBe(letters);
    }
  }, 60_000);

  test("reads the characters of a font without variations and asks no axis of it", async () => {
    const subsetter = await FontSubsetter.open(await sourceOf("Assistant-Regular.woff2"), "400 700");
    const { bytes, isAxisKept } = await subsetter.subset("ab가");
    expect(isAxisKept).toBe(false);
    expect([...((await FontTables.read(bytes ?? Buffer.alloc(0)))?.codePoints() ?? [])]).toEqual([0x61, 0x62]);
  });

  test("a file that is no font has no tables to read", async () => {
    expect(await FontTables.read(Buffer.from("not a font"))).toBeNull();
  });
});
