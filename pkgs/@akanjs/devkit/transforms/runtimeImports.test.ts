import { describe, expect, spyOn, test } from "bun:test";
import { mkdir, realpath, symlink } from "node:fs/promises";
import path from "node:path";
import { BuildTarget } from "../frontendBuild/buildTarget";
import { ClientEntriesBundler } from "../frontendBuild/clientEntriesBundler";
import { CsrBundle } from "../frontendBuild/csrBundle";
import { PagesBundleBuilder } from "../frontendBuild/pagesBundleBuilder";
import { RscImportGraph } from "../frontendBuild/rscImportGraph";
import { WorkerChunks } from "../frontendBuild/workerChunks";
import { createTempApp, tempDirs, tempRoots, writeText } from "../test/testHelpers";
import { createBarrelImportsPlugin } from "./barrelImportsPlugin";
import { RuntimeImports } from "./runtimeImports";

const makeTempRoot = tempDirs("akan-runtime-imports-");
const track = tempRoots();

const marked = [
  'Object.defineProperty(exports, "__esModule", { value: true });',
  "globalThis.loads = (globalThis.loads ?? 0) + 1;",
  'exports.default = function Thing() { return "thing"; };',
  'exports.other = "other";',
  "",
].join("\n");
const forward =
  'if (process.env.X) module.exports = require("./cjs/x.js");\nelse module.exports = require("./cjs/x.js");\n';
const packages: Record<string, Record<string, string>> = {
  "with-default": { "index.js": marked },
  "no-default": { "index.js": marked.replace(/exports\.default.*\n/, "") },
  value: { "index.js": 'module.exports = function value() {};\nmodule.exports.other = "other";\n' },
  forwards: { "index.js": forward, "cjs/x.js": 'exports.other = "other";\n' },
  "forwards-default": { "index.js": forward, "cjs/x.js": marked },
  "forwards-es": {
    "index.js": 'module.exports = process.env.X\n  ? require("./x.mjs")\n  : require("./x.mjs");\n',
    "x.mjs": 'export default () => "thing";\nexport const other = "other";\n',
  },
  loose: { "index.js": 'exports.__esModule = true;\nexports.default = () => "thing";\nexports.other = "other";\n' },
  itself: {
    "index.js":
      'const f = () => "thing";\nmodule.exports = f;\nf.default = f;\nf.__esModule = true;\nf.other = "other";\n',
  },
  "typed-module": { "index.cjs": marked, "package.json": '{ "main": "index.cjs", "type": "module" }' },
  "typed-inside": {
    "cjs/index.js": marked,
    "cjs/package.json": '{ "type": "commonjs" }',
    "package.json": '{ "main": "cjs/index.js", "type": "module" }',
  },
  "typed-empty": {
    "cjs/index.js": marked,
    "cjs/package.json": "",
    "package.json": '{ "main": "cjs/index.js", "type": "module" }',
  },
  "typed-loosely": {
    "cjs/index.js": marked,
    "cjs/package.json": '{ "type": "module", /* the files beside this one */ }',
    "package.json": '{ "main": "cjs/index.js" }',
  },
  "es-module": { "index.mjs": 'export default () => "thing";\nexport const other = "__esModule";\n' },
};
const names = Object.keys(packages);
//? A bundle's namespace of a function lists the function's own names as well, where Bun's runtime may not.
const kindOf = `const unlisted = ["__esModule", "length", "name", "prototype"];
const kindOf = (value: unknown) =>
  typeof value === "object" && value
    ? Object.keys(value).filter((key) => !unlisted.includes(key)).sort().join()
    : typeof value;
`;
const taking = `${names
  .map(
    (name, index) => `import whole${index} from "${name}";
import both${index}, { other as other${index} } from "${name}";
import * as all${index} from "${name}";
import {
  // it's the "default" of this one
  default as named${index},
} from "${name}";
`,
  )
  .join("")}import * as again from "./again";
${kindOf}export const taken = async () => [
${names
  .map(
    (name, index) =>
      `  ["${name}", ...[whole${index}, both${index}, other${index}, all${index}, all${index}.default, named${index}, again.again${index}, (await import("${name}")).default].map(kindOf)],`,
  )
  .join("\n")}
];
`;

const workspace = async (more: Record<string, string> = {}) => {
  const root = await realpath(await makeTempRoot());
  const at = (file: string) => path.join(root, file);
  const again = names.map((name, index) => `export { default as again${index} } from "${name}";\n`).join("");
  const files: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(packages).flatMap(([name, held]) => [
        [`node_modules/${name}/package.json`, `{ "main": "${Object.keys(held)[0]}" }`],
        ...Object.entries(held).map(([file, source]) => [`node_modules/${name}/${file}`, source]),
      ]),
    ),
    "apps/demo/package.json": '{ "name": "demo", "type": "module" }',
    "libs/kit/package.json": '{ "name": "kit", "type": "module" }',
    "apps/demo/ui/again.ts": again,
    "libs/kit/ui/again.ts": again,
    "apps/demo/ui/Near.ts": taking,
    "libs/kit/ui/index.ts": taking,
    "apps/demo/entry.ts": `import { taken as near } from "./ui/Near";
import { taken as far } from "../../libs/kit/ui";
const loads = () => (globalThis as { loads?: number }).loads;
console.info(JSON.stringify([await near(), await far(), loads()]));
`,
    ...more,
  };
  await Promise.all(Object.entries(files).map(([file, source]) => writeText(at(file), source)));
  const plugin = () => RuntimeImports.plugin({ workspaceRoot: root });
  const built = async (file: string, options: Partial<Bun.BuildConfig> = {}) => {
    const outdir = at(`out-${Bun.randomUUIDv7()}`);
    const { outputs } = await Bun.build({ outdir, plugins: [plugin()], ...options, entrypoints: [at(file)] });
    return outputs.find(({ kind }) => kind === "entry-point")?.path ?? "";
  };
  return { root, at, plugin, built };
};

const printed = (file: string) => {
  const { stdout, stderr } = Bun.spawnSync([process.execPath, "--no-env-file", file]);
  return stdout.toString().trim() || stderr.toString();
};

describe("RuntimeImports", () => {
  test.each([
    ["browser", false],
    ["browser", true],
    ["bun", false],
  ] as const)(
    "a file bundled for %s (split: %p) takes of every shape of package what it takes where Bun runs it",
    async (target, splitting) => {
      const { at, built } = await workspace();
      const run = printed(at("apps/demo/entry.ts"));

      expect(JSON.parse(run)[0]).toEqual([
        ["with-default", "function", "function", "string", "default,other", ...Array(4).fill("function")],
        ["no-default", "other", "other", "string", "default,other", ...Array(4).fill("other")],
        ["value", "function", "function", "string", "default,other", ...Array(4).fill("function")],
        ["forwards", "other", "other", "string", "default,other", ...Array(4).fill("other")],
        ["forwards-default", "function", "function", "string", "default,other", ...Array(4).fill("function")],
        ["forwards-es", "default,other", "default,other", "string", "default,other", ...Array(4).fill("default,other")],
        ["loose", "function", "function", "string", "default,other", ...Array(4).fill("function")],
        ["itself", "function", "function", "string", "default,other", ...Array(4).fill("function")],
        [
          "typed-module",
          "default,other",
          "default,other",
          "string",
          "default,other",
          ...Array(4).fill("default,other"),
        ],
        ["typed-inside", "function", "function", "string", "default,other", ...Array(4).fill("function")],
        ["typed-empty", "function", "function", "string", "default,other", ...Array(4).fill("function")],
        [
          "typed-loosely",
          "default,other",
          "default,other",
          "string",
          "default,other",
          ...Array(4).fill("default,other"),
        ],
        ["es-module", "function", "function", "string", "default,other", ...Array(4).fill("function")],
      ]);
      expect(JSON.parse(run)[2]).toBe(7);
      expect(printed(await built("apps/demo/entry.ts", { target, splitting, plugins: [] }))).not.toBe(run);
      expect(printed(await built("apps/demo/entry.ts", { target, splitting }))).toBe(run);
    },
  );

  test("a package's own files keep the meaning they had, in a folder named like the workspace's or linked from another", async () => {
    const takes = 'import thing from "with-default";\nexport const taken = typeof thing;\n';
    const manifest = (name: string) => `{ "name": "${name}", "type": "module", "main": "index.js" }`;
    const other = await realpath(await makeTempRoot());
    const { at, built } = await workspace({
      "node_modules/inner/package.json": manifest("inner"),
      "node_modules/inner/index.js": 'export { taken } from "./libs/core/index.js";\n',
      "node_modules/inner/libs/core/index.js": takes,
      "apps/demo/packages.ts": `import { taken as inner } from "inner";
import { taken as linked } from "linked";
import own from "with-default";
console.info(inner, linked, typeof own);
`,
    });
    await Promise.all([
      writeText(path.join(other, "apps/linked/package.json"), manifest("linked")),
      writeText(path.join(other, "apps/linked/index.js"), 'export { taken } from "./src/taken.js";\n'),
      writeText(path.join(other, "apps/linked/src/taken.js"), takes),
      mkdir(path.join(other, "node_modules")),
    ]);
    await symlink(at("node_modules/with-default"), path.join(other, "node_modules/with-default"));
    await symlink(path.join(other, "apps/linked"), at("node_modules/linked"));

    expect(printed(await built("apps/demo/packages.ts", { target: "bun" }))).toBe("object object function");
  });

  test("a file keeps its tsconfig.json: a decorator is called as it is where Bun runs the file", async () => {
    const { at, built } = await workspace({
      "tsconfig.json": '{ "compilerOptions": { "experimentalDecorators": true } }',
      "apps/demo/held.ts": `import thing from "with-default";
const mark = (...args: unknown[]) => console.info(typeof thing, args.length, typeof args[1]);
export class Held { @mark run() {} }
`,
    });

    expect(printed(at("apps/demo/held.ts"))).toBe("function 3 string");
    expect(printed(await built("apps/demo/held.ts"))).toBe("function 3 string");
  });

  test("a package whose default an object holds is that default in a page naming the member", async () => {
    const paths = { "@apps/*": ["./apps/*"] };
    const { root, at, plugin } = await workspace({
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths } }),
      "apps/demo/ui/index.ts": 'export { Kit } from "./Kit";\n',
      "apps/demo/ui/Kit.ts": `import * as all from "with-default";
import Thing from "with-default";
import { Unnamed } from "./Unnamed";
export const Kit = { Thing, all, Unnamed };
`,
      "apps/demo/ui/Unnamed.ts": 'console.info("the whole object");\nexport const Unnamed = 1;\n',
      "apps/demo/page.ts": `import { Kit } from "@apps/demo/ui";
const { Thing, all } = Kit;
console.info(typeof Thing, typeof all.default);
`,
    });
    const app = {
      workspace: { workspaceRoot: root },
      getConfig: async () => ({ barrelImports: ["@apps/demo/ui"] }),
      getTsConfig: async () => ({ compilerOptions: { paths } }),
    };
    const barrels = await createBarrelImportsPlugin(app as never);
    const { outputs } = await Bun.build({
      entrypoints: [at("apps/demo/page.ts")],
      outdir: at("out"),
      plugins: [plugin(), barrels],
    });

    expect(printed(outputs[0].path)).toBe("function function");
  });

  test("a bundle without such a package stays as it was, and one free of side effects is still dropped", async () => {
    const { at, plugin } = await workspace({
      "node_modules/pure/package.json": '{ "name": "pure", "sideEffects": false }',
      "node_modules/pure/index.js": marked,
      "apps/demo/ui/pure.ts": 'export { default as pure } from "pure";\nexport const used = "page";\n',
      "apps/demo/pure.ts": 'import { used } from "./ui/pure";\nconsole.info(used);\n',
      "apps/demo/value.ts": 'import value from "value";\nimport es from "es-module";\nconsole.info(value, es);\n',
      "apps/demo/text.ts": 'import text from "with-default/index.js" with { type: "text" };\nconsole.info(text);\n',
    });
    const textOf = async (file: string, plugins: Bun.BunPlugin[]) =>
      await (await Bun.build({ entrypoints: [at(file)], plugins })).outputs[0].text();

    for (const file of ["apps/demo/value.ts", "apps/demo/text.ts"])
      expect(await textOf(file, [plugin()])).toBe(await textOf(file, []));
    expect(await textOf("apps/demo/pure.ts", [plugin()])).not.toContain("loads");
  });

  test("a package that is not installed or cannot be read fails at the same place as before", async () => {
    const { root, at, plugin } = await workspace({
      "node_modules/broken/package.json": '{ "main": "index.js" }',
      "node_modules/broken/index.js": "exports.__esModule = true;\nexports.default = = 1;\n",
      "node_modules/optional/package.json": '{ "main": "index.js" }',
      "node_modules/optional/index.js":
        'try {\n  module.exports = require("absent");\n} catch {\n  module.exports = { other: "without" };\n}\n',
      "apps/demo/absent.ts": 'import absent from "absent";\nconsole.info(absent);\n',
      "apps/demo/broken.ts": 'import broken from "broken";\nconsole.info(broken);\n',
      "apps/demo/optional.ts": `import { other } from "optional";
console.info(other, await import("absent").catch(() => "caught"));
`,
    });
    const said = async (file: string, plugins: Bun.BunPlugin[]) => {
      const { logs } = await Bun.build({ entrypoints: [at(file)], plugins, throw: false });
      return logs.map(
        ({ message, position }) => `${path.relative(root, position?.file ?? "")}:${position?.line} ${message}`,
      );
    };
    const { outputs } = await Bun.build({
      entrypoints: [at("apps/demo/optional.ts")],
      outdir: at("out"),
      plugins: [plugin()],
    });

    expect(printed(outputs[0].path)).toBe("without caught");
    for (const file of ["apps/demo/absent.ts", "apps/demo/broken.ts"]) {
      const before = await said(file, []);
      expect(before).toHaveLength(1);
      expect(await said(file, [plugin()])).toEqual(before);
    }
  });

  test("the same files give the same bundle from two folders", async () => {
    const [text, other] = await Promise.all(
      [workspace(), workspace()].map(async (made) => {
        const { at, plugin } = await made;
        const { outputs } = await Bun.build({
          entrypoints: [at("apps/demo/entry.ts")],
          minify: true,
          plugins: [plugin()],
        });
        return await outputs[0].text();
      }),
    );

    expect(text).toBe(other);
  });

  test("a chain of imports names the package's file, and not the module made beside it", async () => {
    const { root, at, plugin } = await workspace({
      "apps/demo/page.ts": 'import thing from "with-default";\nconsole.info(thing);\n',
    });
    const { metafile } = await Bun.build({
      entrypoints: [at("apps/demo/page.ts")],
      metafile: true,
      plugins: [plugin()],
    });
    if (!metafile) throw new Error("the build gave no metafile");
    const target = Object.keys(metafile.inputs).find((input) => input.endsWith("with-default/index.js")) ?? "";
    const graph = new RscImportGraph(metafile, root);

    expect(graph.chain(target).some(({ input }) => RuntimeImports.isStandIn(input))).toBe(true);
    expect(graph.lines(graph.chain(target))).toEqual(["  apps/demo/page.ts", "  → node_modules/with-default/index.js"]);
  });

  test("every bundle of an app's files goes through it", async () => {
    const { root, app } = track(await createTempApp("portal"));
    const page = path.join(root, "apps/portal/page/_index.tsx");
    await writeText(page, "export default () => null;\n");
    const bundled: string[][] = [];
    const build = spyOn(Bun, "build").mockImplementation(async ({ plugins = [] }) => {
      bundled.push(plugins.map(({ name }) => name));
      return { success: false, outputs: [], logs: [] } as unknown as Bun.BuildOutput;
    });
    const target = BuildTarget.production(app);
    const worker = {
      workspaceRoot: root,
      outdir: root,
      define: {},
      development: false,
      conditions: [],
      minify: true,
    };
    try {
      await Promise.allSettled([
        new PagesBundleBuilder(app, target, [{ key: "./_index.tsx", moduleAbsPath: page }]).build(),
      ]);
      await Promise.allSettled([new ClientEntriesBundler({ app, entries: [page], buildTarget: target }).bundle()]);
      await writeText(
        page,
        "new Worker(new URL(import.meta.url));\nself.onmessage = () => undefined;\nexport default () => null;\n",
      );
      const outputs = new Map([[path.join(root, "chunk.js"), { entryPoint: page }]]);
      await Promise.allSettled([WorkerChunks.seal(outputs as never, new Set(), (entry) => entry, worker)]);
    } finally {
      build.mockRestore();
    }

    expect(bundled).toHaveLength(3);
    for (const plugins of [...bundled, CsrBundle.options(target).plugins.map(({ name }) => name)])
      expect(plugins).toContain("akan-runtime-imports");
  });
});
