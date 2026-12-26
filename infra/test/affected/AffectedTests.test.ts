import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AffectedTests } from "./AffectedTests";

const tree: Record<string, string> = {
  "pkgs/core/package.json": "{}",
  "pkgs/core/index.ts": 'export { sum } from "./math";\n',
  "pkgs/core/math.ts": "export const sum = (a: number, b: number) => a + b;\n",
  "pkgs/core/math.test.ts": 'import { sum } from "./math";\nsum(1, 2);\n',
  "pkgs/core/index.test.ts": 'import { sum } from ".";\nsum(1, 2);\n',
  "pkgs/core/other.ts": "export const other = 1;\n",
  "pkgs/core/worker.ts": "process.send?.(1);\n",
  "pkgs/core/worker.test.ts":
    'import path from "node:path";\nBun.spawn(["bun", path.join(import.meta.dir, "worker.ts")]);\n',
  "pkgs/core/worker.inline.test.ts": `Bun.spawn(["bun", \`\${import.meta.dir}/worker.ts\`]);\n`,
  "pkgs/core/orphan.test.ts": 'import { gone } from "./gone";\ngone();\n',
  "pkgs/core/styles.css": ".a {}\n",
  "pkgs/core/styles.test.ts": 'await Bun.file(new URL("./styles.css", import.meta.url)).text();\n',
  "pkgs/core/types.test.ts": 'import type { sum } from "./math";\nexport type Sum = typeof sum;\n',
  "pkgs/@scope/tool/package.json": "{}",
  "pkgs/@scope/tool/usesCore.ts": 'import { sum } from "core/math";\nexport const three = sum(1, 2);\n',
  "pkgs/@scope/tool/usesCore.test.ts": 'import { three } from "./usesCore";\nthree.toFixed();\n',
  "pkgs/@scope/tool/guard.test.ts":
    'import path from "node:path";\nconst core = path.resolve(import.meta.dir, "../../core/");\nnew Bun.Glob("**/*.ts").scan(core);\n',
  "pkgs/@scope/tool/helpers.ts":
    'import path from "node:path";\nexport const root = path.resolve(import.meta.dir, "../../..");\nexport const templates = path.join(import.meta.dir, "templates");\n',
  "pkgs/@scope/tool/helpers.test.ts": 'import { templates } from "./helpers";\ntemplates.trim();\n',
  "pkgs/@scope/tool/templates/page.md": "# page\n",
  "libs/kit/lib/note/note.service.ts": "export const note = 1;\n",
  "libs/kit/lib/note/note.signal.test.ts": 'import { test } from "bun:test";\ntest("boots the lib", () => {});\n',
  "apps/shop/lib/note/Note.Util.ui.test.tsx": 'import { test } from "bun:test";\ntest("draws", () => {});\n',
  "pkgs/akanjs/package.json": "{}",
  "pkgs/akanjs/page.ts": "export const page = 1;\n",
  "pkgs/akanjs/test/signalTest.preload.ts": 'import "./uiTest.preload";\n',
  "pkgs/akanjs/test/uiTest.preload.ts": 'await import("../page");\n',
};

describe("AffectedTests", () => {
  let root = "";
  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "akan-affected-"));
    for (const [file, text] of Object.entries(tree)) await Bun.write(path.join(root, file), text);
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const select = (...changed: string[]) => {
    const { tests, ...rest } = new AffectedTests(root).select(changed);
    return { ...rest, tests: Object.fromEntries(tests) };
  };

  test("takes the tests that import a changed file over any number of steps, in every package, and the guards over its folder", () => {
    expect(select("pkgs/core/math.ts")).toEqual({
      tests: {
        "pkgs/@scope/tool": ["guard.test.ts", "usesCore.test.ts"],
        "pkgs/core": ["index.test.ts", "math.test.ts"],
      },
      unbounded: [],
      untested: [],
    });
  });

  test("takes the tests that start or read a changed file by its path", () => {
    expect(select("pkgs/core/worker.ts").tests["pkgs/core"]).toEqual(["worker.inline.test.ts", "worker.test.ts"]);
    expect(select("pkgs/core/styles.css").tests["pkgs/core"]).toEqual(["styles.test.ts"]);
  });

  test("takes a changed test itself, and not one that is gone", () => {
    expect(select("pkgs/core/worker.test.ts", "pkgs/core/gone.test.ts").tests["pkgs/core"]).toEqual(["worker.test.ts"]);
  });

  test("takes what still imports a deleted file, and a guard over the folder it was in", () => {
    expect(select("pkgs/core/gone.ts").tests).toEqual({
      "pkgs/@scope/tool": ["guard.test.ts"],
      "pkgs/core": ["orphan.test.ts"],
    });
  });

  test("takes what a source file reads from a folder it names, and no helper's users for naming the repository", () => {
    expect(select("pkgs/@scope/tool/templates/page.md").tests).toEqual({ "pkgs/@scope/tool": ["helpers.test.ts"] });
    expect(select("docs/guide.md")).toEqual({ tests: {}, unbounded: [], untested: ["docs/guide.md"] });
  });

  test("takes every test of a lib for a change in it, as its signal tests boot the whole lib", () => {
    expect(select("libs/kit/lib/note/note.service.ts").tests).toEqual({ "libs/kit": ["lib/note/note.signal.test.ts"] });
  });

  test("takes the tests that draw for a change in what only their preload loads, and no other test of a lib or app", () => {
    expect(select("pkgs/akanjs/page.ts").tests).toEqual({ "apps/shop": ["lib/note/Note.Util.ui.test.tsx"] });
    expect(Object.keys(select("pkgs/akanjs/test/signalTest.preload.ts").tests)).toEqual(["apps/shop", "libs/kit"]);
  });

  test("names the files whose change no selection can bound", () => {
    expect(select("bun.lock", "tsconfig.json", "pkgs/core/other.ts").unbounded).toEqual(["bun.lock", "tsconfig.json"]);
  });
});
