import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from "bun:test";
import { act } from "react";
import { idOf, rowsOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { lab, screenOf, besideOf, open, elapse, close } = {} as StackedUnits;
beforeAll(async () => {
  ({ lab, screenOf, besideOf, open, elapse, close } = await stackedUnits());
});
afterEach(async () => await close());
afterAll(() => void jest.useRealTimers());

describe("a page on its way in, whose layout draws the list of the page in front, is given up", () => {
  const push = async (isLive = false) => {
    lab.db = { p1: rowsOf("A1", "A2", "A3", "A4", "A5") };
    const slow = screenOf("b", [], { drawMs: 1500, transition: "none" });
    const app = open("/a", [screenOf("a", ["p1"], { limit: 2 }), besideOf(slow, "p1", { limit: 2 })], isLive);
    await elapse(500);
    await app.push("/b");
    await elapse(300);
    expect([app.state().pending, app.on("a")]).toEqual(["/en/b", ["A1", "A2"]]);
    return app;
  };

  test("the page numbers of the page in front still turn it", async () => {
    const app = await push();
    await app.back();
    await elapse(1000);
    await app.pressIn("a", "3");
    await elapse(500);
    expect(app.on("a")).toEqual(["A5"]);
  });

  test("a live event told meanwhile is on the page in front", async () => {
    const app = await push(true);
    const light = { id: idOf("A1"), title: "Told" };
    await act(async () => lab.rooms.at(-1)?.tell({ op: "update", id: light.id, light }));
    await app.back();
    await elapse(1000);
    expect(app.on("a")).toEqual(["Told", "A2"]);
  });

  test("two lists of the page in front stand on the arguments they stood on", async () => {
    lab.db = { p1: rowsOf("One"), p2: rowsOf("Two"), p3: rowsOf("Three") };
    const slow = screenOf("b", [], { drawMs: 1500, transition: "none" });
    const app = open("/a", [screenOf("a", ["p1", "p3"]), besideOf(slow, "p2")]);
    await elapse(500);
    const before = app.on("a");
    await app.push("/b");
    await elapse(300);
    await app.back();
    await elapse(1000);
    expect(app.on("a")).toEqual(before);
  });
});
