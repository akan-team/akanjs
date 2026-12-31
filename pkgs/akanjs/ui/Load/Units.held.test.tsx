import { afterAll, afterEach, beforeAll, expect, jest, test } from "bun:test";
import { act } from "react";
import { jwtOf, refused, rowsOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { lab, screenOf, besideOf, open, elapse, close, session, setAuth } = {} as StackedUnits;
beforeAll(async () => {
  ({ lab, screenOf, besideOf, open, elapse, close, session, setAuth } = await stackedUnits());
});
afterEach(async () => await close());
afterAll(() => void jest.useRealTimers());

test("a guest who signs in while the list is read again, as the next page was given up, loses no rows", async () => {
  lab.db = { p1: rowsOf("A1", "A2"), p2: rowsOf("B1") };
  lab.readMs = 300;
  session.jwt = null;
  const slow = screenOf("b", [], { drawMs: 1500, transition: "none" });
  const app = open("/a", [screenOf("a", ["p1"]), besideOf(slow, "p2")]);
  await elapse(1000);
  await app.push("/b");
  await elapse(600);
  expect(app.state().pending).toBe("/en/b");
  await app.back();
  await elapse(100);
  expect(lab.asked.at(-1)).toBe("read:p1");
  await act(async () => setAuth({ jwt: jwtOf("mina") }));
  const drawn = new Set<string>();
  for (let waited = 0; waited < 1000; waited += 10) {
    drawn.add(app.on("a").join());
    await elapse(10);
  }
  expect([...drawn]).toEqual(["A1,A2"]);
});

test("a live list whose read is refused on the way back has its room again", async () => {
  lab.db = { p1: rowsOf("A1", "A2"), p2: rowsOf("B1") };
  lab.readMs = 20;
  session.jwt = jwtOf("mina");
  const app = open("/a", [screenOf("a", ["p1"]), screenOf("b", ["p2"])], true);
  await elapse(1000);
  await app.push("/b");
  await elapse(1000);
  lab.fails.push(refused());
  await app.back();
  await elapse(1000);
  expect(app.on("a")).toEqual(["A1", "A2"]);
  expect(lab.rooms.filter(({ isOpen }) => isOpen).map(({ project }) => project)).toEqual(["p1"]);
});
