import { describe, expect, test } from "bun:test";
import { ChunkMergePlan } from "./chunkMergePlan";
import { ChunkRoutes } from "./chunkRoutes";

const kb = 1024;
const heavyPages = Array.from({ length: 40 }, (_, index) => `/heavy${index}`);
const bytesOf: Record<string, number> = { light: 200 * kb, watch: 4 * kb, helper: 4 * kb, editorOnly: 56 * kb };

const joinedWithHelper = (opened: string[]) => {
  const routes = ChunkRoutes.of({
    loaders: new Map([
      ["light", new Set(["light"])],
      ["watch", new Set(["watch"])],
      ["helper", new Set([...heavyPages, "watch"])],
      ["editorOnly", new Set([...heavyPages, "editor"])],
    ]),
    opens: new Map([["light", opened]]),
    firstOf: (entry) => (entry === "light" ? ["/light"] : heavyPages.includes(entry) ? [entry] : []),
    laterOf: () => [],
  });
  const groups = ChunkMergePlan.of(
    Object.entries(bytesOf).map(([chunk, bytes]) => ({
      chunk,
      key: chunk,
      bytes,
      joins: chunk !== "light" && chunk !== "watch",
      ...(routes.get(chunk) ?? { first: new Set<string>(), later: new Map<string, Set<string>>() }),
    })),
    (chunk) => (chunk === "watch" ? ["helper"] : []),
  );
  return groups.find((members) => members.includes("helper")) ?? ["helper"];
};

describe("a file a page opens later", () => {
  test("brings no more unused code than the page's share, as one it loads at once", () => {
    expect(joinedWithHelper(["watch"])).toEqual(["helper"]);
  });

  test("does not bring the code of another file the page may open some other time", () => {
    expect(joinedWithHelper(["watch", "editor"])).toEqual(["helper"]);
  });
});
