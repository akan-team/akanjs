import { afterAll, afterEach, beforeAll, expect, jest, test } from "bun:test";
import { act } from "react";
import { jwtOf, rowsOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { lab, screenOf, besideOf, open, elapse, close, session, setAuth, resetAuth } = {} as StackedUnits;
beforeAll(async () => {
  ({ lab, screenOf, besideOf, open, elapse, close, session, setAuth, resetAuth } = await stackedUnits());
});
afterEach(async () => await close());
afterAll(() => void jest.useRealTimers());

const people = ["anon", "mina", "joon"];
const randomOf = (seed: number) => {
  let state = seed * 7919;
  const next = () => {
    state = (state * 1664525 + 1013904223) % 2 ** 32;
    return state / 2 ** 32;
  };
  return <Item,>(items: readonly Item[]) => items[Math.floor(next() * items.length)];
};

interface DrawnPage {
  mount: string;
  type: string;
  texts: string[];
}
const drawnPages = (): DrawnPage[] =>
  [...document.querySelectorAll<HTMLElement>("main[data-page]")].map((main) => ({
    mount: main.dataset.mount ?? "",
    type: main.closest<HTMLElement>("[data-page-type]")?.dataset.pageType ?? "",
    texts: [...(main.closest("section") ?? main).querySelectorAll("p, i, b")].map((el) => el.textContent ?? ""),
  }));
const isFilled = ({ texts }: DrawnPage) => texts.length > 0 && !texts.includes("reading");

//* Pages that show the same slice are pushed and left at random while the person takes a new nickname or signs in and
//* out. Whoever is signed in, a page in sight keeps the rows it has, and one that was left shows nobody else's. In the
//* end the one in front shows no other person's either, once somebody is signed in.
test.each(Array.from({ length: 24 }, (_, idx) => idx + 1))("a walk with sign-ins on the way (%d)", async (seed) => {
  const pick = randomOf(seed);
  let [who, nickname] = [pick(people), 0];
  lab.readMs = pick([20, 300]);
  lab.db = Object.fromEntries(
    people.flatMap((name) => ["p1", "p2"].map((list) => [`${name}/${list}`, rowsOf(`${name} ${list}`, `${name} too`)])),
  );
  const tokenNow = () => (who === "anon" ? null : jwtOf(who, { self: { id: who, nickname: `${nickname}` } }));
  session.jwt = tokenNow();
  const pageOf = (segment: string) => {
    const [list, options] = [
      pick(["p1", "p1", "p2"]),
      { transition: pick(["stack", "stack", "none"] as const), limit: pick([0, 0, 1]), drawMs: pick([0, 400]) },
    ];
    return pick([true, false])
      ? besideOf(screenOf(segment, [], options), list, options)
      : screenOf(segment, pick([[list], [list], []]), options);
  };
  const app = open("/a", [screenOf("a", ["p1"]), pageOf("b"), pageOf("c"), pageOf("d")]);
  const wrong: string[] = [];
  let before = new Map<string, DrawnPage>();
  let backAt = Number.NEGATIVE_INFINITY;
  const watch = async (ms: number) => {
    for (let waited = 0; waited < ms; waited += 10) {
      await elapse(10);
      const { phase } = app.state();
      const pages = drawnPages();
      for (const page of pages) {
        const was = before.get(page.mount);
        const isInSight = page.type === "current" || (page.type === "prev" && phase === "transitioning");
        if (isInSight && was && was.type !== "pending" && isFilled(was) && !isFilled(page))
          wrong.push(`${page.type} lost ${was.texts}`);
        const others = page.texts.filter((text) => text.includes(" ") && !text.startsWith(`${who} `));
        if (!isInSight && page.type !== "pending" && others.length) wrong.push(`${page.type} shows ${who} ${others}`);
      }
      before = new Map(pages.map((page) => [page.mount, page]));
    }
  };
  await watch(500);
  for (let step = 0; step < 12; step += 1) {
    const move = pick(["push", "push", "push", "back", "rename", "sign"]);
    if (move === "push") await app.push(`/${pick(["b", "c", "d"])}`);
    else if (move === "back") {
      await app.back();
      backAt = Date.now();
    } else {
      //? Rows put back a moment ago go with the person they were put back for, before their read is answered.
      if (move === "sign" && Date.now() - backAt < 1000) await watch(1000);
      if (move === "rename") nickname += 1;
      else who = pick(people.filter((name) => name !== who));
      const jwt = tokenNow();
      await act(async () => (jwt ? setAuth({ jwt }) : resetAuth()));
    }
    await watch(pick([10, 60, 200, 700]));
  }
  await watch(1500);
  const former = people.filter((name) => name !== who && name !== "anon" && who !== "anon");
  for (const { type, texts } of drawnPages())
    if (type === "current" && texts.some((text) => former.some((name) => text.startsWith(`${name} `))))
      wrong.push(`the end shows ${who} ${texts}`);
  expect(wrong).toEqual([]);
});
