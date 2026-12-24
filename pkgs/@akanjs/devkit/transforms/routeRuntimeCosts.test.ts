import { describe, expect, test } from "bun:test";
import { RouteRuntimeCosts } from "./routeRuntimeCosts";
import type { RouteRuntimeCause } from "./routeRuntimePlan";

const KB = 1024;
const cause = (file: string, routes: string[], rule: RouteRuntimeCause["rule"] = "reader"): RouteRuntimeCause => ({
  rule,
  file,
  line: 12,
  message: "`patch`: its keys are not written out",
  entries: [],
  routes,
  chains: [],
});
const sizesOf = (sizes: Record<string, number>) => new Map(Object.entries(sizes));
const note = cause("apps/demo/lib/note/note.store.ts", ["/a", "/b"]);
const pick = cause("apps/demo/ui/Pick.tsx", ["/b", "/c"]);
const routes = ["/a", "/b", "/c"];

describe("what a line the build cannot read costs", () => {
  test("names the pages one line holds, with those that follow them, and their mean loss", () => {
    const costs = RouteRuntimeCosts.of({
      causes: [note],
      left: [],
      routes,
      sizes: sizesOf({ "/a": 600 * KB, "/b": 600 * KB, "/c": 600 * KB }),
      written: sizesOf({ "/a": 380 * KB, "/b": 360 * KB, "/c": 370 * KB }),
    });
    expect(costs).toMatchObject([{ file: note.file, line: 12, routes, bytes: 230 * KB, shared: false }]);
    expect(RouteRuntimeCosts.warnings({ routes: 90, costs })).toEqual([
      {
        file: "apps/demo/lib/note/note.store.ts",
        line: 12,
        message:
          "3 of 90 pages load every module's code and texts for this line, 230 KB more each: `patch`: its keys are not written out",
        fix: "`akan quality runtime` names every page",
      },
    ]);
  });

  test("names a signal file no page can be told the names of before any line it measured", () => {
    const unread = [{ file: "apps/demo/lib/note/note.signal.ts", line: 7, message: "kept in `list`", fix: "write it" }];
    const costs = [
      { file: "apps/demo/ui/Pick.tsx", line: 3, message: "m", routes: ["/a"], bytes: 9 * KB, shared: false },
    ];
    expect(RouteRuntimeCosts.warnings({ routes: 3, costs, unread }).map(({ file }) => file)).toEqual([
      "apps/demo/lib/note/note.signal.ts",
      "apps/demo/ui/Pick.tsx",
    ]);
  });

  test("says of a page two lines hold that both have to go", () => {
    const costs = RouteRuntimeCosts.of({
      causes: [note, pick],
      left: [],
      routes,
      sizes: sizesOf({ "/a": 600 * KB, "/b": 600 * KB, "/c": 600 * KB }),
      written: sizesOf({ "/a": 400 * KB, "/b": 400 * KB, "/c": 400 * KB }),
    });
    expect(costs.map(({ file, routes: held, shared }) => [file, held, shared])).toEqual([
      ["apps/demo/lib/note/note.store.ts", ["/a", "/b"], true],
      ["apps/demo/ui/Pick.tsx", ["/b", "/c"], true],
    ]);
    expect(RouteRuntimeCosts.warnings({ routes: 3, costs })[0]?.fix).toContain("another line");
  });

  test("says nothing where no page is smaller, where the line stays unread, and of a file the app does not own", () => {
    const equal = { sizes: sizesOf({ "/a": 600 * KB }), written: sizesOf({ "/a": 598 * KB }) };
    expect(RouteRuntimeCosts.of({ causes: [note], left: [], routes, ...equal })).toEqual([]);
    const smaller = { sizes: sizesOf({ "/a": 600 * KB }), written: sizesOf({ "/a": 300 * KB }) };
    expect(RouteRuntimeCosts.of({ causes: [note], left: [note], routes, ...smaller })).toEqual([]);
    expect(RouteRuntimeCosts.mayLose([cause("akanjs/ui/modelRuntime.ts", ["/a"])])).toBe(false);
    expect(RouteRuntimeCosts.mayLose([cause("apps/demo/ui/Pick.tsx", [])])).toBe(false);
    expect(RouteRuntimeCosts.mayLose([cause("apps/demo/ui/Pick.tsx", ["/a"], "not-smaller")])).toBe(false);
  });
});
