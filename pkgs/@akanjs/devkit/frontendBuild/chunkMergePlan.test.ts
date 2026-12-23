import { describe, expect, test } from "bun:test";
import { ChunkMergePlan } from "./chunkMergePlan";

describe("ChunkMergePlan", () => {
  const plan = (
    chunks: Record<string, { bytes?: number; routes?: string; joins?: boolean; imports?: string[] }>,
  ): string[][] =>
    ChunkMergePlan.of(
      Object.entries(chunks).map(([chunk, { bytes = 100, routes = "/a", joins = true }]) => ({
        chunk,
        bytes,
        routes,
        joins,
      })),
      (chunk) => chunks[chunk]?.imports ?? [],
    );

  test("joins the small chunks the same routes load and no others", () => {
    expect(
      plan({
        a: {},
        b: {},
        other: { routes: "/a\n/b" },
        lazy: { routes: "" },
        lazy2: { routes: "" },
        c: { joins: false },
      }),
    ).toEqual([["a", "b"]]);
  });

  test("leaves a large chunk alone and stops before the joined file grows past its limit", () => {
    const { pieceBytes, joinedBytes } = ChunkMergePlan;
    const pieces = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`p${i}`, { bytes: joinedBytes / 4 }]));

    expect(plan({ a: {}, large: { bytes: pieceBytes + 1 } })).toEqual([]);
    expect(plan(pieces)).toEqual([["p0", "p1", "p2", "p3"]]);
  });

  test("leaves out a chunk that a file outside the joined one would load it back through", () => {
    const large = { bytes: ChunkMergePlan.pieceBytes + 1 };

    expect(plan({ a: { imports: ["large"] }, large: { ...large, imports: ["b"] }, b: {}, c: {} })).toEqual([
      ["a", "c"],
    ]);
    expect(plan({ a: { imports: ["b"] }, b: {}, large: { ...large, imports: ["a"] } })).toEqual([["a", "b"]]);
  });
});
