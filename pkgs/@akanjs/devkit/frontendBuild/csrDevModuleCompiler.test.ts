import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { compiledFromEsm, toESM } from "akanjs/server/hmr/browser/csrInterop";
import type { App } from "../command";
import { printedInOwnProcess, tempDirs } from "../test/testHelpers";
import { CsrDevModuleCompiler } from "./csrDevModuleCompiler";
import { CsrDevPaths } from "./csrDevPaths";
import { CsrDevResolver } from "./csrDevResolver";
import type { CsrDevCompiledModule, CsrDevContext } from "./csrDevTypes";
import { VendorFileImports } from "./vendorFileImports";

const context: CsrDevContext = {
  pageEntries: [],
  basePaths: [],
  htmlBasePaths: [],
  define: {},
  optimizeImports: [],
  configKey: "key",
  refreshFile: null,
};

//? esbuild's own interop helpers, as a pre-bundled chunk ships them (@mermaid-js/parser's dist/chunks).
const prebundled = `var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __reExport = (target, mod, secondTarget) => (__copyProps(target, mod, "default"), secondTarget && __copyProps(secondTarget, mod, "default"));
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target, mod));
var parts = {};
__reExport(parts, { a: 1 });
var wrapped = __toESM({ b: 2 });
export { parts, wrapped };
`;

//? The development checks jotai's and zustand's ESM builds ship, as written in jotai/esm/vanilla.mjs.
const jotai = `let keyCount = 0;
export function atom(read) {
  const key = \`atom\${++keyCount}\`;
  return {
    read,
    toString() {
      return (import.meta.env ? import.meta.env.MODE : void 0) !== "production" && this.debugLabel ? key + ":" + this.debugLabel : key;
    },
  };
}
`;
const zustand = `export const devtools = (fn) => (import.meta.env ? import.meta.env.MODE : void 0) !== "production" ? "dev" : fn;
`;

describe("CsrDevModuleCompiler", () => {
  let root: string;
  const origin = "http://localhost:8283";
  const file = (relative: string) => path.join(root, relative);
  const logged: string[] = [];
  const compile = async (
    relative: string | string[],
    { prepass = false, ...page }: { prepass?: boolean } & Partial<CsrDevContext> = {},
  ) => {
    const files = (Array.isArray(relative) ? relative : [relative]).map(file);
    const paths = new CsrDevPaths(root);
    const pageContext = { ...context, ...page };
    const resolver = new CsrDevResolver({ paths, context: pageContext, entryFiles: prepass ? files : [] });
    if (prepass) await resolver.prepass();
    const compiler = new CsrDevModuleCompiler({
      app: { verbose: () => undefined, logger: { error: (message: string) => logged.push(message) } } as unknown as App,
      paths,
      resolver,
      context: pageContext,
      outDir: file("out"),
      routePrefix: "/_akan/registry/",
    });
    return { resolver, ...(await compiler.compile(files, new Set())) };
  };
  //? As the page runs a factory: a classic script whose only globals are the runtime and the window.
  const run = (module: CsrDevCompiledModule | undefined, imported: Record<string, unknown> = {}) => {
    const helpers = new Map<string, Record<string, unknown>>();
    const akan = {
      defineHelpers: (hash: string, define: () => Record<string, unknown>) => helpers.set(hash, define()),
      helpers: (hash: string) => helpers.get(hash),
      compiledFromEsm,
      toESM,
    };
    if (module?.helpers) new Function("__akan", module.helpers.definition)(akan);
    const factory = new Function("__akan", "self", `return (${module?.factory});`)(akan, {
      location: { href: `${origin}/en/dashboard` },
    });
    const record = { exports: {} as Record<string, unknown> };
    factory.call(
      record.exports,
      (id: string) => imported[id] ?? {},
      record,
      record.exports,
      () => undefined,
      () => (type: unknown) => type,
      async () => ({}),
    );
    return record.exports;
  };

  beforeAll(async () => {
    root = CsrDevPaths.realpath(await mkdtemp(path.join(os.tmpdir(), "akan-csr-dev-compiler-")));
    await Bun.write(file("node_modules/prebundled/chunk.mjs"), prebundled);
    await Bun.write(file("node_modules/bare-reexport/index.mjs"), "export const parts = __reExport({}, { a: 1 });\n");
    await Bun.write(file("node_modules/bare-toesm/index.mjs"), "export const wrapped = __toESM({ b: 2 });\n");
    await Bun.write(file("node_modules/jotai/esm/vanilla.mjs"), jotai);
    await Bun.write(file("node_modules/zustand/esm/middleware.mjs"), zustand);
    await Bun.write(
      file("apps/demo/ui/meta.ts"),
      [
        "export const url = import.meta.url;",
        "export const env = import.meta.env;",
        'export const asset = new URL("./x.wasm", import.meta.url).href;',
        'export const label = "import.meta.env";',
        "",
      ].join("\n"),
    );
    //? The shape of an app's useClient.ts: a macro whose module graph reaches server code that reads import.meta.
    await Bun.write(
      file("apps/demo/lib/macroDep.ts"),
      'import { createRequire } from "node:module";\nconst req = createRequire(import.meta.url);\nexport const depUrl = import.meta.url;\nexport const hasRequire = typeof req;\n',
    );
    await Bun.write(
      file("apps/demo/lib/macro.ts"),
      'import { depUrl, hasRequire } from "./macroDep";\nexport const serialized = () => ({ depUrl, hasRequire });\n',
    );
    await Bun.write(
      file("apps/demo/lib/useClient.ts"),
      [
        'import { used } from "barrel";',
        'import { serialized } from "./macro" with { type: "macro" };',
        "export const signal = serialized();",
        "export const own = import.meta.url;",
        'export const label = "import.meta.url";',
        "export const barrel = used;",
        "",
      ].join("\n"),
    );
    await Bun.write(file("node_modules/with-bin/index.mjs"), "#!/usr/bin/env node\nexport const a = 1;\n");
    await Bun.write(file("node_modules/awaits/index.mjs"), "export const a = await Promise.resolve(1);\n");
    await Bun.write(file("apps/demo/ui/awaits.ts"), "export const a = await Promise.resolve(1);\n");
    await Bun.write(
      file("node_modules/barrel/package.json"),
      JSON.stringify({
        name: "barrel",
        type: "module",
        main: "index.js",
        sideEffects: false,
        imports: {
          "#where": { node: "./where.node.js", default: "./where.browser.js" },
          "#other": { node: "./other.node.js", default: "./other.browser.js" },
        },
      }),
    );
    await Bun.write(
      file("node_modules/barrel/index.js"),
      'export { used } from "./used.js";\nexport { unused } from "./unused.js";\nexport { other } from "#other";\n',
    );
    await Bun.write(file("node_modules/barrel/used.js"), "export const used = 1;\n");
    await Bun.write(
      file("node_modules/barrel/unused.js"),
      'import { where } from "#where";\nexport const unused = where;\n',
    );
    await Bun.write(
      file("node_modules/barrel/where.node.js"),
      'import path from "node:path";\nexport const where = path.sep;\n',
    );
    await Bun.write(file("node_modules/barrel/where.browser.js"), 'export const where = "browser";\n');
    await Bun.write(
      file("node_modules/barrel/other.node.js"),
      'import path from "node:path";\nexport const other = path.sep;\n',
    );
    await Bun.write(file("node_modules/barrel/other.browser.js"), 'export const other = "browser";\n');
    await Bun.write(file("apps/demo/entry.ts"), 'import { used } from "barrel";\nexport const run = used;\n');
    await Bun.write(
      file("node_modules/inspectish/package.json"),
      JSON.stringify({ name: "inspectish", main: "index.js", browser: { "./util.inspect.js": false, fs: false } }),
    );
    await Bun.write(
      file("node_modules/inspectish/index.js"),
      'var inspect = require("./util.inspect");\nvar fs = require("fs");\nmodule.exports = { inspect, fs };\n',
    );
    await Bun.write(file("node_modules/inspectish/util.inspect.js"), 'module.exports = require("util").inspect;\n');
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("answers the model runtime marker with the context's source, in an installed package and in app code", async () => {
    const markers = ["node_modules/akanjs/ui/modelRuntime.ts", "pkgs/akanjs/ui/modelRuntime.ts"].map(file);
    for (const marker of markers) await Bun.write(marker, "export {};\n");
    await Bun.write(file("apps/demo/lib/st.ts"), 'export const st = "store";\n');
    const paths = new CsrDevPaths(root);
    const modelRuntime = `import ${JSON.stringify(file("apps/demo/lib/st.ts"))};\n`;
    const compiler = new CsrDevModuleCompiler({
      app: { verbose: () => undefined, logger: { error: (message: string) => logged.push(message) } } as unknown as App,
      paths,
      resolver: new CsrDevResolver({ paths, context, entryFiles: [] }),
      context: { ...context, modelRuntime },
      outDir: file("out"),
      routePrefix: "/_akan/registry/",
    });

    const { modules } = await compiler.compile(markers, new Set());

    for (const marker of markers)
      expect(modules.find((module) => module.file === marker)?.deps).toEqual([file("apps/demo/lib/st.ts")]);
    expect(modules.map((module) => module.file)).toContain(file("apps/demo/lib/st.ts"));
  });

  test("a file the page's vendor holds is no module of the registry: a page loads one copy of it", async () => {
    const sources = {
      "client/held.ts":
        "let held = 0;\nexport const hold = (next: number) => {\n  held = next;\n};\nexport const heldNow = () => held;\n",
      "client/own.ts": "export const own = 1;\n",
      "client/index.ts": 'export { hold } from "./held";\n',
      "server/vendor/akanjs-client.ts": 'export * from "akanjs/client";\nexport * from "../../client/held";\n',
      "ui/Panel.ts": [
        'import { hold } from "akanjs/client";',
        'import { heldNow } from "../client/held";',
        'import { own } from "../client/own";',
        "export const panel = (next: number) => {",
        "  hold(next);",
        "  return [heldNow(), own];",
        "};",
        "",
      ].join("\n"),
    };
    for (const [name, source] of Object.entries(sources)) await Bun.write(file(`pkgs/holding/${name}`), source);
    const vendorFiles = new VendorFileImports(file("pkgs/holding"), ["akanjs/client"]);

    const { modules } = await compile("pkgs/holding/ui/Panel.ts", {
      externals: vendorFiles.specifiers,
      vendorFiles,
    });

    expect(modules.map(({ id }) => id).sort()).toEqual(["pkgs/holding/client/own.ts", "pkgs/holding/ui/Panel.ts"]);
    const moduleOf = (id: string) => modules.find((module) => module.id === id);
    const page = run(moduleOf("pkgs/holding/ui/Panel.ts"), {
      "vendor:akanjs/client": await import(file("pkgs/holding/client/held.ts")),
      "akan-module:pkgs/holding/client/own.ts": run(moduleOf("pkgs/holding/client/own.ts")),
    });
    expect((page.panel as (next: number) => unknown)(7)).toEqual([7, 1]);
  });

  test("a pre-bundled file keeps its own __reExport and __toESM, which Bun leaves in place of its own", async () => {
    const { modules } = await compile("node_modules/prebundled/chunk.mjs");
    const [module] = modules;
    expect(module?.id).toBe("node_modules/prebundled/chunk.mjs");
    const factory = module?.factory ?? "";
    expect(factory).toContain("var __reExport = (target, mod, secondTarget) => (");
    expect(factory).toContain("var __toESM = (mod, isNodeMode, target) => (");
    expect(factory).not.toContain("__akan.reExport");
    expect(factory).not.toContain("__akan.toESM");
    expect(factory).not.toContain("__akanMeta");
    expect(run(module)).toMatchObject({ parts: { a: 1 }, wrapped: { b: 2 } });
  });

  test("a package marked __esModule by its own hand is its default without one, and a module compiled here is not", async () => {
    const compiledBy =
      'var __toCommonJS = (from) => Object.defineProperty({ ...from }, "__esModule", { value: true });\n';
    await Promise.all([
      Bun.write(file("node_modules/marked/index.js"), `${compiledBy}module.exports = __toCommonJS({ a: 1 });\n`),
      Bun.write(file("apps/demo/ui/plain.ts"), "export const a = 1;\n"),
      Bun.write(
        file("apps/demo/ui/takes.ts"),
        'import marked from "marked";\nimport * as plain from "./plain";\nexport const taken = [marked, Object.keys(plain)];\n',
      ),
    ]);
    const { modules } = await compile("apps/demo/ui/takes.ts");
    const moduleOf = (id: string) => modules.find((module) => module.id === id);
    const ids = ["node_modules/marked/index.js", "apps/demo/ui/plain.ts"];
    const imported = Object.fromEntries(ids.map((id) => [`akan-module:${id}`, run(moduleOf(id))]));

    expect(run(moduleOf("apps/demo/ui/takes.ts"), imported).taken).toEqual([{ a: 1 }, ["a"]]);
  });

  test.each([
    ["__reExport", "node_modules/bare-reexport/index.mjs"],
    ["__toESM", "node_modules/bare-toesm/index.mjs"],
  ])("a %s call with no definition anywhere still stops the build", async (name, relative) => {
    await expect(compile(relative)).rejects.toThrow(`Bun's ${name} helper no longer reads`);
  });

  test("jotai's and zustand's import.meta.env checks run as a classic script and take the ESM bundle's branch", async () => {
    const [{ modules: jotaiModules }, { modules: zustandModules }] = await Promise.all([
      compile("node_modules/jotai/esm/vanilla.mjs"),
      compile("node_modules/zustand/esm/middleware.mjs"),
    ]);
    const [jotaiModule] = jotaiModules;
    const [zustandModule] = zustandModules;
    expect(jotaiModule?.factory).not.toContain("import.meta");
    expect(zustandModule?.factory).not.toContain("import.meta");
    const labeled = Object.assign((run(jotaiModule).atom as (read: unknown) => object)(null), { debugLabel: "count" });
    expect(String(labeled)).toBe("atom1:count");
    expect((run(zustandModule).devtools as (fn: unknown) => unknown)("prod")).toBe("dev");
  });

  test("an app module reads import.meta as a browser module does, on its own path and with no env", async () => {
    const [module] = (await compile("apps/demo/ui/meta.ts")).modules;
    expect(module?.factory).not.toContain("file://");
    expect(run(module)).toEqual({
      url: `${origin}/apps/demo/ui/meta.ts`,
      env: undefined,
      asset: `${origin}/apps/demo/ui/x.wasm`,
      label: "import.meta.env",
    });
  });

  test("a macro runs with its modules' own import.meta, and the file importing it still reads the browser's", async () => {
    const { modules } = await compile("apps/demo/lib/useClient.ts", { prepass: true });
    const module = modules.find((compiled) => compiled.id === "apps/demo/lib/useClient.ts");
    expect(module?.deps.some((dep) => dep.includes(`${path.join("node_modules", "barrel")}${path.sep}`))).toBe(true);
    expect(run(module)).toMatchObject({
      signal: { depUrl: Bun.pathToFileURL(file("apps/demo/lib/macroDep.ts")).href, hasRequire: "function" },
      own: `${origin}/apps/demo/lib/useClient.ts`,
      label: "import.meta.url",
    });
  });

  test("a file or re-export the browser build tree-shook away resolves with the browser condition", async () => {
    const { modules, resolver } = await compile("apps/demo/entry.ts", { prepass: true });
    const ids = modules.map((module) => module.id);
    expect(ids).toContain("node_modules/barrel/unused.js");
    expect(ids).toContain("node_modules/barrel/where.browser.js");
    expect(ids).not.toContain("node_modules/barrel/where.node.js");
    expect(ids).toContain("node_modules/barrel/other.browser.js");
    expect(ids).not.toContain("node_modules/barrel/other.node.js");
    expect([...resolver.fallbacks]).toEqual([]);
  });

  test("what a package's browser field maps to false is an empty stub, not the file or the Node built-in", async () => {
    const { modules } = await compile("node_modules/inspectish/index.js");
    expect(modules.map((module) => module.id)).toEqual(["node_modules/inspectish/index.js"]);
    expect(modules[0]?.deps.sort()).toEqual(["stub:empty:fs", "stub:empty:node_modules/inspectish/util.inspect.js"]);
  });

  test("a package's #! line is a comment in its factory, so the package loads", async () => {
    const [module] = (await compile("node_modules/with-bin/index.mjs")).modules;
    expect(module?.factory).not.toContain("#!");
    expect(run(module)).toEqual({ a: 1 });
  });

  test("a package file Bun cannot build as CommonJS is left out, named in the log, and the rest still builds", async () => {
    logged.length = 0;
    const { modules } = await compile(["node_modules/awaits/index.mjs", "node_modules/zustand/esm/middleware.mjs"]);
    const left = modules.find((module) => module.id === "node_modules/awaits/index.mjs");
    expect(modules.map((module) => module.id)).toContain("node_modules/zustand/esm/middleware.mjs");
    expect(left?.deps).toEqual([]);
    expect(() => run(left)).toThrow(
      "[akan-csr] node_modules/awaits/index.mjs was left out of the dev registry: a top-level await",
    );
    expect(logged).toEqual([
      expect.stringContaining(
        "[csr-dev] node_modules/awaits/index.mjs is left out of the dev registry: a top-level await",
      ),
    ]);
    expect(logged[0]).toContain("(node_modules/awaits/index.mjs:1)");
  });

  test("app code Bun cannot build as CommonJS still fails the build with Bun's messages", async () => {
    const failure = await compile("apps/demo/ui/awaits.ts").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AggregateError);
    expect(String((failure as AggregateError).errors[0])).toContain("Top-level await is currently not supported");
  });
});

describe("CsrDevModuleCompiler barrel narrowing", () => {
  let root: string;
  const file = (relative: string) => path.join(root, relative);
  const paths = { "@apps/*": ["./apps/*"], "@libs/*": ["./libs/*"] };
  const compile = async (relative: string, { prepass }: { prepass: boolean }) => {
    const narrowing = { ...context, barrelImports: ["@apps/demo/client"] };
    const devPaths = new CsrDevPaths(root);
    const resolver = new CsrDevResolver({ paths: devPaths, context: narrowing, entryFiles: [file(relative)] });
    if (prepass) await resolver.prepass();
    const compiler = new CsrDevModuleCompiler({
      app: {
        verbose: () => undefined,
        logger: { error: () => undefined },
        workspace: { workspaceRoot: root },
        getTsConfig: async () => ({ compilerOptions: { paths } }),
      } as unknown as App,
      paths: devPaths,
      resolver,
      context: narrowing,
      outDir: file("out"),
      routePrefix: "/_akan/registry/",
    });
    return await compiler.compile([file(relative)], new Set(), { refusePrepass: !prepass });
  };

  beforeAll(async () => {
    root = CsrDevPaths.realpath(await mkdtemp(path.join(os.tmpdir(), "akan-csr-dev-barrels-")));
    await Bun.write(file("tsconfig.json"), JSON.stringify({ compilerOptions: { baseUrl: ".", paths } }));
    await Bun.write(
      file("apps/demo/client.ts"),
      [
        'export * as cnst from "./lib/cnst";',
        'export { msg, usePage } from "./lib/useClient";',
        'export { st, RootStore } from "./lib/st";',
        'export { Memo } from "./lib/memo";',
        'export { Other } from "./lib/other";',
        "",
      ].join("\n"),
    );
    await Bun.write(file("apps/demo/lib/cnst.ts"), "export const Sample = 1;\n");
    await Bun.write(file("apps/demo/lib/useClient.ts"), "export const msg = 1;\nexport const usePage = () => msg;\n");
    await Bun.write(file("apps/demo/lib/st.ts"), "export class RootStore {}\nexport const st = new RootStore();\n");
    for (const name of ["Memo", "Other"]) {
      await Bun.write(
        file(`apps/demo/lib/${name.toLowerCase()}/index.ts`),
        `import * as Zone from "./${name}.Zone";\nexport const ${name} = { Zone };\n`,
      );
      await Bun.write(
        file(`apps/demo/lib/${name.toLowerCase()}/${name}.Zone.tsx`),
        `export const Card = () => "${name}";\n`,
      );
    }
    await Bun.write(
      file("apps/demo/page/home.tsx"),
      'import { Memo, st } from "@apps/demo/client";\nexport const Page = () => [Memo.Zone.Card, st];\n',
    );
    await Bun.write(
      file("apps/demo/page/added.tsx"),
      'import { Other } from "@apps/demo/client";\nexport const Page = () => Other.Zone.Card;\n',
    );
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("a page compiles the client runtime, the store and the modules it names, never the barrel or another module", async () => {
    const { modules } = await compile("apps/demo/page/home.tsx", { prepass: true });
    const ids = modules.map((module) => module.id).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    expect(ids).toEqual([
      "apps/demo/lib/memo/Memo.Zone.tsx",
      "apps/demo/lib/memo/index.ts",
      "apps/demo/lib/st.ts",
      "apps/demo/lib/useClient.ts",
      "apps/demo/page/home.tsx",
    ]);
    const page = modules.find((module) => module.id === "apps/demo/page/home.tsx");
    const [sourceContent] = (JSON.parse(page?.sourceMap ?? "{}") as { sourcesContent?: string[] }).sourcesContent ?? [];
    expect(sourceContent?.split("\n")).toHaveLength(3);
    expect(sourceContent).toContain('import "../lib/useClient.ts"; import "../lib/st.ts";');
  });

  test("a save that adds a barrel import compiles without the resolution build a new bare import needs", async () => {
    const { modules, unresolved } = await compile("apps/demo/page/added.tsx", { prepass: false });

    expect(unresolved).toEqual([]);
    expect(modules.map((module) => module.id).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "apps/demo/lib/other/Other.Zone.tsx",
      "apps/demo/lib/other/index.ts",
      "apps/demo/lib/st.ts",
      "apps/demo/lib/useClient.ts",
      "apps/demo/page/added.tsx",
    ]);
  });
});

describe("CsrDevModuleCompiler loading per module", () => {
  const makeTempRoot = tempDirs("akan-csr-dev-descriptors-");

  test("answers each module piece's macro with descriptors read from the signal once, in a process of its own", async () => {
    const root = CsrDevPaths.realpath(await makeTempRoot());
    const readsFile = path.join(root, "reads.txt");
    await Bun.write(readsFile, "");
    await Bun.write(
      path.join(root, "apps/demo/lib/sig.ts"),
      `import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(readsFile)}, "read\\n");
const serialized = Object.fromEntries(["draft", "tally"].map((name) => [name, { endpoint: { [\`\${name}Of\`]: { type: "query", args: [], returns: { refName: \`\${name}-descriptor-ref\` } } } }]));
export const fetch = { ownSerializedSignal: serialized };
export const getSerializedSignalOf = (name: string) => (name === "base" ? {} : { [name]: serialized[name] });
`,
    );
    const pieceOf = (name: string) => path.join(root, `apps/demo/lib/__client/${name}.fetch.ts`);
    const macro = 'import { getSerializedSignalOf } from "../sig" with { type: "macro" };\n';
    await Bun.write(pieceOf("tally"), `${macro}export const tally = getSerializedSignalOf("tally");\n`);
    await Bun.write(
      pieceOf("draft"),
      `${macro}import { tally } from "./tally.fetch";\nexport const descriptors = [getSerializedSignalOf("draft"), tally];\n`,
    );
    const piece = pieceOf("draft");
    const dir = JSON.stringify(import.meta.dir);

    const compiled = (await printedInOwnProcess(
      `
const path = await import("node:path");
const { CsrDevModuleCompiler } = await import(path.join(${dir}, "csrDevModuleCompiler.ts"));
const { CsrDevPaths } = await import(path.join(${dir}, "csrDevPaths.ts"));
const { CsrDevResolver } = await import(path.join(${dir}, "csrDevResolver.ts"));
const { SignalDescriptors } = await import(path.join(${dir}, "../transforms/signalDescriptors.ts"));
const [root, piece] = ${JSON.stringify([root, piece])};
let answered = 0;
const inline = SignalDescriptors.prototype.inline;
SignalDescriptors.prototype.inline = async function (...args) {
  const contents = await inline.apply(this, args);
  if (contents !== null) answered += 1;
  return contents;
};
const logged = [];
const context = {
  ...${JSON.stringify(context)},
  routeRuntime: { scopes: ["apps/demo"], redirectOf: () => null, transform: () => null },
};
const paths = new CsrDevPaths(root);
const compiler = new CsrDevModuleCompiler({
  app: {
    verbose: () => undefined,
    logger: { error: (message) => logged.push(message), warn: (message) => logged.push(message) },
    workspace: { workspaceRoot: root },
  },
  paths,
  resolver: new CsrDevResolver({ paths, context, entryFiles: [] }),
  context,
  outDir: path.join(root, "out"),
  routePrefix: "/_akan/registry/",
});
const { modules } = await compiler.compile([piece], new Set());
console.log(JSON.stringify({ answered, logged, factories: modules.map(({ factory }) => factory) }));
`,
      root,
    )) as { answered: number; logged: string[]; factories: string[] };

    expect({ answered: compiled.answered, logged: compiled.logged }).toEqual({ answered: 2, logged: [] });
    expect(compiled.factories.join("\n")).toContain("draft-descriptor-ref");
    expect(compiled.factories.join("\n")).toContain("tally-descriptor-ref");
    expect(await Bun.file(readsFile).text()).toBe("read\n");
  }, 30_000);
});
