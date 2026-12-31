import { afterEach, expect, test } from "bun:test";
import { AheadRuns } from "./AheadRuns";
import { askerOfNow } from "./askerOfNow";
import type { RenderedRoute } from "./RenderLayer";

const layerOf = (asker = askerOfNow()) => ({ current: { asker } as RenderedRoute });
let drops: (() => void)[] = [];
const keep = (...[entryId, index, layer]: Parameters<typeof AheadRuns.keep>) => {
  const drop = AheadRuns.keep(entryId, index, layer);
  drops.push(drop);
  return drop;
};
afterEach(() => {
  for (const drop of drops) drop();
  drops = [];
});

test("a layer that goes leaves the other layers of its entry within reach", () => {
  const [layout, page] = [layerOf(), layerOf()];
  const dropLayout = keep("b", 0, layout);
  keep("b", 1, page);
  dropLayout();
  expect([AheadRuns.of("b", 0), AheadRuns.of("b", 1)]).toEqual([null, page.current]);
});

test("a layer whose effects run twice, as StrictMode runs them, stays within reach, and a late drop takes no other", () => {
  const [first, second] = [layerOf(), layerOf()];
  keep("b", 0, first)();
  const drop = keep("b", 0, first);
  expect(AheadRuns.of("b", 0)).toBe(first.current);
  keep("b", 0, second);
  drop();
  expect(AheadRuns.of("b", 0)).toBe(second.current);
});

test("a run asked as somebody else is not handed out", () => {
  keep("b", 0, layerOf("another account"));
  expect(AheadRuns.of("b", 0)).toBeNull();
  expect(AheadRuns.of(undefined, 0)).toBeNull();
});
