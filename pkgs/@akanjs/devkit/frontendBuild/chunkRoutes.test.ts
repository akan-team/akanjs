import { describe, expect, test } from "bun:test";
import { ChunkRoutes } from "./chunkRoutes";

describe("ChunkRoutes", () => {
  const routesOf = ({
    loaders,
    opens = {},
    first,
    later = {},
  }: {
    loaders: Record<string, string[]>;
    opens?: Record<string, string[]>;
    first: Record<string, string[]>;
    later?: Record<string, string[]>;
  }) => {
    const routes = ChunkRoutes.of({
      loaders: new Map(Object.entries(loaders).map(([chunk, entries]) => [chunk, new Set(entries)])),
      opens: new Map(Object.entries(opens)),
      firstOf: (entry) => first[entry] ?? [],
      laterOf: (entry) => later[entry] ?? [],
    });
    return Object.fromEntries(
      [...routes].map(([chunk, { first: own, all }]) => [chunk, [[...own].sort(), [...all].sort()]]),
    );
  };

  test("a chunk is loaded first on the routes of every entry loading it", () => {
    expect(
      routesOf({
        loaders: { a: ["one", "two"], b: ["both"], c: ["one"] },
        first: { one: ["/1"], two: ["/2"], both: ["/2", "/1"] },
      }),
    ).toEqual({
      a: [
        ["/1", "/2"],
        ["/1", "/2"],
      ],
      b: [
        ["/1", "/2"],
        ["/1", "/2"],
      ],
      c: [["/1"], ["/1"]],
    });
  });

  test("a page opening a piece later comes to all of it, however deep, and to what a component it renders then needs", () => {
    expect(
      routesOf({
        loaders: { app: ["board"], units: ["board", "deep"], dialog: ["dialog"], deep: ["deep"], chart: ["late"] },
        opens: { chart: ["dialog"], dialog: ["deep"], deep: ["dialog"] },
        first: { board: ["/board"] },
        later: { late: ["/chart"] },
      }),
    ).toEqual({
      app: [["/board"], ["/board"]],
      units: [["/board"], ["/board", "/chart"]],
      dialog: [[], ["/chart"]],
      deep: [[], ["/chart"]],
      chart: [[], ["/chart"]],
    });
  });
});
