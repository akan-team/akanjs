import { expect, test } from "bun:test";
import { loadTailwindDesign } from "../../test/tailwindDesign";
import { rawPaletteClass } from "./colorClass";
import { daisyuiColorSlot } from "./rules/noDaisyuiColorSlot";

const design = await loadTailwindDesign();
const paletteClasses = design
  .getClassList()
  .map(([className]) => className)
  .filter((className) => /-[a-z]+-500$/.test(className));

test("every palette and every color utility of the installed Tailwind is refused", () => {
  expect(paletteClasses.length).toBeGreaterThan(1_000);
  expect(paletteClasses.filter((className) => !rawPaletteClass.test(className))).toEqual([]);
});

test("a daisyUI slot is refused in every one of those utilities", () => {
  const utilities = paletteClasses
    .filter((className) => className.endsWith("-red-500"))
    .map((name) => name.slice(0, -"-red-500".length));
  expect(utilities.length).toBeGreaterThan(40);
  expect(utilities.filter((utility) => !daisyuiColorSlot.test(`${utility}-base-100`))).toEqual([]);
});
