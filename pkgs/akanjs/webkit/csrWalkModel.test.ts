import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { WalkModel } from "./csrWalkModel.fixture";
import type { Walk, WalkAsk, WalkPage } from "./csrWalkPlan.fixture";

const pages: Walk["pages"] = [
  { name: "a", transition: "none" },
  { name: "b", transition: "stack" },
  { name: "c", transition: "none" },
  { name: "e", transition: "none" },
];
const verdictOn = (hasSwitched: boolean, end: string[]) => {
  const model = new WalkModel({ opensOn: "/e", pages, moves: [] } as Walk, "/");
  const faults = [model.rest(["/e"])];
  if (hasSwitched) model.ask({ does: "switch", to: "/b" } as never, "/e");
  else model.ask({ does: "replace", to: "/b" } as never, "/e");
  faults.push(model.rest(["/b"]));
  model.ask({ does: "replace", to: "/e" } as never, "/b");
  model.ask({ does: "shallow", query: "q=1" } as never, "/b");
  model.ask({ does: "link", to: "/c" } as never, "/b");
  return [...faults, model.rest(end)];
};

for (const hasSwitched of [false, true]) {
  const when = hasSwitched ? "long after a change of server" : "with no change of server";
  test(`the model lets an address written stay, ${when}`, () => {
    expect(verdictOn(hasSwitched, ["/b?q=1", "/c"])).toEqual([null, null, null]);
  });
  test(`the model refuses a stack that lost an address, ${when}`, () => {
    expect(verdictOn(hasSwitched, ["/b", "/c"]).at(-1)).toContain("the way back is /b /c");
  });
}

describe("the model refuses what only another moment excuses", () => {
  afterEach(() => {
    setSystemTime();
  });
  const push = (to: string) => ({ does: "push", to }) as const;
  const sendsToD: WalkPage["sends"] = { by: "effect", how: "replace", to: "/d", ms: 0 };
  /** The verdict on `end`: each act is asked for so many milliseconds after the last, on the page named with it. */
  const verdictOf = (
    named: Partial<WalkPage>[],
    opened: string[],
    acts: [number, WalkAsk, string][],
    end: string[],
  ) => {
    const asked = pages.map((page) => ({ ...page, ...named.find(({ name }) => name === page.name) }));
    const model = new WalkModel({ opensOn: opened[0], pages: asked, moves: [] } as Walk, "/");
    let now = 1_000_000;
    setSystemTime(now);
    for (const [idx, path] of opened.entries()) {
      if (idx) model.ask(push(path), opened[idx - 1]);
      expect(model.rest(opened.slice(0, idx + 1))).toBeNull();
    }
    for (const [after, act, shown] of acts) {
      setSystemTime((now += after));
      model.ask(act, shown);
    }
    return model.rest(end);
  };

  test("a back that is lost long after a page left has sent on", () => {
    const c = { name: "c", sends: sendsToD };
    const acts = (ms: number): [number, WalkAsk, string][] => [
      [0, push("/c"), "/a"],
      [16, push("/e"), "/d"],
      [ms, { does: "back" }, "/e"],
    ];
    expect(verdictOf([c], ["/a"], acts(16), ["/a", "/d", "/e"])).toBeNull();
    expect(verdictOf([c], ["/a"], acts(100), ["/a", "/d", "/e"])).toContain("not");
  });

  test("two pages taken by the own back of one that wrote its address long before it", () => {
    const acts: [number, WalkAsk, string][] = [
      [0, push("/e"), "/c"],
      [16, { does: "shallow", query: "q=1" }, "/e"],
    ];
    const verdict = (goesBackMs: number, end: string[]) =>
      verdictOf([{ name: "e", goesBackMs }], ["/a", "/c"], acts, end);
    expect(verdict(43, ["/a", "/c"])).toBeNull();
    expect(verdict(43, ["/a"])).toContain("not");
    expect(verdict(20, ["/a"])).toBeNull();
  });

  test("an address lost to a page pressed with it that is drawn before it leads on", () => {
    const acts: [number, WalkAsk, string][] = [
      [0, push("/c"), "/a"],
      [0, { does: "shallow", query: "q=1", by: "button" }, "/a"],
    ];
    const verdict = (by: "guard" | "effect") =>
      verdictOf([{ name: "c", sends: { ...sendsToD, by } }], ["/a"], acts, ["/a", "/d"]);
    expect(verdict("guard")).toBeNull();
    expect(verdict("effect")).toContain("not");
  });
});
