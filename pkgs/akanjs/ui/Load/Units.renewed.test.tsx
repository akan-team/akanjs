import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "bun:test";
import { act } from "react";
import { jwtOf, rowsOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { lab, screenOf, besideOf, open, elapse, close, session, setAuth } = {} as StackedUnits;
beforeAll(async () => {
  ({ lab, screenOf, besideOf, open, elapse, close, session, setAuth } = await stackedUnits());
});
afterEach(async () => await close());
afterAll(() => void jest.useRealTimers());

type App = ReturnType<StackedUnits["open"]>;
const tokenOf = (nickname: string) => jwtOf("mina", { self: { id: "1", nickname } });
const signIn = async (jwt: string) => {
  await elapse(500);
  await act(async () => setAuth({ jwt }));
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

describe.each([
  ["a person takes another nickname, which a new token carries", tokenOf("Mina"), tokenOf("Minah"), "A1,A2"],
  ["a guest signs in", null, tokenOf("Mina"), "M1"],
])("%s, and moves on", (_, before, after, ownRows) => {
  beforeEach(() => {
    lab.db = { p1: rowsOf("A1", "A2"), "mina/p1": rowsOf(...ownRows.split(",")) };
    session.jwt = before;
  });
  const openSlow = async () => {
    const slow = screenOf("b", [], { drawMs: 1500, transition: "none" });
    const app = open("/a", [screenOf("a", ["p1"]), besideOf(slow, "p1")]);
    await signIn(after);
    await app.push("/b");
    expect(app.state().pending).toBe("/en/b");
    return app;
  };

  test("the page in front keeps its rows while the next one, with the same list, is on its way", async () => {
    const app = await openSlow();
    expect(await drawnUntil(app, () => !app.state().pending)).toEqual(["A1,A2"]);
  });

  test("the page in front is never without rows as the next one is given up", async () => {
    const app = await openSlow();
    await elapse(300);
    await app.back();
    const until = Date.now() + 500;
    expect(await drawnUntil(app, () => Date.now() > until)).toEqual([ownRows]);
  });

  test("the page that slides away keeps its rows until it is gone", async () => {
    const app = open("/a", [screenOf("a", ["p1"]), screenOf("b", [])]);
    await signIn(after);
    await app.push("/b");
    expect(app.state().phase).toBe("preparing");
    expect(await drawnUntil(app, () => app.state().phase === "idle")).toEqual(["A1,A2"]);
  });
});

test("a page a guest signed in on is left as its slide is over, though a third one is on its way by then", async () => {
  lab.db = { p1: rowsOf("A1", "A2") };
  session.jwt = null;
  const app = open("/a", [screenOf("a", ["p1"]), screenOf("b", []), screenOf("c", [])]);
  await signIn(tokenOf("Mina"));
  await app.push("/b");
  await elapse(100);
  await app.push("/c");
  expect([app.state().phase, app.on("a")]).toEqual(["transitioning", ["A1", "A2"]]);
  while (app.state().phase === "transitioning") await elapse(10);
  expect([app.state().phase, app.on("a")]).toEqual(["preparing", ["reading"]]);
  await elapse(1000);
});

test("a page drawn again for a new role shows what it read as it is back, not the older rows of the one in front", async () => {
  const tokenAs = (role: string) => jwtOf("mina", { self: { id: "1", role } });
  lab.db = { p1: rowsOf("Old") };
  session.jwt = tokenAs("member");
  const app = open("/a", [screenOf("a", ["p1"]), screenOf("b", ["p1"])]);
  await elapse(500);
  await app.push("/b");
  lab.db = { p1: rowsOf("New") };
  await signIn(tokenAs("manager"));
  expect(app.on("a")).toEqual(["New"]);
  lab.drawn = [];
  await app.back();
  await elapse(1000);
  expect([app.on("a"), lab.drawn.filter((row) => row === "a:Old")]).toEqual([["New"], []]);
});
