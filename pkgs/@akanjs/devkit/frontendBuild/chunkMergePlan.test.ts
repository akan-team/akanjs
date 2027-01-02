import { describe, expect, test } from "bun:test";
import { ChunkMergePlan } from "./chunkMergePlan";

describe("ChunkMergePlan", () => {
  interface Chunk {
    bytes?: number;
    first?: string[];
    /** By the part a page opens later: the pages that may. */
    later?: Record<string, string[]>;
    joins?: boolean;
    imports?: string[];
    outside?: string[];
  }
  const { pieceBytes, joinedBytes, requestBytes, tinyBytes, unusedShare } = ChunkMergePlan;
  const groupsOf = (chunks: Record<string, Chunk>): string[][] =>
    ChunkMergePlan.of(
      Object.entries(chunks).map(
        ([chunk, { bytes = 100, first = ["/a"], later = {}, joins = true, outside = [] }]) => ({
          chunk,
          key: chunk,
          bytes,
          joins,
          outside,
          first: new Set(first),
          later: new Map(Object.entries(later).map(([part, pages]) => [part, new Set(pages)])),
        }),
      ),
      (chunk) => chunks[chunk]?.imports ?? [],
    ).toSorted(([a = ""], [b = ""]) => (a < b ? -1 : 1));
  const plan = (chunks: Record<string, Chunk>): string[][] => groupsOf(chunks).map((members) => members.toSorted());
  const large = { bytes: pieceBytes + 1 };
  const everywhere = ["/a", "/b", "/c", "/d"];

  test("joins the small chunks the same routes or the same opened parts load, and none kept as a file of its own", () => {
    expect(
      plan({
        a: {},
        b: {},
        lazy: { first: [], later: { part: ["/a"] } },
        lazy2: { first: [], later: { part: ["/a"] } },
        c: { joins: false },
      }),
    ).toEqual([
      ["a", "b"],
      ["lazy", "lazy2"],
    ]);
  });

  test("joins what nearly the same opened parts load, and not what no part loads both of", () => {
    const pages = Array.from({ length: 10 }, (_, index) => `/p${index}`);
    const icon = (...parts: string[]) => ({
      bytes: 300,
      first: [],
      later: Object.fromEntries(parts.map((part) => [part, pages])),
    });

    expect(plan({ heart: icon("menu", "dialog", "sheet"), star: icon("menu", "dialog") })).toEqual([["heart", "star"]]);
    expect(plan({ heart: icon("menu"), star: icon("dialog") })).toEqual([]);
    expect(plan({ heart: icon("menu"), star: { bytes: 300, first: pages } })).toEqual([]);
  });

  test("gives icons a page does not draw a share of their own, which a larger piece does not use up", () => {
    const routes = Array.from({ length: 12 }, (_, index) => `/r${String(index).padStart(2, "0")}`);
    const page = { bytes: 40 * 1024, first: routes, joins: false };
    const eachOnTwoThirds = (bytes: number) =>
      Object.fromEntries(
        routes.map((route, index) => [route, { bytes, first: routes.filter((_, at) => (index + at * 5) % 12 > 3) }]),
      );
    const icons = eachOnTwoThirds(tinyBytes);
    const pieces = {
      z1: { bytes: 2 * tinyBytes, first: routes },
      z2: { bytes: 2 * tinyBytes, first: routes.slice(1) },
    };
    const light = { bytes: 4 * 1024, first: ["/light"], joins: false };

    expect(plan({ page, ...icons })).toEqual([routes]);
    expect(plan({ page, ...icons, ...pieces }).flat()).toEqual([...routes, "z1", "z2"]);
    expect(plan({ page, ...eachOnTwoThirds(tinyBytes * 2) })).not.toEqual([routes]);
    expect(plan({ page, ...icons, light, shared: { bytes: 200, first: [...routes, "/light"] } })).toEqual([routes]);
  });

  test("leaves a large chunk alone and opens another file before one grows past its limit", () => {
    const pieces = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`p${i}`, { bytes: joinedBytes / 4 }]));

    expect(plan({ a: {}, large })).toEqual([]);
    expect(plan(pieces)).toEqual([
      ["p0", "p1", "p2", "p3"],
      ["p4", "p5", "p6"],
    ]);
  });

  test("joins what nearly the same routes load, where the requests saved outweigh what one of them never uses", () => {
    const page = { ...large, bytes: 200 * 1024, first: everywhere };
    const most = { first: ["/a", "/b", "/c"] };

    expect(plan({ page, all: { bytes: 300, first: everywhere }, most: { bytes: 300, ...most } })).toEqual([
      ["all", "most"],
    ]);
    expect(plan({ page, all: { bytes: 300, first: everywhere }, most: { bytes: requestBytes * 4, ...most } })).toEqual(
      [],
    );
    expect(plan({ page, a: { first: ["/a"] }, b: { first: ["/b"] } })).toEqual([]);
  });

  test("never gives a page more unused code than its share, however much other pages gain", () => {
    const routes = Array.from({ length: 40 }, (_, index) => `/heavy${index}`);
    const heavy = { bytes: 2000, first: routes };
    const shared = { bytes: 200, first: [...routes, "/light"] };
    const page = (bytes: number) => ({ bytes, first: ["/light"], joins: false });

    expect(plan({ heavy, shared, page: page((2048 / unusedShare) * 2) })).toEqual([["heavy", "shared"]]);
    expect(plan({ heavy, shared, page: page(2048 / unusedShare / 2) })).toEqual([]);
  });

  test("never brings a file of another bundle to a page or a part that loads none of it", () => {
    const routes = Array.from({ length: 40 }, (_, index) => `/r${index}`);
    const page = { bytes: 400 * 1024, first: [...routes, "/front"], joins: false };
    const helper = { first: [...routes, "/front"] };
    const opened = { first: routes, later: { part: ["/front"] } };
    const store = { first: routes, outside: ["pkg/store"] };

    expect(plan({ page, helper, store: { first: routes } })).toEqual([["helper", "store"]]);
    expect(plan({ page, helper, store })).toEqual([]);
    expect(plan({ page, opened, store: { first: routes } })).toEqual([["opened", "store"]]);
    expect(plan({ page, opened, store })).toEqual([]);
    expect(
      plan({ page, helper, through: { first: routes, imports: ["store"] }, store: { ...store, ...large } }),
    ).toEqual([]);
  });

  test("joins a chunk asking for a file of another bundle with one whose pages all load that file anyway", () => {
    const routes = Array.from({ length: 40 }, (_, index) => `/r${index}`);
    const page = { bytes: 400 * 1024, first: [...routes, "/front"], joins: false, outside: ["pkg/view"] };
    const helper = { first: [...routes, "/front"] };

    expect(plan({ page, helper, view: { first: routes, outside: ["pkg/view"] } })).toEqual([["helper", "view"]]);
    expect(plan({ store: { outside: ["pkg/store"] }, helper: {} })).toEqual([["helper", "store"]]);
  });

  test("a small change to a chunk joins the same files as before", () => {
    const routes = Array.from({ length: 12 }, (_, index) => `/r${index}`);
    const chunksWith = (grown: string) =>
      Object.fromEntries(
        Array.from({ length: 60 }, (_, index) => {
          const chunk = `m${index}`;
          const first = routes.filter((_route, at) => (index * 7 + at * 5) % 11 > 1);
          return [chunk, { bytes: 1100 + index * 13 + (chunk === grown ? 90 : 0), first }] as const;
        }),
      );
    const before = plan(chunksWith(""));

    expect(before.length).toBeGreaterThan(0);
    for (const grown of ["m0", "m17", "m42"]) expect(plan(chunksWith(grown))).toEqual(before);
  });

  test("an edit to a page leaves the files of a page that shares nothing with it", () => {
    const partsOf = (name: string, pages: string[], count: number, from = 0): Record<string, Chunk> =>
      Object.fromEntries(
        Array.from({ length: count }, (_, index) => {
          const first = pages.filter((_page, at) => (index * 3 + at * 5) % 7 > 1);
          return [`${name}${from + index}`, { bytes: 900 + index * 37, first }] as const;
        }),
      );
    const other = partsOf("other", ["/other", "/other/new", "/other/list"], 24);
    const edited = partsOf("edited", ["/edited", "/edited/new", "/edited/list"], 24);
    const groupsOfOther = (rest: Record<string, Chunk>) =>
      groupsOf({ ...rest, ...other }).filter(([chunk = ""]) => chunk.startsWith("other"));
    const before = groupsOfOther(edited);
    const { edited3: _taken, ...without } = edited;

    expect(before.length).toBeGreaterThan(1);
    expect(groupsOfOther({ ...edited, ...partsOf("edited", ["/edited"], 5, 24) })).toEqual(before);
    expect(groupsOfOther({ ...edited, edited3: { bytes: 9000, first: ["/edited"] } })).toEqual(before);
    expect(groupsOfOther(without)).toEqual(before);
    expect(groupsOfOther({})).toEqual(before);
  });

  test("names the members of a file by their keys, whichever two were joined first", () => {
    const page = { bytes: 200 * 1024, first: everywhere, joins: false };
    const few = { bytes: 300, first: ["/a", "/b", "/c"] };
    const all = { bytes: 300, first: everywhere };

    expect(groupsOf({ page, a: few, b: all, c: all })).toEqual([["a", "b", "c"]]);
    expect(groupsOf({ page, a: all, b: few, c: all })).toEqual([["a", "b", "c"]]);
    expect(groupsOf({ page, a: all, b: all, c: few })).toEqual([["a", "b", "c"]]);
  });

  test("never joins two files that would import each other", () => {
    const bytes = joinedBytes / 2;

    expect(plan({ a: { bytes, imports: ["c"] }, b: { bytes }, c: { bytes }, d: { bytes, imports: ["b"] } })).toEqual([
      ["a", "b"],
    ]);
  });

  test("leaves out a chunk that a file outside the joined one would load it back through", () => {
    expect(plan({ a: { imports: ["large"] }, large: { ...large, imports: ["b"] }, b: {}, c: {} })).toEqual([
      ["a", "c"],
    ]);
    expect(plan({ a: { imports: ["b"] }, b: {}, large: { ...large, imports: ["a"] } })).toEqual([["a", "b"]]);
    const more = { ...large, first: ["/a", "/b"] };
    expect(plan({ a: { imports: ["more"] }, more: { ...more, imports: ["b"] }, b: { first: ["/a", "/b"] } })).toEqual(
      [],
    );
  });

  test("keeps a common piece other pages open later apart from an app's code, unless that code is next to nothing", () => {
    const units = { bytes: 2000, later: { part: ["/b", "/c"] } };
    const page = { bytes: 100 * 1024, first: ["/b", "/c"], joins: false };

    expect(plan({ page, units, app: { bytes: requestBytes } })).toEqual([]);
    expect(plan({ page, units, app: { bytes: requestBytes / 4 } })).toEqual([["app", "units"]]);
    expect(plan({ page, units, app: {}, app2: { bytes: requestBytes }, units2: units })).toEqual([
      ["app", "app2"],
      ["units", "units2"],
    ]);
  });

  test("weighs what pages could open later against the requests saved, a tenth of what they load at once", () => {
    const pages = Array.from({ length: 40 }, (_, index) => `/p${index}`);
    const page = { bytes: 1024 * 1024, first: pages, joins: false };
    const app = { bytes: 2048 };
    const openedBy = (count: number) => ({ bytes: 2000, later: { part: pages.slice(0, count) } });

    expect(plan({ page, app, units: openedBy(20) })).toEqual([["app", "units"]]);
    expect(plan({ page, app, units: openedBy(40) })).toEqual([]);
  });

  test("a large part may bring more unused code than a small one, up to half of its own", () => {
    const routes = Array.from({ length: 40 }, (_, index) => `/heavy${index}`);
    const page = { bytes: 100 * 1024, first: ["/light"], joins: false };
    const heavy = { bytes: 16 * 1024, first: routes };
    const shared = { bytes: 200, first: routes, later: { part: ["/light"] } };
    const part = (bytes: number) => ({ bytes, first: [], later: { part: ["/light"] } });

    expect(plan({ page, heavy, shared, part: part(4 * 1024) })).toEqual([]);
    expect(plan({ page, heavy, shared, part: part(40 * 1024) })).toEqual([["heavy", "shared"]]);
    expect(plan({ heavy: { bytes: 4096, first: routes }, shared, part: part(100) })).toEqual([["heavy", "shared"]]);
  });

  test("counts what a small file imports, which a page opening the piece would load too", () => {
    const units = { bytes: 2000, later: { part: ["/b"] } };

    expect(plan({ units, app: { imports: ["large"] }, large })).toEqual([]);
    expect(plan({ units, app: { imports: ["large"] }, large: { ...large, later: { part: ["/b"] } } })).toEqual([
      ["app", "units"],
    ]);
  });
});
