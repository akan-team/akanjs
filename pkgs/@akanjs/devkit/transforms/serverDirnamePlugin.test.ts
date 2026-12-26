import { describe, expect, test } from "bun:test";
import { cp, realpath, rename } from "node:fs/promises";
import path from "node:path";
import { AKAN_BACKEND_MINIFY } from "../app/applicationBuildRunner";
import { tempDirs, writeText } from "../test/testHelpers";
import { createServerDirnamePlugin } from "./serverDirnamePlugin";

const makeTempRoot = tempDirs("akan-devkit-server-dirname-");

const writePackage = async (root: string, name: string, source: string, manifest: object = {}) => {
  const dir = path.join(root, "node_modules", name);
  await writeText(path.join(dir, "package.json"), JSON.stringify({ name, main: "lib/index.js", ...manifest }));
  await writeText(path.join(dir, "lib/index.js"), source);
  await writeText(path.join(dir, "lib/data.txt"), `beside ${name}`);
};

const build = async (root: string, define: Record<string, string> = {}, inDist = ".") => {
  const dist = path.join(root, "dist/apps/demo");
  const outdir = path.join(dist, inDist);
  const result = await Bun.build({
    entrypoints: [path.join(root, "entry.ts")],
    outdir,
    root,
    target: "bun",
    format: "esm",
    splitting: true,
    minify: AKAN_BACKEND_MINIFY,
    naming: { entry: "[name].[ext]", chunk: "chunk-[hash].[ext]" },
    define,
    plugins: [createServerDirnamePlugin(dist)],
  });
  expect(result.success).toBe(true);
  const text = (await Promise.all(result.outputs.map((output) => output.text()))).join("\n");
  return { text, printed: printedFrom(outdir), dist };
};

const printedFrom = (dir: string) => {
  const run = Bun.spawnSync([process.execPath, path.join(dir, "entry.js")], { stdout: "pipe", stderr: "pipe" });
  expect(run.stderr.toString()).toBe("");
  return JSON.parse(run.stdout.toString()) as Record<string, unknown>;
};

describe("createServerDirnamePlugin", () => {
  test("gives a bundled package the folder it was installed in, worked out from where the bundle lies", async () => {
    const root = await realpath(await makeTempRoot());
    await writePackage(
      root,
      "cjsdep",
      'const { join } = require("node:path");\nmodule.exports = { dir: __dirname, file: __filename, data: require("node:fs").readFileSync(join(__dirname, "data.txt"), "utf8") };\n',
    );
    await writePackage(root, "esmdep", 'export const kind = typeof __dirname === "undefined" ? "none" : __dirname;\n', {
      type: "module",
    });
    await writeText(
      path.join(root, "entry.ts"),
      'import cjs from "cjsdep";\nconst { kind } = await import("esmdep");\nconsole.info(JSON.stringify({ ...cjs, kind }));\n',
    );

    const { text, printed } = await build(root);

    expect(text).not.toContain(root);
    expect(printed).toEqual({
      dir: path.join(root, "node_modules/cjsdep/lib"),
      file: path.join(root, "node_modules/cjsdep/lib/index.js"),
      data: "beside cjsdep",
      kind: path.join(root, "node_modules/esmdep/lib"),
    });
  });

  test("leaves a module's own binding, its server branch and the bundle's NODE_ENV as they are, and JSX to Bun", async () => {
    const root = await realpath(await makeTempRoot());
    await writePackage(
      root,
      "owndep",
      'import { dirname } from "node:path";\nimport { fileURLToPath } from "node:url";\nconst __dirname = dirname(fileURLToPath(import.meta.url));\nexport const own = __dirname;\n',
      { type: "module" },
    );
    await writePackage(
      root,
      "modedep",
      'exports.mode = process.env.NODE_ENV === "production" ? "production" : "development";\nexports.isBrowser = !!process.browser;\nexports.dir = __dirname;\n',
    );
    await writePackage(
      root,
      "jsxdep",
      "/** @jsxRuntime classic */\n/** @jsx h */\nconst h = (tag) => tag;\nexports.tag = <b />;\nexports.isDir = __dirname.length > 0;\n",
    );
    await writeText(
      path.join(root, "entry.ts"),
      'import { own } from "owndep";\nimport { mode, isBrowser } from "modedep";\nimport { tag, isDir } from "jsxdep";\nconsole.info(JSON.stringify({ own, mode, isBrowser, tag, isDir }));\n',
    );

    const { printed } = await build(root, { "process.env.NODE_ENV": '"production"' });

    expect(printed).toEqual({
      own: path.join(root, "dist/apps/demo"),
      mode: "production",
      isBrowser: false,
      tag: "b",
      isDir: true,
    });
  });

  test.each([
    [
      "an ES module that requires a file of its own and another package",
      'import { sep } from "node:path";\nexport const seen = [require("./own.cjs"), require("other").name, __dirname.split(sep).length > 1];\n',
      { type: "module" },
      ["own", "other", true],
    ],
    [
      "an ES module that makes its own `require`",
      'import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nexport const seen = [typeof require("node:fs").readFileSync, __dirname.length > 0];\n',
      { type: "module" },
      ["function", true],
    ],
    [
      "an ES module that declares `__dirname` and takes `__filename`",
      'const __dirname = "its own";\nexport const seen = [__dirname, __filename.length > 0];\n',
      { type: "module" },
      ["its own", true],
    ],
    [
      "a CommonJS module that declares `require`",
      "var define, require;\nrequire = () => 1;\nexports.seen = [require(), __dirname.length > 0];\n",
      {},
      [1, true],
    ],
    [
      "a CommonJS module that exports through `this`",
      "this.seen = [this === module.exports, __dirname.length > 0];\n",
      {},
      [true, true],
    ],
    [
      "a CommonJS module that reads both in a declared function",
      "function both() {\n  return [__dirname.length > 0, __filename.length > 0];\n}\nexports.seen = both();\n",
      {},
      [true, true],
    ],
    [
      "a command",
      '#!/usr/bin/env node\n"use strict";\nexports.seen = [require.main === module, __dirname.length > 0];\n',
      {},
      [false, true],
    ],
    [
      "a command with Windows line ends",
      '#!/usr/bin/env node\r\n"use strict";\r\nexports.seen = [__dirname.length > 0];\r\n',
      {},
      [true],
    ],
    [
      "a CommonJS module that assigns to both",
      'if (process.pkg) __dirname = "packed";\n__filename = __filename.replace("index", "other");\nexports.seen = [__dirname.length > 0, __filename.endsWith("other.js")];\n',
      {},
      [true, true],
    ],
    [
      "an ES module that assigns to `__dirname`",
      'if (process.pkg) __dirname = "packed";\nexport const seen = [__dirname.length > 0];\n',
      { type: "module" },
      [true],
    ],
    [
      "a use in a branch for production alone",
      'exports.seen = process.env.NODE_ENV === "production" ? [__dirname.length > 0] : [];\n',
      {},
      [true],
    ],
  ])("runs %s, with no folder in the bundle", async (_, source, manifest, seen) => {
    const root = await realpath(await makeTempRoot());
    await writePackage(root, "dep", source, manifest);
    await writePackage(root, "other", 'exports.name = "other";\n');
    await writeText(path.join(root, "node_modules/dep/lib/own.cjs"), 'module.exports = "own";\n');
    await writeText(
      path.join(root, "entry.ts"),
      'import { seen } from "dep";\nconsole.info(JSON.stringify({ seen }));\n',
    );

    const { text, printed } = await build(root, { "process.env.NODE_ENV": '"production"' });

    expect(printed).toEqual({ seen });
    expect(text).not.toContain(root);
  });

  test("leaves a CommonJS module with a `require` of its own and `this` to Bun, which keeps both", async () => {
    const root = await realpath(await makeTempRoot());
    await writePackage(
      root,
      "dep",
      "var require = () => 1;\nthis.seen = [require(), this === module.exports, __dirname];\n",
    );
    await writeText(
      path.join(root, "entry.ts"),
      'import { seen } from "dep";\nconsole.info(JSON.stringify({ seen }));\n',
    );

    const { printed } = await build(root);

    expect(printed).toEqual({ seen: [1, true, path.join(root, "node_modules/dep/lib")] });
  });

  test.each([
    ["the server's own bundle", "."],
    ["the page bundle", ".akan/artifact/server"],
  ])(
    "in a copy of the build %s reads the files it was made with, and those beside the copy once they are gone",
    async (_, inDist) => {
      const source =
        'const { readFileSync } = require("node:fs");\nexports.dir = __dirname;\nexports.file = __filename;\nexports.data = readFileSync(__dirname + "/data.txt", "utf8");\n';
      const root = await realpath(await makeTempRoot());
      const [first, other] = [path.join(root, "first"), path.join(root, "other")];
      await writePackage(first, "dep", source);
      await writePackage(other, "dep", source);
      await writeText(path.join(other, "node_modules/dep/lib/data.txt"), "another version");
      await writeText(
        path.join(first, "entry.ts"),
        'import { data, dir, file } from "dep";\nconsole.info(JSON.stringify({ data, dir, file }));\n',
      );
      const seenIn = (checkout: string, data: string) => ({
        data,
        dir: path.join(checkout, "node_modules/dep/lib"),
        file: path.join(checkout, "node_modules/dep/lib/index.js"),
      });
      const { printed, dist } = await build(first, {}, inDist);
      expect(printed).toEqual(seenIn(first, "beside dep"));
      await writeText(path.join(dist, "akan.build.json"), JSON.stringify({ distDir: dist }));
      const copy = path.join(other, "dist/apps/demo");
      await cp(dist, copy, { recursive: true });

      expect(printedFrom(path.join(copy, inDist))).toEqual(seenIn(first, "beside dep"));

      const installed = path.join(first, "node_modules/dep/lib/index.js");
      await rename(installed, `${installed}.gone`);
      expect(printedFrom(path.join(copy, inDist))).toEqual(seenIn(other, "another version"));

      await rename(first, path.join(root, "gone"));
      expect(printedFrom(path.join(copy, inDist))).toEqual(seenIn(other, "another version"));
    },
  );
});
