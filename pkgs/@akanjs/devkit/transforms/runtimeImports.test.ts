import { describe, expect, spyOn, test } from "bun:test";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { BuildTarget } from "../frontendBuild/buildTarget";
import { ClientEntriesBundler } from "../frontendBuild/clientEntriesBundler";
import { CsrBundle } from "../frontendBuild/csrBundle";
import { PagesBundleBuilder } from "../frontendBuild/pagesBundleBuilder";
import { WorkerChunks } from "../frontendBuild/workerChunks";
import { createTempApp, tempDirs, tempRoots, writeText } from "../test/testHelpers";
import { RuntimeImports } from "./runtimeImports";

const makeTempRoot = tempDirs("akan-runtime-imports-");
const track = tempRoots();

const marked = [
  'Object.defineProperty(exports, "__esModule", { value: true });',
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
};
const names = Object.keys(packages);
const kindOf = `const kindOf = (value: unknown) => (typeof value === "string" ? value : typeof value);\n`;
const taking = `${names
  .map(
    (name, index) => `import whole${index} from "${name}";
import both${index}, { other as other${index} } from "${name}";
import * as all${index} from "${name}";
import { default as named${index} } from "${name}";
`,
  )
  .join("")}import * as again from "./again";
${kindOf}export const taken = async () => [
${names
  .map(
    (name, index) =>
      `  ["${name}", whole${index}, both${index}, other${index}, all${index}.default, named${index}, again.again${index}, (await import("${name}")).default].map(kindOf),`,
  )
  .join("\n")}
];
`;

const workspace = async () => {
  const root = await realpath(await makeTempRoot());
  const at = (file: string) => path.join(root, file);
  const again = names.map((name, index) => `export { default as again${index} } from "${name}";\n`).join("");
  const files: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(packages).flatMap(([name, held]) => [
        [`node_modules/${name}/package.json`, `{ "name": "${name}", "main": "index.js" }`],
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
import own from "with-default";
console.info(JSON.stringify([typeof own, await near(), await far()]));
`,
  };
  await Promise.all(Object.entries(files).map(([file, source]) => writeText(at(file), source)));
  return { root, entry: at("apps/demo/entry.ts") };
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
      const { root, entry } = await workspace();
      const bundled = async (plugins: Bun.BunPlugin[]) => {
        const outdir = path.join(root, `out-${plugins.length}`);
        const { outputs } = await Bun.build({ entrypoints: [entry], outdir, target, splitting, plugins });
        return printed(outputs.find(({ kind }) => kind === "entry-point")?.path ?? "");
      };
      const run = printed(entry);

      expect(JSON.parse(run)[1]).toEqual([
        ["with-default", "function", "function", "other", "function", "function", "function", "function"],
        ["no-default", "object", "object", "other", "object", "object", "object", "object"],
        ["value", "function", "function", "other", "function", "function", "function", "function"],
        ["forwards", "object", "object", "other", "object", "object", "object", "object"],
        ["forwards-default", "function", "function", "other", "function", "function", "function", "function"],
      ]);
      expect(await bundled([])).not.toBe(run);
      expect(await bundled([RuntimeImports.plugin()])).toBe(run);
    },
  );

  test("a file importing no package whole is bundled as before, and one free of side effects is still dropped", async () => {
    const { root } = await workspace();
    const at = (file: string) => path.join(root, "apps/demo", file);
    await Promise.all([
      writeText(at("package.json"), '{ "name": "demo", "type": "module", "sideEffects": false }'),
      writeText(at("ui/barrel.ts"), 'export { used } from "./used";\nexport { unused } from "./unused";\n'),
      writeText(at("ui/used.ts"), 'import thing from "with-default";\nexport const used = thing;\n'),
      writeText(
        at("ui/unused.ts"),
        'import thing from "value";\nglobalThis.leftOut = thing;\nexport const unused = 1;\n',
      ),
      writeText(at("ui/named.ts"), 'import { other } from "with-default";\nexport const named = other;\n'),
      writeText(at("named.ts"), 'import { named } from "./ui/named";\nconsole.info(named);\n'),
      writeText(at("page.ts"), 'import { used } from "./ui/barrel";\nconsole.info(used());\n'),
    ]);
    const textOf = async (file: string, plugins: Bun.BunPlugin[]) =>
      await (await Bun.build({ entrypoints: [at(file)], plugins })).outputs[0].text();

    expect(await textOf("named.ts", [RuntimeImports.plugin()])).toBe(await textOf("named.ts", []));
    expect(await textOf("page.ts", [RuntimeImports.plugin()])).not.toContain("leftOut");
  });

  test.each([
    'import X from "pkg";',
    'import X, { y } from "@scope/pkg/sub";',
    'import X, * as all from "pkg";',
    'import * as all from "pkg";',
    'import {\n  y,\n  default as X,\n} from "pkg";',
    'export { default } from "pkg";',
    'export { default as X } from "pkg";',
    'export * as all from "pkg";',
    'const load = () => import("pkg");',
    'const load = () => import(/* late */ "pkg");',
    'import type from "pkg";',
    'import { a } from "./a"\nimport X from "pkg"',
    'export type A = { b: 1 }\nimport X from "pkg"',
  ])("%j may mean two things", (source) => {
    expect(RuntimeImports.takesPackageWhole(source)).toBe(true);
  });

  test.each([
    'import { y } from "pkg";',
    'import type X from "pkg";',
    'import type { default as X } from "./x";',
    'import "pkg";',
    'import X from "./x";',
    'import X from "../x";',
    'import X from "@libs/kit/ui";',
    'import X from "@apps/demo/ui";',
    'import * as all from "akanjs/ui";',
    'import fs from "node:fs";',
    'import * as sqlite from "bun:sqlite";',
    'const load = () => import("./x");',
    "const load = (name: string) => import(name);",
  ])("%j means one", (source) => {
    expect(RuntimeImports.takesPackageWhole(source)).toBe(false);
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
    const worker = { outdir: root, define: {}, development: false, conditions: [], minify: true };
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
