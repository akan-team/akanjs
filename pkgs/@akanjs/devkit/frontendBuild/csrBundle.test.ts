import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { BuildTarget } from "./buildTarget";
import { CsrBundle } from "./csrBundle";
import { CsrChunks } from "./csrChunks";
import { PagesEntrySourceGenerator } from "./pagesEntrySourceGenerator";

const makeTempRoot = tempDirs("akan-csr-artifact-");
const appIn = (workspaceRoot: string) => ({
  workspace: { workspaceRoot },
  dist: { cwdPath: "dist" },
  getPublicEnv: () => ({ AKAN_PUBLIC_ENV: "main" }),
});

describe("CsrBundle.options", () => {
  //? A child process: Bun reads `.env` only at start, and the bug was that this snapshot outranked `define`.
  test("bakes the env a native build sets on process.env, not the .env value Bun loaded at start", async () => {
    const root = await makeTempRoot();
    await writeText(path.join(root, ".env"), "AKAN_PUBLIC_ENV=local\n");
    await writeText(path.join(root, "entry.ts"), 'console.info("envmark:" + process.env.AKAN_PUBLIC_ENV);\n');
    await writeText(
      path.join(root, "build.ts"),
      `import { BuildTarget } from ${JSON.stringify(path.join(import.meta.dir, "buildTarget.ts"))};
import { CsrBundle } from ${JSON.stringify(path.join(import.meta.dir, "csrBundle.ts"))};
process.env.AKAN_PUBLIC_ENV = "debug";
const app = { dist: { cwdPath: "dist" }, workspace: { workspaceRoot: "." }, getPublicEnv: () => ({ AKAN_PUBLIC_ENV: process.env.AKAN_PUBLIC_ENV }) };
const result = await Bun.build({ ...CsrBundle.options(BuildTarget.production(app as never)), entrypoints: ["./entry.ts"] });
console.info(await result.outputs[0].text());
`,
    );
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AKAN_PUBLIC_")));
    const proc = Bun.spawn([process.execPath, "build.ts"], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    expect(stdout).toContain("envmark:debug");
    expect(stdout).not.toContain("envmark:local");
  });

  //? An OTA release is keyed on the bundle's hash, so a no-op build from another checkout must not stage one.
  test("bundles the same app identically from two checkout paths", async () => {
    const buildFrom = async (root: string) => {
      const app = appIn(root);
      await writeText(
        path.join(root, "node_modules/wasmdep/package.json"),
        '{ "name": "wasmdep", "main": "index.js" }\n',
      );
      await writeText(
        path.join(root, "node_modules/wasmdep/index.js"),
        // eslint-disable-next-line eslint/no-template-curly-in-string -- the fixture module's own source holds a template literal
        'var isNode = typeof process == "object" && !!process.versions?.node;\nmodule.exports = isNode ? `${__dirname}/` : "";\n',
      );
      await writeText(path.join(root, "entry.ts"), 'import dir from "wasmdep";\nconsole.info(dir);\n');
      const result = await Bun.build({
        ...CsrBundle.options(BuildTarget.production(app as never)),
        entrypoints: [path.join(root, "entry.ts")],
      });
      expect(result.success).toBe(true);
      return await result.outputs[0]?.text();
    };
    const [first, second] = [await makeTempRoot(), await makeTempRoot()];

    const [firstOutput, secondOutput] = [await buildFrom(first), await buildFrom(second)];

    expect(firstOutput).toBe(secondOutput);
    expect(firstOutput).not.toContain(path.basename(first));
  });

  test("takes a package's production build in a build and its default one under start", async () => {
    const root = await makeTempRoot();
    const app = { ...appIn(root), cwdPath: root };
    await writeText(
      path.join(root, "node_modules/twobuild/package.json"),
      '{ "name": "twobuild", "exports": { ".": { "production": "./prod.js", "default": "./switch.js" } } }\n',
    );
    await writeText(path.join(root, "node_modules/twobuild/prod.js"), 'export const mark = "prod-build";\n');
    await writeText(path.join(root, "node_modules/twobuild/switch.js"), 'export const mark = "switch-build";\n');
    await writeText(path.join(root, "entry.ts"), 'import { mark } from "twobuild";\nconsole.info(mark);\n');
    const bundle = async (command: "production" | "dev") => {
      const result = await Bun.build({
        ...CsrBundle.options(BuildTarget[command](app as never)),
        entrypoints: [path.join(root, "entry.ts")],
      });
      expect(result.success).toBe(true);
      return (await result.outputs[0]?.text()) ?? "";
    };

    expect(await bundle("production")).toContain("prod-build");
    expect(await bundle("dev")).toContain("switch-build");
  });

  //? The shape of `@lexical/code-prism` under a `lazy()` editor, which threw in every view and CSR shell carrying it.
  test.each([
    ["one file", {}],
    ["chunks", CsrChunks.bundleOptions],
  ])(
    "runs a lazily imported module's CommonJS side-effect import before the imports after it, built as %s",
    async (_, shape) => {
      const root = await makeTempRoot();
      const app = appIn(root);
      await writeText(path.join(root, "node_modules/core/package.json"), '{ "name": "core", "main": "index.js" }\n');
      await writeText(
        path.join(root, "node_modules/core/index.js"),
        "var Core = { langs: [] };\nglobalThis.Core = Core;\nmodule.exports = Core;\n",
      );
      await writeText(path.join(root, "node_modules/core/components/a.js"), 'Core.langs.push("a");\n');
      await writeText(
        path.join(root, "node_modules/highlight/package.json"),
        '{ "name": "highlight", "type": "module", "main": "index.js" }\n',
      );
      await writeText(
        path.join(root, "node_modules/highlight/index.js"),
        'import "core";\nimport "core/components/a.js";\nexport const langs = () => globalThis.Core.langs;\n',
      );
      await writeText(
        path.join(root, "entry.ts"),
        'import("highlight").then(({ langs }) => console.info(langs().join()));\n',
      );
      const result = await Bun.build({
        ...CsrBundle.options(BuildTarget.production(app as never)),
        ...shape,
        entrypoints: [path.join(root, "entry.ts")],
        outdir: path.join(root, "out"),
      });
      expect(result.success).toBe(true);

      const proc = Bun.spawn([process.execPath, "out/entry.js"], { cwd: root, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);

      expect(stderr).toBe("");
      expect(stdout.trim()).toBe("a");
    },
  );

  test("puts a declared route in a chunk of its own and runs it at its first load, not as the entry boots", async () => {
    const root = await makeTempRoot();
    const app = appIn(root);
    await writeText(
      path.join(root, "node_modules/akanjs/client.js"),
      "export const page = () => ({ config() { return this; }, render() { return this; } });\n",
    );
    await writeText(path.join(root, "page/shared.ts"), 'console.info("shared");\nexport const shared = 1;\n');
    await writeText(
      path.join(root, "page/_index.tsx"),
      'import { shared } from "./shared";\nconsole.info("legacy", shared);\nexport default function Page() { return null; }\n',
    );
    await writeText(
      path.join(root, "page/onlyDeclared.ts"),
      'console.info("under declared");\nexport const only = 2;\n',
    );
    await writeText(
      path.join(root, "page/declared.tsx"),
      [
        'import { page } from "akanjs/client";',
        'import { only } from "./onlyDeclared";',
        'import { shared } from "./shared";',
        'console.info("declared", shared, only);',
        "export default page().config({ cache: false }).render(() => null);",
        "",
      ].join("\n"),
    );
    await writeText(
      path.join(root, "page/computed.tsx"),
      'import { page } from "akanjs/client";\nconst config = { cache: false };\nconsole.info("computed");\nexport default page().config(config).render(() => null);\n',
    );
    const pages = await new PagesEntrySourceGenerator(
      ["_index.tsx", "computed.tsx", "declared.tsx"].map((file) => ({
        key: `./${file}`,
        moduleAbsPath: path.join(root, "page", file),
      })),
    ).generateDeclared();
    expect(pages).toContain('isAsyncDefault: true, declaration: {"args":[],"pageConfig":{"cache":false}} },');
    await writeText(
      path.join(root, "entry.ts"),
      `${pages}console.info("booted", Object.keys(pages).join());\nconst first = await pages["./declared.tsx"].loader();\nconsole.info("loaded", first === (await pages["./declared.tsx"].loader()));\n`,
    );

    const result = await Bun.build({
      ...CsrBundle.options(BuildTarget.production(app as never)),
      ...CsrChunks.bundleOptions,
      entrypoints: [path.join(root, "entry.ts")],
      outdir: path.join(root, "out"),
    });
    expect(result.success).toBe(true);
    const chunks = result.outputs.filter((output) => output.kind === "chunk");
    const texts = await Promise.all(chunks.map((chunk) => chunk.text()));
    expect(texts.filter((text) => text.includes('"under declared"'))).toHaveLength(1);
    expect(await result.outputs.find((output) => output.kind === "entry-point")?.text()).not.toContain(
      "under declared",
    );
    const proc = Bun.spawn([process.execPath, "out/entry.js"], { cwd: root, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(stderr).toBe("");
    expect(stdout.trim().split("\n")).toEqual([
      "shared",
      "legacy 1",
      "computed",
      "booted ./_index.tsx,./computed.tsx,./declared.tsx",
      "under declared",
      "declared 1 2",
      "loaded true",
    ]);
  });
});

describe("CsrBundle.barrelImportsPlugin", () => {
  const demoApp = async (files: Record<string, string>) => {
    const root = await makeTempRoot();
    const appDir = path.join(root, "apps/demo");
    const paths = { "@apps/*": ["./apps/*"] };
    await writeText(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { baseUrl: ".", paths } }));
    for (const [name, lines] of Object.entries(files)) await writeText(path.join(appDir, name), lines);
    const app = {
      cwdPath: appDir,
      workspace: { workspaceRoot: root },
      getConfig: async () => ({ barrelImports: ["akanjs/ui", "@apps/demo/client"] }),
      getTsConfig: async () => ({ compilerOptions: { paths } }),
      dist: { cwdPath: path.join(root, "dist") },
      getPublicEnv: () => ({}),
    };
    const run = async (command: "production" | "dev") => {
      const target = BuildTarget[command](app as never);
      const options = CsrBundle.options(target);
      const result = await Bun.build({
        ...options,
        plugins: [...options.plugins, await CsrBundle.barrelImportsPlugin(app as never, target)],
        entrypoints: [path.join(appDir, "page.ts")],
      });
      expect(result.success).toBe(true);
      await Bun.write(path.join(root, "out.js"), (await result.outputs[0]?.text()) ?? "");
      const proc = Bun.spawn([process.execPath, "out.js"], { cwd: root, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      expect(stderr).toBe("");
      return stdout.trim().split("\n");
    };
    return { run };
  };

  test("narrows an app's client barrel to the runtime, the store and the modules a page names", async () => {
    const { run } = await demoApp({
      "client.ts": [
        'export { usePage } from "./lib/useClient";',
        'export { st } from "./lib/st";',
        'export { Memo } from "./lib/memo";',
        'export { Other } from "./lib/other";',
        "",
      ].join("\n"),
      "lib/useClient.ts": 'console.info("runtime");\nexport const usePage = 1;\n',
      "lib/st.ts": 'console.info("store");\nexport const st = 2;\n',
      "lib/memo/index.ts": 'console.info("memo-ui");\nexport const Memo = 3;\n',
      "lib/other/index.ts": 'console.info("other-ui");\nexport const Other = 4;\n',
      "page.ts": 'import { Memo } from "@apps/demo/client";\nconsole.info(Memo);\n',
    });

    expect(await run("production")).toEqual(["runtime", "store", "memo-ui", "3"]);
  });

  test("bundles the file of a module's object a page names, and in a build only the export it names", async () => {
    const mark = (name: string) => `console.info("${name}");\nexport const ${name} = "${name}";\n`;
    const { run } = await demoApp({
      "client.ts": [
        'export { usePage } from "./lib/useClient";',
        'export { st } from "./lib/st";',
        'export { Memo } from "./lib/memo";',
        "",
      ].join("\n"),
      "lib/useClient.ts": 'console.info("runtime");\nexport const usePage = 1;\n',
      "lib/st.ts": 'console.info("store");\nexport const st = 2;\n',
      "lib/memo/index.ts": [
        'import * as View from "./Memo.View";',
        'import * as Zone from "./Memo.Zone";',
        "export const Memo = { View, Zone };",
        "",
      ].join("\n"),
      "lib/memo/Memo.View.tsx": 'import { editor } from "../../ui/editor";\nexport const General = () => editor;\n',
      "lib/memo/Memo.Zone.tsx": [
        'import { card } from "../../ui/card";',
        'import { chart } from "../../ui/chart";',
        "export const Card = () => card;",
        "export const Insight = () => chart;",
        "",
      ].join("\n"),
      "ui/editor.ts": mark("editor"),
      "ui/card.ts": mark("card"),
      "ui/chart.ts": mark("chart"),
      "page.ts": 'import { Memo } from "@apps/demo/client";\nconsole.info("drawn", Memo.Zone.Card());\n',
    });

    expect(await run("production")).toEqual(["runtime", "store", "card", "drawn card"]);
    expect(await run("dev")).toEqual(["runtime", "store", "card", "chart", "drawn card"]);
  });

  test("a page with a text field alone carries no other field, also through an object an app copies Field into", async () => {
    const root = await makeTempRoot();
    const akanjs = path.resolve(import.meta.dir, "../../../akanjs");
    const paths = { "akanjs/*": [`${akanjs}/*`], "@libs/*": ["./libs/*"] };
    await writeText(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { paths } }));
    await writeText(
      path.join(root, "libs/kit/ui/Field.ts"),
      [
        '"use client";',
        'import { Field as Base } from "akanjs/ui";',
        "const Section = (props: Parameters<typeof Base>[0]) => Base(props);",
        "export const Field = Object.assign(Section, Base, { Extra: () => null });",
        "",
      ].join("\n"),
    );
    await writeText(path.join(root, "libs/kit/ui/index.ts"), 'export { Field } from "./Field";\n');
    const app = {
      workspace: { workspaceRoot: root },
      getConfig: async () => ({ barrelImports: ["akanjs/ui", "@libs/kit/ui"] }),
      getTsConfig: async () => ({ compilerOptions: { paths } }),
      dist: { cwdPath: path.join(root, "dist") },
      getPublicEnv: () => ({}),
    };
    const fieldsOf = async (page: string) => {
      const entry = path.join(root, "page.ts");
      await writeText(entry, page);
      const target = BuildTarget.production(app as never);
      const options = CsrBundle.options(target);
      const plugins = [...options.plugins, await CsrBundle.barrelImportsPlugin(app as never, target)];
      const result = await Bun.build({ ...options, plugins, entrypoints: [entry], metafile: true });
      const held = Object.values(result.metafile?.outputs ?? {}).flatMap(({ inputs }) =>
        Object.entries(inputs).flatMap(([file, { bytesInOutput }]) => (bytesInOutput > 0 ? [file] : [])),
      );
      return held.flatMap((file) => /ui\/Field\/(\w+)\.tsx$/.exec(file)?.[1] ?? []).sort();
    };

    const drawn = ["FieldShell", "Label", "Text"];
    expect(await fieldsOf('import { Field } from "akanjs/ui";\nconsole.info(Field.Text);\n')).toEqual(drawn);
    expect(await fieldsOf('import { Field } from "@libs/kit/ui";\nconsole.info(Field.Text);\n')).toEqual(drawn);
    expect(await fieldsOf('import { Field } from "akanjs/ui";\nconsole.info(Field);\n')).toEqual(
      expect.arrayContaining([...drawn, "Collection", "DateField", "NumberField", "Relation"]),
    );
  }, 60_000);
});
