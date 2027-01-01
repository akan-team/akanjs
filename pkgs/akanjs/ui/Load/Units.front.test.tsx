import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "bun:test";
import { act } from "react";
import { jwtOf, refused, rowsOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { lab, slice, screenOf, besideOf, open, elapse, close, session, setAuth, resetAuth } = {} as StackedUnits;
beforeAll(async () => {
  ({ lab, slice, screenOf, besideOf, open, elapse, close, session, setAuth, resetAuth } = await stackedUnits());
});
beforeEach(() => {
  lab.db = {
    "mina/own": rowsOf("Mina's order", "Mina's other order"),
    "joon/own": rowsOf("Joon's order"),
    "mina/wish": rowsOf("Mina's wish"),
    "joon/wish": rowsOf("Joon's wish"),
  };
  lab.readMs = 300;
  session.jwt = tokenOf("mina");
});
afterEach(async () => await close());
afterAll(() => void jest.useRealTimers());

const tokenOf = (sub: string, claims = {}) => jwtOf(sub, { self: { id: sub, nickname: sub, ...claims } });
type App = ReturnType<StackedUnits["open"]>;
const pagesOf = (front: string, under?: string) => async (): Promise<App> => {
  const app = open(under ? "/a" : "/front", [screenOf("a", [under ?? ""]), screenOf("front", [front])]);
  await elapse(1000);
  if (under) await app.push("/front");
  await elapse(1500);
  Object.assign(lab, { drawn: [], asked: [] });
  return app;
};
const stacks: [string, () => Promise<App>][] = [
  ["one page", pagesOf("own")],
  ["two pages of one list", pagesOf("own", "own")],
  ["two pages of different lists", pagesOf("own", "wish")],
];
/** All that the page in front showed until then, each only once. */
const shownFor = async (app: App, ms: number) => {
  const shown = new Set<string>();
  for (let waited = 0; waited < ms; waited += 10) {
    await elapse(10);
    shown.add(app.on("front").join());
  }
  return [...shown];
};
const readsInFront = () => lab.asked.filter((read) => read === "read:own");
const minas = "Mina's order,Mina's other order";

describe.each(stacks)("the page in front, of %s", (_, openPages) => {
  const moves: [string, () => Promise<void>][] = [
    ["somebody else signs in", async () => setAuth({ jwt: tokenOf("joon") })],
    [
      "somebody else signs in in another tab",
      async () => {
        session.jwt = tokenOf("joon");
        window.dispatchEvent(new CustomEvent("akan:auth", { detail: { fromTab: true } }));
      },
    ],
    [
      "they sign out and somebody else signs in",
      async () => {
        resetAuth();
        await elapse(500);
        setAuth({ jwt: tokenOf("joon") });
      },
    ],
    [
      "their session ends and somebody else signs in",
      async () => {
        resetAuth({ sessionEnded: true });
        await elapse(500);
        setAuth({ jwt: tokenOf("joon") });
      },
    ],
  ];
  test.each(moves)("%s: it shows theirs after one read, and is never without rows", async (_, move) => {
    const app = await openPages();
    await act(move);
    expect(await shownFor(app, 1500)).toEqual([minas, "Joon's order"]);
    expect(readsInFront()).toEqual(["read:own"]);
  });

  test.each<[string, () => void]>([
    ["the same person has another nickname", () => setAuth({ jwt: tokenOf("mina", { nickname: "Minah" }) })],
    ["their token is renewed", () => setAuth({ jwt: jwtOf("mina", { self: { id: "mina" }, iat: 5, exp: 9 }) })],
    ["their session ends by itself", () => resetAuth({ sessionEnded: true })],
    ["they sign out", () => resetAuth()],
  ])("%s: it stays as it is, and reads nothing", async (_, move) => {
    const app = await openPages();
    await act(async () => move());
    expect(await shownFor(app, 1500)).toEqual([minas]);
    expect(readsInFront()).toEqual([]);
  });

  test("somebody else signs in who may not see the list: its rows go, and it can be tried again", async () => {
    const app = await openPages();
    lab.fails = [refused(), refused()];
    await act(async () => setAuth({ jwt: tokenOf("joon") }));
    expect((await shownFor(app, 1500)).slice(0, 2)).toEqual([minas, "reading"]);
    expect(app.on("front").join()).toContain("base.loadFailed");
    await app.pressIn("front", "base.retry");
    await elapse(1000);
    expect(app.on("front")).toEqual(["Joon's order"]);
  });

  test("somebody else signs in: what was selected goes with whose it was", async () => {
    await openPages();
    void slice.do.selectStackItem(rowsOf("Mina's order")[0]);
    expect(slice.get().stackItemSelection).toHaveLength(1);
    await act(async () => setAuth({ jwt: tokenOf("joon") }));
    expect(slice.get().stackItemSelection).toHaveLength(0);
  });

  test("somebody else signs in and out before their rows are there: the first one's go where nobody may see them", async () => {
    const app = await openPages();
    lab.fails = [refused(), refused(), refused()];
    await act(async () => setAuth({ jwt: tokenOf("joon") }));
    await elapse(100);
    await act(async () => resetAuth());
    await elapse(1500);
    expect(app.on("front").join()).not.toContain("Mina's");
  });

  test("two others sign in, the second before the first one's rows are there", async () => {
    lab.db["kim/own"] = rowsOf("Kim's order");
    const app = await openPages();
    await act(async () => setAuth({ jwt: tokenOf("joon") }));
    await elapse(100);
    await act(async () => setAuth({ jwt: tokenOf("kim") }));
    expect(await shownFor(app, 1500)).toEqual([minas, "Kim's order"]);
  });
});

test("a refusal that comes once another page is in front leaves the list of that one alone", async () => {
  const app = open("/front", [screenOf("front", ["own"]), screenOf("next", ["own"])]);
  await elapse(1500);
  Object.assign(lab, { asked: [], fails: [refused()] });
  await act(async () => setAuth({ jwt: tokenOf("joon") }));
  await elapse(100);
  lab.readMs = 20;
  await app.push("/next");
  const shown = new Set<string>();
  for (let waited = 0; waited < 1500; waited += 10) {
    await elapse(10);
    if (app.on("next").length) shown.add(app.on("next").join());
  }
  expect([[...shown], readsInFront()]).toEqual([["reading", "Joon's order"], ["read:own"]]);
});

test("what was selected goes also where somebody else signs in on a page without the list", async () => {
  const app = open("/front", [screenOf("front", ["own"]), screenOf("start", [])]);
  await elapse(1500);
  void slice.do.selectStackItem(rowsOf("Mina's order")[0]);
  await app.replace("/start");
  await elapse(1000);
  const left = slice.get().stackItemSelection as unknown[];
  await act(async () => setAuth({ jwt: tokenOf("joon") }));
  await app.push("/front");
  await elapse(1500);
  expect([left, app.on("front"), slice.get().stackItemSelection]).toMatchObject([
    { length: 1 },
    ["Joon's order"],
    { length: 0 },
  ]);
});

test("a list of the page and one of its layout, of one slice, are read once as somebody else signs in", async () => {
  const app = open("/front", [besideOf(screenOf("front", ["own"]), "own")]);
  await elapse(1500);
  lab.asked = [];
  await act(async () => setAuth({ jwt: tokenOf("joon") }));
  await elapse(1500);
  expect([app.on("front"), app.side("front"), lab.asked]).toEqual([["Joon's order"], ["Joon's order"], ["read:own"]]);
});

test("what the next person ticks stays as they open a second page of the same list and come back", async () => {
  const app = open("/front", [screenOf("front", ["own"]), screenOf("again", ["own"])]);
  await elapse(1500);
  await act(async () => setAuth({ jwt: tokenOf("joon") }));
  await elapse(1500);
  void slice.do.selectStackItem(rowsOf("Joon's order")[0]);
  await app.push("/again");
  await elapse(1500);
  const ticked = slice.get().stackItemSelection as unknown[];
  await app.back();
  await elapse(1500);
  expect([ticked, slice.get().stackItemSelection]).toMatchObject([{ length: 1 }, { length: 1 }]);
});

test.each<[string, () => void]>([
  ["somebody else signs in", () => setAuth({ jwt: tokenOf("joon") })],
  ["they sign out", () => resetAuth()],
])("a page that awaits its list, and is on its way as %s, never shows the former person's rows", async (_, move) => {
  lab.readMs = 900;
  const app = open("/start", [screenOf("start", []), screenOf("front", ["own"], { awaits: true })]);
  await elapse(1000);
  await app.push("/front");
  await elapse(100);
  await act(async () => move());
  expect((await shownFor(app, 3000)).join()).not.toContain("Mina's");
});
