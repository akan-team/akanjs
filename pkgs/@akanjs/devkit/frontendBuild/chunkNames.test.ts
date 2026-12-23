import { describe, expect, test } from "bun:test";
import { ChunkNames } from "./chunkNames";

describe("ChunkNames", () => {
  const link = (index: number) => ChunkNames.link(index);

  test("a name follows the file and everything it leads to, and nothing else", () => {
    const [a, b, c] = ChunkNames.of([`a ${link(1)}`, "b", "c"]);
    const [a2, b2, c2] = ChunkNames.of([`a ${link(1)}`, "b changed", "c"]);

    expect(a2).not.toBe(a);
    expect(b2).not.toBe(b);
    expect(c2).toBe(c ?? "");
  });

  test("a name does not depend on the order the files come in", () => {
    const [a, b] = ChunkNames.of([`a ${link(1)}`, "b"]);

    expect(ChunkNames.of(["b", `a ${link(0)}`])).toEqual([b ?? "", a ?? ""]);
  });

  test("files naming each other in a circle get names, which change with any file of the circle", () => {
    const [a, b] = ChunkNames.of([`a ${link(1)}`, `b ${link(0)}`]);
    const [a2, b2] = ChunkNames.of([`a ${link(1)}`, `b! ${link(0)}`]);

    expect(a).not.toBe(b ?? "");
    expect(a2).not.toBe(a);
    expect(b2).not.toBe(b);
  });

  test("which file a link leads to counts, not only how many there are", () => {
    const [same] = ChunkNames.of([`${link(1)}${link(2)}`, "b", "c"]);
    const [swapped] = ChunkNames.of([`${link(2)}${link(1)}`, "b", "c"]);

    expect(same).not.toBe(swapped ?? "");
  });

  test("fills every link with the name of the file it stands for", () => {
    expect(ChunkNames.fill(`import"./${link(1)}.js";import"./${link(0)}.js";`, ["zero", "one"])).toBe(
      'import"./one.js";import"./zero.js";',
    );
  });
});
