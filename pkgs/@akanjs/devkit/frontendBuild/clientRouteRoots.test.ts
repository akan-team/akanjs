import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { AskedExports } from "./clientBuildTypes";
import { type ClientBundleRoot, ClientRouteRoots } from "./clientRouteRoots";

describe("ClientRouteRoots", () => {
  const entry = (name: string) => path.resolve(`/repo/apps/demo/ui/${name}.tsx`);
  const part = (name: string, ...names: string[]) => ({ entry: entry(name), file: entry(name), names });
  const routes = (held: Record<string, string[]>) =>
    new Map(Object.entries(held).map(([route, names]) => [route, names.map(entry)]));
  const partsOf = (roots: readonly ClientBundleRoot[]) =>
    roots.map(({ parts, isLate }) => [
      isLate ? "late" : "first",
      parts.map(({ file, names }) => `${path.basename(file, ".tsx")}.${names.join("+")}`),
    ]);

  test("gives routes loading the same entries one root, whatever order they name them in", () => {
    const roots = ClientRouteRoots.plan([part("Shell", "Shell"), part("Nav", "Nav"), part("Board", "Board")], {
      first: routes({ "/a": ["Shell", "Nav"], "/b": ["Nav", "Shell"], "/c": ["Shell", "Board"] }),
    });

    expect(partsOf(roots)).toEqual([
      ["first", ["Shell.Shell", "Nav.Nav"]],
      ["first", ["Shell.Shell", "Board.Board"]],
    ]);
    expect(roots.map((root) => root.routes)).toEqual([["/a", "/b"], ["/c"]]);
  });

  test("keeps what no route loads first in late roots, one per set of routes that may render it", () => {
    const roots = ClientRouteRoots.plan(
      [part("Shell", "Shell"), part("Chart", "Chart"), part("Map", "Map"), part("Editor", "Editor")],
      {
        first: routes({ "/a": ["Shell"], "/b": ["Shell"] }),
        all: routes({ "/a": ["Shell", "Chart", "Map"], "/b": ["Shell", "Editor"] }),
      },
    );

    expect(partsOf(roots)).toEqual([
      ["first", ["Shell.Shell"]],
      ["late", ["Chart.Chart", "Map.Map"]],
      ["late", ["Editor.Editor"]],
    ]);
    expect(roots.map((root) => root.routes)).toEqual([["/a", "/b"], ["/a"], ["/b"]]);
  });

  test("a route loads the part of an entry holding a name it asks for, and every part where it asks for none", () => {
    const roots = ClientRouteRoots.plan([part("Pair", "A"), part("Pair", "B")], {
      first: routes({ "/a": ["Pair"], "/all": ["Pair"] }),
      asked: new Map<string, AskedExports>([
        ["/a", new Map([[entry("Pair"), ["A"]]])],
        ["/all", new Map([[entry("Pair"), null]])],
      ]),
    });

    expect(partsOf(roots)).toEqual([
      ["first", ["Pair.A"]],
      ["first", ["Pair.A", "Pair.B"]],
    ]);
  });

  test("leaves out an entry whose export names are not known", () => {
    expect(ClientRouteRoots.plan([part("Star")], { first: routes({ "/a": ["Star"] }) })).toEqual([]);
  });

  test("exports every name under one of its own, so two entries' defaults do not collide", () => {
    const [root] = ClientRouteRoots.plan([part("One", "default", "One"), part("Two", "default")], {
      first: routes({ "/a": ["One", "Two"] }),
    });
    if (!root) throw new Error("no root");

    expect([...ClientRouteRoots.exportsOf(root)]).toEqual([
      ["r0", { file: entry("One"), name: "default" }],
      ["r1", { file: entry("One"), name: "One" }],
      ["r2", { file: entry("Two"), name: "default" }],
    ]);
    expect(ClientRouteRoots.source(root)).toBe(
      [
        `export { default as r0 } from ${JSON.stringify(entry("One"))};`,
        `export { One as r1 } from ${JSON.stringify(entry("One"))};`,
        `export { default as r2 } from ${JSON.stringify(entry("Two"))};`,
        "",
      ].join("\n"),
    );
  });
});
