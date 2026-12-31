import { afterAll, afterEach, beforeAll, expect, jest, test } from "bun:test";
import { rowsOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { lab, screenOf, open, elapse, close } = {} as StackedUnits;
beforeAll(async () => {
  ({ lab, screenOf, open, elapse, close } = await stackedUnits());
});
afterEach(async () => await close());
afterAll(() => void jest.useRealTimers());

test("the way back between two pages of one live list leaves its room open", async () => {
  lab.db = { p1: rowsOf("A1", "A2", "A3") };
  const app = open("/a", [screenOf("a", ["p1"], { limit: 2 }), screenOf("b", ["p1"], { limit: 3 })], true);
  await elapse(500);
  for (let turn = 0; turn < 3; turn += 1) {
    await app.push("/b");
    await elapse(1000);
    await app.back();
    await elapse(1000);
  }
  expect(app.front()).toEqual([["a", "A1", "A2"]]);
  expect(lab.rooms.map(({ isOpen }) => isOpen)).toEqual([true]);
});
