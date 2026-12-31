import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "bun:test";
import { act } from "react";
import { jwtOf, rowsOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { lab, screenOf, besideOf, open, elapse, close, session, setAuth } = {} as StackedUnits;
beforeAll(async () => {
  ({ lab, screenOf, besideOf, open, elapse, close, session, setAuth } = await stackedUnits());
});
const tokenOf = (nickname: string) => jwtOf("mina", { self: { id: "1", nickname } });
beforeEach(() => {
  lab.db = { p1: rowsOf("A1", "A2") };
  session.jwt = tokenOf("Mina");
});
afterEach(async () => await close());
afterAll(() => void jest.useRealTimers());

describe("a person takes another nickname, which a new token carries, and moves on", () => {
  type App = ReturnType<StackedUnits["open"]>;
  const rename = async () => {
    await elapse(500);
    await act(async () => setAuth({ jwt: tokenOf("Minah") }));
    await elapse(500);
  };
  const drawnUntil = async (app: App, isOver: () => boolean) => {
    const drawn = new Set<string>();
    for (let waited = 0; waited < 5000 && !isOver(); waited += 10) {
      drawn.add(app.on("a").join());
      await elapse(10);
    }
    return [...drawn];
  };

  test("the page in front keeps its rows while the next one, with the same list, is on its way", async () => {
    const slow = screenOf("b", [], { drawMs: 1500, transition: "none" });
    const app = open("/a", [screenOf("a", ["p1"]), besideOf(slow, "p1")]);
    await rename();
    await app.push("/b");
    expect(app.state().pending).toBe("/en/b");
    expect(await drawnUntil(app, () => !app.state().pending)).toEqual(["A1,A2"]);
  });

  test("the page that slides away keeps its rows until it is gone", async () => {
    const app = open("/a", [screenOf("a", ["p1"]), screenOf("b", [])]);
    await rename();
    await app.push("/b");
    expect(app.state().phase).toBe("preparing");
    expect(await drawnUntil(app, () => app.state().phase === "idle")).toEqual(["A1,A2"]);
  });
});
