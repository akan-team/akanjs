import { describe, expect, test } from "bun:test";
import { cp, readdir, rename, rm, truncate, utimes } from "node:fs/promises";
import path from "node:path";
import { CSR_DEV_MANIFEST_FILE, csrDevModuleFile } from "akanjs/server/hmr/csrDevManifest";
import type { App } from "../command";
import { tempDirs, writeText } from "../test/testHelpers";
import { BuildTarget } from "./buildTarget";
import { CsrDevPaths } from "./csrDevPaths";
import type { CsrDevResolver } from "./csrDevResolver";
import type { CsrDevContext, CsrDevGraph } from "./csrDevTypes";
import { DevRegistryBundler } from "./devRegistryBundler";

const makeTempRoot = tempDirs("akan-kept-registry-");
const paths = { "@apps/*": ["./apps/*"] };
const published = new Date("1985-10-26T08:15:00Z");

class Registry extends DevRegistryBundler {
  readonly reloadsOnEntryChange = false;
  readonly compiled: string[] = [];
  readonly #entry: string;
  readonly #settings: Partial<CsrDevContext>;

  constructor(root: string, dirName: string, settings: Partial<CsrDevContext>) {
    const app = {
      workspace: { workspaceRoot: root },
      cwdPath: path.join(root, "apps/demo"),
      verbose: () => undefined,
      logger: { error: () => undefined },
      getTsConfig: async () => ({ compilerOptions: { paths } }),
    } as unknown as App;
    super(app, { target: BuildTarget.dev(app), dirName, routePrefix: "/_akan/registry/", library: true });
    this.#entry = path.join(root, "apps/demo/entry.ts");
    this.#settings = settings;
  }

  async context(): Promise<CsrDevContext> {
    return {
      pageEntries: [],
      basePaths: [],
      htmlBasePaths: [],
      define: {},
      optimizeImports: [],
      configKey: "key",
      refreshFile: null,
      ...this.#settings,
    };
  }

  async writeEntries() {
    return { files: { "": this.#entry }, changed: [] };
  }

  protected async rootFiles(entryFiles: string[]) {
    return entryFiles;
  }

  override async metadataFingerprint() {
    return "same";
  }

  override compiler(...args: [CsrDevContext, CsrDevResolver]) {
    const compiler = super.compiler(...args);
    const compile = compiler.compile.bind(compiler);
    compiler.compile = async (...options) => {
      const result = await compile(...options);
      this.compiled.push(...result.modules.map((module) => module.id));
      return result;
    };
    return compiler;
  }
}

const files = {
  "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", jsx: "react-jsx", paths } }),
  "apps/demo/package.json": '{ "name": "demo" }',
  "apps/demo/entry.ts":
    'import { card } from "./ui/card";\nimport { size } from "@apps/demo/size";\nconsole.log(card, size);\n',
  "apps/demo/ui/card.ts": 'import { pad } from "pad";\nexport const card = pad("card");\n',
  "apps/demo/size.ts": "export const size = 1;\n",
};
const pad = (text: string) => `export const pad = (value) => "${text}" + value;\n`;

const install = async (root: string, name: string, source: string, version = "1.0.0") => {
  const dir = path.join(root, "node_modules", name);
  await rm(dir, { recursive: true, force: true });
  await writeText(path.join(dir, "package.json"), JSON.stringify({ name, version, main: "index.js", type: "module" }));
  await writeText(path.join(dir, "index.js"), source);
  for (const file of ["package.json", "index.js"]) await utimes(path.join(dir, file), published, published);
};

const started = async (more: Record<string, string> = {}, settings: Partial<CsrDevContext> = {}) => {
  const root = CsrDevPaths.realpath(await makeTempRoot());
  const write = async (written: Record<string, string>) => {
    for (const [file, text] of Object.entries(written)) await writeText(path.join(root, file), text);
  };
  await write({ ...files, ...more });
  await install(root, "pad", pad("-"));
  const first = new Registry(root, "registry", settings);
  await first.update([]);
  const outDir = first.outDir;
  const codeIn = async (dir: string) => {
    const { vendorFile } = await Bun.file(path.join(dir, CSR_DEV_MANIFEST_FILE)).json();
    const app = await Bun.file(path.join(dir, "app.js")).text();
    return [app.replace(/"epoch":\d+/, ""), await Bun.file(path.join(dir, vendorFile)).text()];
  };
  //* What `akan start` leaves of the last server's registry, then the first build of the next one: it must hold what a
  //* build with nothing kept holds, whatever happened in between.
  const restart = async (next: Partial<CsrDevContext> = settings) => {
    await rm(path.join(outDir, CSR_DEV_MANIFEST_FILE), { force: true });
    const registry = new Registry(root, "registry", next);
    expect(await registry.update([])).toMatchObject({ generation: 1, reload: true, first: true });
    const clean = new Registry(root, "clean", next);
    await rm(clean.outDir, { recursive: true, force: true });
    await clean.update([]);
    expect(await codeIn(outDir)).toEqual(await codeIn(clean.outDir));
    return registry.compiled.sort();
  };
  const at = (file: string) => path.join(root, file);
  const graph = async () => (await Bun.file(path.join(outDir, "graph.json")).json()) as CsrDevGraph;
  return { root, outDir, first, write, restart, at, graph };
};

describe("KeptRegistryModules", () => {
  test("a start compiles nothing again while nothing moved, one after another", async () => {
    const { first, restart } = await started();

    expect(first.compiled).toHaveLength(4);
    expect(await restart()).toEqual([]);
    expect(await restart()).toEqual([]);
  });

  test("the modules a start keeps are no registry yet: nothing in them counts as held", async () => {
    const { first, outDir, at } = await started();

    expect(await first.holds([at("apps/demo/size.ts")])).toBe(true);
    await rm(path.join(outDir, CSR_DEV_MANIFEST_FILE));
    expect(await first.holds([at("apps/demo/size.ts")])).toBe(false);
  });

  test("a file edited while the server was off compiles alone, even one whose time the edit kept", async () => {
    const { write, restart, at } = await started();

    await write({ "apps/demo/ui/card.ts": 'import { pad } from "pad";\nexport const card = pad("edited");\n' });
    expect(await restart()).toEqual(["apps/demo/ui/card.ts"]);

    const { mtime } = await Bun.file(at("apps/demo/size.ts")).stat();
    await write({ "apps/demo/size.ts": "export const size = 2;\n" });
    await utimes(at("apps/demo/size.ts"), mtime, mtime);
    expect(await restart()).toEqual(["apps/demo/size.ts"]);
  });

  test("a branch switched there and back compiles nothing, though it moved every time", async () => {
    const { write, restart } = await started();

    await write(files);
    expect(await restart()).toEqual([]);
  });

  test("an import a new file takes over while the server was off resolves anew", async () => {
    const { write, restart, root } = await started();

    await write({ "apps/demo/ui/card.tsx": 'export const card = "taken over";\n' });
    expect(await restart()).toEqual(["apps/demo/entry.ts", "apps/demo/ui/card.tsx"]);

    await rename(path.join(root, "apps/demo/ui/card.tsx"), path.join(root, "apps/demo/ui/card.mts"));
    expect(await restart()).toEqual(["apps/demo/entry.ts", "apps/demo/ui/card.mts"]);
  });

  test("a package installed anew compiles again, though its files keep the time they were published with", async () => {
    const { root, restart } = await started();

    await install(root, "pad", pad("+"));
    expect(await restart()).toEqual(["apps/demo/ui/card.ts", "node_modules/pad/index.js"]);
  });

  test("a package installed nearer to its importer takes the import over", async () => {
    const { root, restart } = await started();

    await install(path.join(root, "apps/demo"), "pad", pad("nearer"));
    //? Which file it leads to is Bun's answer, and this process keeps the listing it took before the install.
    expect(await restart()).toContain("apps/demo/ui/card.ts");
  });

  test("a package.json or tsconfig.json above the app code compiles it again, and no npm file", async () => {
    const { write, restart } = await started();
    const appFiles = ["apps/demo/entry.ts", "apps/demo/size.ts", "apps/demo/ui/card.ts"];

    await write({ "apps/demo/package.json": '{ "name": "demo", "sideEffects": false }' });
    expect(await restart()).toEqual(appFiles);
    await write({
      "tsconfig.json": JSON.stringify({ extends: "./tsconfig.base.json", compilerOptions: { baseUrl: ".", paths } }),
      "tsconfig.base.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx" } }),
    });
    expect(await restart()).toEqual(appFiles);
    await write({ "tsconfig.base.json": JSON.stringify({ compilerOptions: { jsx: "react" } }) });
    expect(await restart()).toEqual(appFiles);
    await write({ "apps/demo/ui/package.json": "{}" });
    expect(await restart()).toEqual(["apps/demo/ui/card.ts"]);
  });

  test("another config, or the folder copied elsewhere, takes nothing over", async () => {
    const { first, restart, root } = await started();
    const every = [...first.compiled].sort();

    expect(await restart({ configKey: "moved", define: { "process.env.AKAN_PUBLIC_ENV": '"debug"' } })).toEqual(every);

    const copy = path.join(CsrDevPaths.realpath(await makeTempRoot()), "copy");
    await cp(root, copy, { recursive: true, preserveTimestamps: true });
    const copied = new Registry(copy, "registry", { configKey: "moved" });
    await rm(path.join(copied.outDir, CSR_DEV_MANIFEST_FILE));
    await copied.update([]);
    expect(copied.compiled.sort()).toEqual(every);
  });

  test("a module that holds a data file's text or a macro's answer compiles at every start", async () => {
    const { write, restart } = await started({
      "apps/demo/entry.ts":
        'import { names } from "./names" with { type: "macro" };\nimport { label } from "./label";\nconsole.log(names(), label);\n',
      "apps/demo/names.ts": 'import { all } from "./all";\nexport const names = () => all;\n',
      "apps/demo/all.ts": 'export const all = "before";\n',
      "apps/demo/label.ts": 'import text from "./label.json";\nexport const label = text.label;\n',
      "apps/demo/label.json": '{ "label": "before" }',
    });
    const always = ["apps/demo/entry.ts", "apps/demo/label.ts"];

    expect(await restart()).toEqual(always);
    await write({ "apps/demo/label.json": '{ "label": "after" }' });
    expect(await restart()).toEqual(always);
  });

  test("a module with a package's barrel inlined in it is taken with what that barrel imports, until the package moves", async () => {
    const { root, write, restart } = await started({}, { optimizeImports: ["icons"] });
    const icons = async (star: string) => {
      await install(root, "icons", `import { base } from "./base.js";\nexport const Star = base("${star}");\n`);
      await writeText(path.join(root, "node_modules/icons/base.js"), "export const base = (name) => name;\n");
    };
    await icons("star");
    await write({ "apps/demo/size.ts": 'import { Star } from "icons";\nexport const size = Star;\n' });
    expect(await restart()).toContain("apps/demo/size.ts");
    expect(await restart()).toEqual([]);

    await icons("moon");
    expect(await restart()).toEqual(["apps/demo/size.ts", "node_modules/icons/base.js"]);
  });

  test("a module with a package's data inlined in it is taken at every start, not every other one, until the package moves", async () => {
    const { root, write, restart } = await started();
    const colors = async (red: string) => {
      const dir = path.join(root, "node_modules/colors");
      await rm(dir, { recursive: true, force: true });
      await writeText(path.join(dir, "package.json"), JSON.stringify({ name: "colors", main: "colors.json" }));
      await writeText(path.join(dir, "colors.json"), JSON.stringify({ red }));
    };
    await colors("#f00");
    await write({ "apps/demo/size.ts": 'import colors from "colors";\nexport const size = colors.red;\n' });
    expect(await restart()).toContain("apps/demo/size.ts");
    expect(await restart()).toEqual([]);
    expect(await restart()).toEqual([]);

    await colors("#e00");
    expect(await restart()).toEqual(["apps/demo/size.ts"]);
    expect(await restart()).toEqual([]);
  });

  test("an export moved to another file of a narrowed barrel compiles the importers of that name", async () => {
    const { write, restart } = await started(
      {
        "apps/demo/entry.ts": 'import "./a";\nimport "./b";\n',
        "apps/demo/a.ts": 'import { A } from "@apps/demo/ui";\nconsole.log(A);\n',
        "apps/demo/b.ts": 'import { B } from "@apps/demo/ui";\nconsole.log(B);\n',
        "apps/demo/ui/index.ts": 'export { A } from "./A";\nexport { B } from "./B";\n',
        "apps/demo/ui/A.ts": 'export const A = "a";\n',
        "apps/demo/ui/B.ts": 'export const B = "b";\n',
      },
      { barrelImports: ["@apps/demo/ui"] },
    );
    expect(await restart()).toEqual([]);

    await write({
      "apps/demo/ui/index.ts": 'export { A } from "./A2";\nexport { B } from "./B";\n',
      "apps/demo/ui/A2.ts": 'export const A = "a2";\n',
    });
    expect(await restart()).toEqual(["apps/demo/a.ts", "apps/demo/ui/A2.ts"]);
  });

  test("a module file a killed build left half written, or another build's text in, compiles again", async () => {
    const { restart, outDir, graph } = await started();
    const fileOf = (id: string, extension: ".js" | ".js.map" = ".js") =>
      path.join(outDir, csrDevModuleFile(id, extension));

    await truncate(fileOf("apps/demo/size.ts"), 20);
    expect(await restart()).toEqual(["apps/demo/size.ts"]);
    await truncate(fileOf("apps/demo/size.ts", ".js.map"), 20);
    expect(await restart()).toEqual(["apps/demo/size.ts"]);
    await Bun.write(fileOf("node_modules/pad/index.js"), await Bun.file(fileOf("apps/demo/size.ts")).text());
    await rm(fileOf("apps/demo/entry.ts"));
    expect(await restart()).toEqual(["apps/demo/entry.ts", "node_modules/pad/index.js"]);

    const { helpers } = (await graph()).modules["apps/demo/size.ts"] ?? {};
    await truncate(path.join(outDir, `modules/helpers-${helpers}.js`), 40);
    expect(await restart()).toContain("apps/demo/size.ts");
    await Bun.write(path.join(outDir, "graph.json"), "{ cut");
    expect(await restart()).toHaveLength(4);
  });

  test("what no root reaches any more leaves the disk with it", async () => {
    const { write, restart, outDir, graph } = await started();
    const before = await readdir(path.join(outDir, "modules"));

    await write({ "apps/demo/entry.ts": 'import { size } from "./size";\nconsole.log(size);\n' });
    expect(await restart()).toEqual(["apps/demo/entry.ts"]);

    const left = await readdir(path.join(outDir, "modules"));
    expect(left.length).toBeLessThan(before.length);
    expect(left).not.toContain(path.basename(csrDevModuleFile("node_modules/pad/index.js", ".js")));
    expect(Object.keys((await graph()).modules).sort()).toEqual(["apps/demo/entry.ts", "apps/demo/size.ts"]);
  });

  test("a config changed while a build read it is never taken for the one that build saw", async () => {
    const { first, write, restart, root } = await started();
    const compiler = first.compiler.bind(first);
    first.compiler = (...args) => {
      const made = compiler(...args);
      const compile = made.compile.bind(made);
      made.compile = async (...options) => {
        const result = await compile(...options);
        await write({ "apps/demo/package.json": '{ "name": "moved" }' });
        return result;
      };
      return made;
    };
    await rm(path.join(root, "apps/demo/.akan"), { recursive: true, force: true });
    await rm(first.outDir, { recursive: true, force: true });
    await first.update([]);

    expect(await restart()).toEqual(["apps/demo/entry.ts", "apps/demo/size.ts", "apps/demo/ui/card.ts"]);
    expect(await restart()).toEqual([]);
  });
});
