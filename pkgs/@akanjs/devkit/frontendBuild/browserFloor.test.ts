import { expect, test } from "bun:test";
import path from "node:path";
import { BROWSER_FLOOR } from "./browserFloor";
import { StyleAssets } from "./styleAssets";

//? Lightning CSS writes a version as `major << 16 | minor << 8`, which Tailwind's minified build keeps in part.
const versionOf = (packed: string) => {
  const bits = packed.split("|").reduce((sum, term) => {
    const [value = 0, shift = 0] = term.split("<<").map(Number);
    return sum | (value << shift);
  }, 0);
  return Number(`${bits >> 16}.${(bits >> 8) & 0xff}`);
};

test("is what the installed Tailwind CSS compiles a stylesheet for", async () => {
  const built = path.join(path.dirname(Bun.resolveSync("@tailwindcss/node", import.meta.dir)), "index.mjs");
  const [, targets = ""] = /targets:\{([^}]+)\}/.exec(await Bun.file(built).text()) ?? [];
  const versions = Object.fromEntries(targets.split(",").map((entry) => entry.split(":")));
  expect(Object.keys(versions).toSorted()).toEqual(["chrome", "firefox", "ios_saf", "safari"]);
  for (const [browser, version] of Object.entries({ ...BROWSER_FLOOR, ios_saf: BROWSER_FLOOR.safari }))
    expect(versionOf(versions[browser])).toBe(version);
});

test("holds for nested rules and media ranges, which a stylesheet is written without", () => {
  const css = ".card{color:red;&:hover{color:blue}@media (width >= 40rem){color:green}}";
  const written = StyleAssets.prepare(css, { basePath: "", minify: true });
  expect(written).toContain(".card:hover{");
  expect(written).toContain("(min-width:40rem)");
});
