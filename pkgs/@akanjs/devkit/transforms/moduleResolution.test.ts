import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText as write } from "../test/testHelpers";
import { hasModuleExt, MODULE_EXTS, resolveFileCandidate, resolveModuleFile, TsconfigPaths } from "./moduleResolution";

const dirs = tempDirs("akan-module-resolution-");

describe("resolveFileCandidate", () => {
  test("a dotted name still takes an extension, and a real source extension resolves exactly", async () => {
    const root = await dirs();
    await write(path.join(root, "Memo.Zone.tsx"), "");
    await write(path.join(root, "Memo.ts"), "");
    await write(path.join(root, "only.ts.ts"), "");
    await write(path.join(root, "only.ts/index.ts"), "");
    expect(await resolveFileCandidate(path.join(root, "Memo.Zone"))).toBe(path.join(root, "Memo.Zone.tsx"));
    expect(await resolveFileCandidate(path.join(root, "Memo.ts"))).toBe(path.join(root, "Memo.ts"));
    expect(await resolveFileCandidate(path.join(root, "only.ts"))).toBeNull();
    expect(await resolveFileCandidate(path.join(root, "Memo.tsx"))).toBeNull();
    expect(await resolveModuleFile(path.join(root, "a.ts"), "./Memo.Zone")).toBe(path.join(root, "Memo.Zone.tsx"));
  });

  test("tries the name, then each extension with .ts before .tsx, then the directory's index", async () => {
    const root = await dirs();
    for (const ext of MODULE_EXTS) await write(path.join(root, `both${ext}`), "");
    await write(path.join(root, "both/index.ts"), "");
    await write(path.join(root, "dir/index.tsx"), "");
    await write(path.join(root, "dir/index.js"), "");
    await write(path.join(root, "data.json"), "{}");
    expect(await resolveFileCandidate(path.join(root, "both"))).toBe(path.join(root, "both.ts"));
    expect(await resolveFileCandidate(path.join(root, "dir"))).toBe(path.join(root, "dir/index.tsx"));
    expect(await resolveFileCandidate(path.join(root, "data.json"))).toBe(path.join(root, "data.json"));
    expect(await resolveFileCandidate(path.join(root, "missing"))).toBeNull();
    expect(hasModuleExt("a/data.json")).toBe(false);
    expect(hasModuleExt("a/Memo.Zone.tsx")).toBe(true);
  });

  test("asks the exists hook instead of the disk", async () => {
    const asked: string[] = [];
    const exists = async (file: string) => {
      asked.push(file);
      return file === path.join("/v/a", "index.tsx");
    };
    expect(await resolveFileCandidate("/v/a", exists)).toBe(path.join("/v/a", "index.tsx"));
    expect(asked).toEqual([
      "/v/a",
      ...MODULE_EXTS.map((ext) => `/v/a${ext}`),
      path.join("/v/a", "index.ts"),
      path.join("/v/a", "index.tsx"),
    ]);
  });
});

describe("TsconfigPaths", () => {
  const paths = new TsconfigPaths("/repo", {
    "@libs/*": ["libs/*"],
    "@libs/util/*": ["libs/util/src/*", "libs/util/gen/*"],
    "@libs/util": ["libs/util/index.ts"],
    akanjs: ["pkgs/akanjs/index.ts"],
  });

  test("an exact pattern answers only its own specifier", () => {
    expect(paths.exact("@libs/util")).toEqual([path.resolve("/repo/libs/util/index.ts")]);
    expect(paths.exact("@libs/util/ui")).toEqual([]);
    expect(paths.exactEntries().map(([pattern]) => pattern)).toEqual(["@libs/util", "akanjs"]);
  });

  test("only the longest matching wildcard prefix answers, with each of its targets in order", () => {
    expect(paths.wildcard("@libs/util/ui")).toEqual([
      path.resolve("/repo/libs/util/src/ui"),
      path.resolve("/repo/libs/util/gen/ui"),
    ]);
    expect(paths.wildcard("@libs/shared/ui")).toEqual([path.resolve("/repo/libs/shared/ui")]);
    expect(paths.wildcard("akanjs/ui")).toBeNull();
  });
});
