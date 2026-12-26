import { describe, expect, test } from "bun:test";
import { realpath } from "node:fs/promises";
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

const build = async (root: string, define: Record<string, string> = {}) => {
  const outdir = path.join(root, "dist/apps/demo");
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
    plugins: [createServerDirnamePlugin()],
  });
  expect(result.success).toBe(true);
  const text = (await Promise.all(result.outputs.map((output) => output.text()))).join("\n");
  const run = Bun.spawnSync([process.execPath, path.join(outdir, "entry.js")], { stdout: "pipe", stderr: "pipe" });
  expect(run.stderr.toString()).toBe("");
  return { text, printed: JSON.parse(run.stdout.toString()) as Record<string, unknown> };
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
});
