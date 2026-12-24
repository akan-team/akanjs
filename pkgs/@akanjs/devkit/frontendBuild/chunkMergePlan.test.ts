import { describe, expect, test } from "bun:test";
import { ChunkMergePlan } from "./chunkMergePlan";

describe("ChunkMergePlan", () => {
  interface Chunk {
    bytes?: number;
    first?: string[];
    later?: string[];
    joins?: boolean;
    imports?: string[];
  }
  const plan = (chunks: Record<string, Chunk>): string[][] =>
    ChunkMergePlan.of(
      Object.entries(chunks).map(([chunk, { bytes = 100, first = ["/a"], later = [], joins = true }]) => ({
        chunk,
        bytes,
        joins,
        first: new Set(first),
        all: new Set([...first, ...later]),
      })),
      (chunk) => chunks[chunk]?.imports ?? [],
    );

  test("joins the small chunks the same routes load and no others", () => {
    expect(
      plan({
        a: {},
        b: {},
        other: { first: ["/a", "/b"] },
        lazy: { first: [], later: ["/a"] },
        lazy2: { first: [], later: ["/a"] },
        c: { joins: false },
      }),
    ).toEqual([["a", "b"]]);
  });

  test("leaves a large chunk alone and opens another file before one grows past its limit", () => {
    const { pieceBytes, joinedBytes } = ChunkMergePlan;
    const pieces = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`p${i}`, { bytes: joinedBytes / 4 }]));

    expect(plan({ a: {}, large: { bytes: pieceBytes + 1 } })).toEqual([]);
    expect(plan(pieces)).toEqual([
      ["p0", "p1", "p2", "p3"],
      ["p4", "p5", "p6"],
    ]);
  });

  test("never joins two files of the same routes that would import each other", () => {
    const bytes = ChunkMergePlan.joinedBytes / 2;

    expect(plan({ a: { bytes, imports: ["c"] }, b: { bytes }, c: { bytes }, d: { bytes, imports: ["b"] } })).toEqual([
      ["a", "b"],
    ]);
  });

  test("leaves out a chunk that a file outside the joined one would load it back through", () => {
    const large = { bytes: ChunkMergePlan.pieceBytes + 1 };

    expect(plan({ a: { imports: ["large"] }, large: { ...large, imports: ["b"] }, b: {}, c: {} })).toEqual([
      ["a", "c"],
    ]);
    expect(plan({ a: { imports: ["b"] }, b: {}, large: { ...large, imports: ["a"] } })).toEqual([["a", "b"]]);
  });

  test("keeps a common piece other pages open later apart from an app's code, unless that code is next to nothing", () => {
    const { requestBytes } = ChunkMergePlan;
    const units = { bytes: 2000, later: ["/b", "/c"] };

    expect(plan({ units, app: { bytes: requestBytes } })).toEqual([]);
    expect(plan({ units, app: { bytes: requestBytes / 4 } })).toEqual([["app", "units"]]);
    expect(plan({ units, app: {}, app2: { bytes: requestBytes }, units2: units })).toEqual([
      ["app", "app2"],
      ["units", "units2"],
    ]);
  });

  test("counts what a small file imports, which a page opening the piece would load too", () => {
    const units = { bytes: 2000, later: ["/b"] };
    const heavy = { bytes: ChunkMergePlan.pieceBytes + 1 };

    expect(plan({ units, app: { imports: ["heavy"] }, heavy })).toEqual([]);
    expect(plan({ units, app: { imports: ["heavy"] }, heavy: { ...heavy, later: ["/b"] } })).toEqual([
      ["app", "units"],
    ]);
  });
});
