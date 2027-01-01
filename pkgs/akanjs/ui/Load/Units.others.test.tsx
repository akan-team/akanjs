import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "bun:test";
import { act } from "react";
import { jwtOf, type PageOption, refused, rowsOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { lab, screenOf, besideOf, open, elapse, close, session, setAuth, resetAuth, client } = {} as StackedUnits;
beforeAll(async () => {
  ({ lab, screenOf, besideOf, open, elapse, close, session, setAuth, resetAuth, client } = await stackedUnits());
});
beforeEach(() => {
  lab.db = {
    "mina/own": rowsOf("Mina's order", "Mina's other order"),
    "joon/own": rowsOf("Joon's order"),
    "anon/own": rowsOf("Nobody's order"),
    other: rowsOf("Other"),
  };
  lab.readMs = 20;
  session.jwt = jwtOf("mina");
});
afterEach(async () => await close());
afterAll(() => void jest.useRealTimers());

const signIn = (sub: string) => act(async () => setAuth({ jwt: jwtOf(sub) }));
const signInElsewhere = (sub: string) =>
  act(async () => {
    session.jwt = jwtOf(sub);
    window.dispatchEvent(new CustomEvent("akan:auth", { detail: { fromTab: true } }));
  });
/** How each goes on, whose rows are shown then, and what is read on the way back: the page in front has read for another. */
const changes: [string, () => Promise<void>, string, string[]][] = [
  ["signs out", () => act(async () => resetAuth()), "Nobody's order", ["read:own"]],
  ["hands the phone to somebody else, who signs in", () => signIn("joon"), "Joon's order", []],
  ["signs in as somebody else in another tab", () => signInElsewhere("joon"), "Joon's order", []],
];
const isOfMina = (row: string) => row.includes("Mina");

describe("two pages show one's own list, and somebody else is signed in on the way back", () => {
  const openBoth = async (bOptions: PageOption = {}) => {
    const app = open("/a", [screenOf("a", ["own"]), screenOf("b", ["own"], bOptions), screenOf("c", ["other"])]);
    await elapse(500);
    await app.push("/b");
    return app;
  };
  const goBack = async (app: Awaited<ReturnType<typeof openBoth>>) => {
    Object.assign(lab, { drawn: [], asked: [] });
    await app.back();
    await elapse(2000);
  };

  test.each(changes)("the visitor %s on the second page", async (_, change, order, asked) => {
    const app = await openBoth();
    await elapse(1000);
    await change();
    await elapse(1000);
    await goBack(app);
    expect([app.front(), lab.asked, lab.drawn.filter(isOfMina)]).toEqual([[["a", order]], asked, []]);
  });

  test("the app refreshes the second page as somebody else signs in", async () => {
    const app = await openBoth();
    await elapse(1000);
    await act(async () => {
      setAuth({ jwt: jwtOf("joon") });
      client.router.refresh();
    });
    await elapse(1000);
    await goBack(app);
    expect([app.front(), lab.drawn.filter(isOfMina)]).toEqual([[["a", "Joon's order"]], []]);
  });

  test("two others sign in one after the other", async () => {
    lab.db["kim/own"] = rowsOf("Kim's order");
    const app = await openBoth();
    await elapse(1000);
    await signIn("joon");
    await elapse(500);
    await signIn("kim");
    await elapse(500);
    await goBack(app);
    expect([app.front(), lab.drawn.filter(isOfMina)]).toEqual([[["a", "Kim's order"]], []]);
  });

  test("somebody else reads the list on the second page, and the first one signs in again", async () => {
    const app = await openBoth();
    await elapse(1000);
    await signIn("joon");
    await act(async () => void lab.refresh());
    await elapse(500);
    expect(app.on("b")).toEqual(["Joon's order"]);
    await signIn("mina");
    await elapse(500);
    await goBack(app);
    expect(app.front()).toEqual([["a", "Mina's order", "Mina's other order"]]);
    expect(lab.drawn.filter((row) => row.includes("Joon"))).toEqual([]);
  });

  test("it happens while the second page is on its way", async () => {
    const app = await openBoth({ drawMs: 1000, transition: "none" });
    await elapse(300);
    expect(app.state().pending).toBe("/en/b");
    await signIn("joon");
    await elapse(3000);
    await goBack(app);
    expect([app.front(), lab.drawn.filter(isOfMina)]).toEqual([[["a", "Joon's order"]], []]);
  });

  test("it happens while the second page reads its list", async () => {
    lab.readMs = 800;
    const app = await openBoth();
    await elapse(400);
    await signIn("joon");
    await elapse(3000);
    await goBack(app);
    expect([app.front(), lab.drawn.filter(isOfMina)]).toEqual([[["a", "Joon's order"]], []]);
  });

  test("it happens on a third page, with both behind it", async () => {
    const app = await openBoth();
    await elapse(1000);
    await app.push("/c");
    await elapse(1000);
    await signIn("joon");
    await elapse(1000);
    await goBack(app);
    expect([app.front(), lab.drawn.filter(isOfMina)]).toEqual([[["b", "Joon's order"]], []]);
    await goBack(app);
    expect([app.front(), lab.drawn.filter(isOfMina)]).toEqual([[["a", "Joon's order"]], []]);
  });

  test.each([20, 300])("the app moves on as it signs somebody else in; a read takes %d", async (readMs) => {
    const app = await openBoth();
    await elapse(1000);
    lab.readMs = readMs;
    await act(async () => {
      setAuth({ jwt: jwtOf("joon") });
      client.router.push("/c");
    });
    await elapse(3000);
    await goBack(app);
    await goBack(app);
    expect([app.front(), lab.drawn.filter(isOfMina)]).toEqual([[["a", "Joon's order"]], []]);
  });
});

test.each(changes)(
  "a layout of each page lists them; the visitor %s on the second and goes back",
  async (_, change) => {
    const app = open("/a", [
      besideOf(screenOf("a", [], { transition: "none" }), "own"),
      besideOf(screenOf("b", [], { transition: "none" }), "own"),
    ]);
    await elapse(500);
    await app.push("/b");
    await elapse(1000);
    await change();
    await elapse(1000);
    await app.back();
    await elapse(3000);
    expect(app.side("a").filter(isOfMina)).toEqual([]);
  },
);

test.each([[], [refused()]])(
  "a page somebody else signed in on shows none of its rows again (%p)",
  async (...fails) => {
    const app = open("/b", [screenOf("b", ["own"]), screenOf("c", ["other"])]);
    await elapse(500);
    await signIn("joon");
    await elapse(500);
    await app.push("/c");
    await elapse(1000);
    Object.assign(lab, { drawn: [], fails });
    await app.back();
    await elapse(2000);
    expect([app.on("b").filter(isOfMina), lab.drawn.filter(isOfMina)]).toEqual([[], []]);
  },
);
