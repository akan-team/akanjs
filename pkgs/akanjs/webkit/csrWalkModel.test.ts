import { expect, test } from "bun:test";
import { WalkModel } from "./csrWalkModel.fixture";
import type { Walk } from "./csrWalkPlan.fixture";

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
