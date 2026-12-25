import { describe, expect, test } from "bun:test";
import { ChunkLoads } from "./chunkLoads";

const loadsOf = (closures: Record<string, string[]>, opens: Record<string, string[]>, starts: string[]) =>
  new ChunkLoads({
    files: [...new Set(Object.values(closures).flat())],
    closures: new Map(Object.entries(closures).map(([entry, files]) => [entry, new Set(files)])),
    opensOf: (file) => opens[file] ?? [],
    isStart: (entry) => starts.includes(entry),
  });

describe("ChunkLoads", () => {
  test("a file opened late has what every page opening it has, and is not among those loading it", () => {
    const loads = loadsOf(
      { home: ["home", "store", "words"], board: ["board", "store"], card: ["card"] },
      { home: ["card"], board: ["card"] },
      ["home", "board"],
    );

    expect([...loads.loadersOf("store")]).toEqual(["home", "board"]);
    expect(loads.isThereFor("store", ["home", "card"])).toBe(true);
    expect(loads.isThereFor("words", ["card"])).toBe(false);
  });

  test("follows files opened by files opened late, in circles too", () => {
    const loads = loadsOf(
      { home: ["home", "store"], board: ["board", "store"], card: ["card", "photo"], note: ["note"] },
      { home: ["card"], card: ["note"], note: ["card"], board: ["note"] },
      ["home", "board"],
    );

    expect(loads.isThereFor("store", ["card", "note"])).toBe(true);
    expect(loads.isThereFor("photo", ["card"])).toBe(true);
    expect(loads.isThereFor("photo", ["note"])).toBe(false);
  });

  test("a page that is also opened with import() has only its own files", () => {
    const loads = loadsOf({ home: ["home", "store"], board: ["board"] }, { home: ["board"] }, ["home", "board"]);

    expect(loads.isThereFor("store", ["board"])).toBe(false);
  });
});
