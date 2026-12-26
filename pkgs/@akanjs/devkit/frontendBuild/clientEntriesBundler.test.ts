import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { ModuleParts } from "../transforms/moduleParts";
import { BuildTarget } from "./buildTarget";
import { ClientEntriesBundler } from "./clientEntriesBundler";
import { ClientRouteRoots } from "./clientRouteRoots";
import { RouteRuntimeCheck } from "./routeRuntimeCheck";

const makeTempRoot = tempDirs("akan-client-entries-");
//? Bun's metafile names real paths, and macOS's temp dir sits behind the /var symlink.
const realTempRoot = async () => fs.realpathSync(await makeTempRoot());

const vendorApp = async () => {
  const root = await realTempRoot();
  const appDir = path.join(root, "apps/demo");
  const vendor = path.join(root, "vendor/facet.ts");
  await writeText(path.join(root, "vendor/lib.ts"), "export const real = 1;\nexport const other = 2;\n");
  await writeText(vendor, 'export * from "./lib";\n');
  const app = {
    name: "demo",
    cwdPath: appDir,
    dist: { cwdPath: path.join(root, "dist/apps/demo") },
    workspace: { workspaceRoot: root },
    getConfig: async () => ({ optimizeImports: [] }),
    getPublicEnv: () => ({}),
  } as never;
  const bundle = (command: "production" | "dev", entryExports?: Record<string, string[]>) =>
    new ClientEntriesBundler({ app, entries: [vendor], buildTarget: BuildTarget[command](app), entryExports }).bundle();
  return { appDir, vendor, bundle };
};

describe("ClientEntriesBundler narrowed entries", () => {
  test("fails the build, naming each name a route imports that its vendor does not export", async () => {
    const { vendor, bundle } = await vendorApp();

    await expect(bundle("production", { [vendor]: ["real", "notThere"] })).rejects.toThrow("facet.ts: notThere");
    await expect(bundle("production", { [vendor]: ["real"] })).resolves.toBeDefined();
  }, 30_000);

  test("writes a narrowed alias apart from the whole one `akan start` keeps for the same entry", async () => {
    const { appDir, vendor, bundle } = await vendorApp();
    await bundle("dev");
    await bundle("production", { [vendor]: ["real"] });

    const aliasDir = path.join(appDir, ".akan/generated/client-entry-alias/client");
    const aliases = await Promise.all(
      [...new Bun.Glob("*.tsx").scanSync(aliasDir)].map((file) => Bun.file(path.join(aliasDir, file)).text()),
    );

    expect(aliases).toHaveLength(2);
    expect(aliases).toContain(ClientEntriesBundler.narrowedAliasSource(vendor, ["real"]));
  }, 30_000);
});

describe("ClientEntriesBundler", () => {
  test("takes a package's production build in a build and its default one under start", async () => {
    const root = await realpath(await makeTempRoot());
    await writeText(
      path.join(root, "node_modules/twobuild/package.json"),
      '{ "name": "twobuild", "exports": { ".": { "production": "./prod.js", "default": "./switch.js" } } }\n',
    );
    await writeText(path.join(root, "node_modules/twobuild/prod.js"), 'export const mark = "prod-build";\n');
    await writeText(path.join(root, "node_modules/twobuild/switch.js"), 'export const mark = "switch-build";\n');
    const entry = path.join(root, "Mark.tsx");
    await writeText(entry, '"use client";\nimport { mark } from "twobuild";\nexport const Mark = () => mark;\n');
    const app = {
      name: "probe",
      cwdPath: path.join(root, "app"),
      dist: { cwdPath: path.join(root, "dist") },
      workspace: { workspaceRoot: root },
      getConfig: async () => ({ optimizeImports: [] }),
      getPublicEnv: () => ({}),
    };
    const bundle = async (command: "production" | "dev") => {
      const result = await new ClientEntriesBundler({
        app: app as never,
        entries: [entry],
        buildTarget: BuildTarget[command](app as never),
      }).bundle();
      const output = result.entryOutputAbsByAbsPath.get(entry);
      return output ? await Bun.file(output).text() : "";
    };

    expect(await bundle("production")).toContain("prod-build");
    expect(await bundle("dev")).toContain("switch-build");
  });
});

describe("ClientEntriesBundler import table", () => {
  test.each(["production", "dev"] as const)(
    "leads from an `import()` to its file, in a %s build",
    async (command) => {
      const root = await realTempRoot();
      const [entry = "", late = ""] = ["Card.tsx", "LateBody.tsx"].map((file) => path.join(root, "apps/demo/ui", file));
      await writeText(late, 'export const LateBody = () => "late";\n');
      await writeText(
        entry,
        '"use client";\nexport const Card = () => import("./LateBody").then(({ LateBody }) => LateBody());\n',
      );
      const app = {
        name: "demo",
        cwdPath: path.join(root, "apps/demo"),
        dist: { cwdPath: path.join(root, "dist/apps/demo") },
        workspace: { workspaceRoot: root },
        getConfig: async () => ({ optimizeImports: [] }),
        getPublicEnv: () => ({}),
      } as never;
      const { graph } = await new ClientEntriesBundler({
        app,
        entries: [entry],
        buildTarget: BuildTarget[command](app),
      }).bundle();

      expect(graph.shownByModule?.get(entry)).toEqual([{ path: late, lazy: true }]);
      expect(graph.importsByModule.get(entry)).toEqual([]);
    },
    30_000,
  );
});

describe("ClientEntriesBundler compile hint", () => {
  const firstLinesOf = async (command: "production" | "dev", routed: boolean) => {
    const root = await realTempRoot();
    const [large, small] = [path.join(root, "Large.tsx"), path.join(root, "Small.tsx")];
    await writeText(large, `export const Large = ${JSON.stringify("large ".repeat(6_000))};\n`);
    await writeText(small, 'export const Small = "small";\n');
    const parts = [
      { entry: large, file: large, names: ["Large"] },
      { entry: small, file: small, names: ["Small"] },
    ];
    const app = {
      name: "demo",
      cwdPath: path.join(root, "app"),
      dist: { cwdPath: path.join(root, "dist") },
      workspace: { workspaceRoot: root },
      getConfig: async () => ({ optimizeImports: [] }),
      getPublicEnv: () => ({}),
    } as never;
    const first = new Map([
      ["/large", [large]],
      ["/small", [small]],
    ]);
    const bundle = () =>
      new ClientEntriesBundler({
        app,
        entries: routed ? [] : [large, small],
        roots: routed ? ClientRouteRoots.plan(parts, { first }) : [],
        buildTarget: BuildTarget[command](app),
      }).bundle();
    await bundle();
    const { entryOutputsByAbsPath } = await bundle();
    return Promise.all(
      [large, small].map(async (entry) => {
        const [output = ""] = entryOutputsByAbsPath.get(entry) ?? [];
        return (await Bun.file(output).text()).split("\n").filter((line) => line === "//# allFunctionsCalledOnLoad")
          .length;
      }),
    );
  };

  for (const routed of [true, false])
    test(`${routed ? "a route's" : "a vendor's"} large file asks Chrome to compile all of it as it downloads, in a build only`, async () => {
      expect(await firstLinesOf("production", routed)).toEqual([1, 0]);
      expect(await firstLinesOf("dev", routed)).toEqual([0, 0]);
    }, 30_000);
});

describe("ClientEntriesBundler metafile", () => {
  const withFlag = async (flag: string | undefined, run: () => Promise<void>) => {
    const shellFlag = process.env.AKAN_BUILD_METAFILE;
    if (flag === undefined) delete process.env.AKAN_BUILD_METAFILE;
    else process.env.AKAN_BUILD_METAFILE = flag;
    try {
      await run();
    } finally {
      if (shellFlag === undefined) delete process.env.AKAN_BUILD_METAFILE;
      else process.env.AKAN_BUILD_METAFILE = shellFlag;
    }
  };

  test("is written to local/build-meta/<app>/<outputSubdir>.json with AKAN_BUILD_METAFILE=1, and not without it", async () => {
    const { bundle, appDir } = await vendorApp();
    const root = path.resolve(appDir, "../..");
    const written = path.join(root, "local/build-meta/demo/client.json");

    await withFlag(undefined, async () => {
      await bundle("dev");
      expect(fs.existsSync(written)).toBe(false);
    });
    await withFlag("0", async () => {
      await bundle("dev");
      expect(fs.existsSync(written)).toBe(false);
    });
    await withFlag("1", async () => {
      await bundle("dev");
      const metafile = await Bun.file(written).json();
      expect(Object.keys(metafile.inputs).some((input) => input.endsWith("vendor/lib.ts"))).toBe(true);
      expect(Object.keys(metafile.outputs).length).toBeGreaterThan(0);
    });
  }, 30_000);
});

describe("ClientEntriesBundler worker chunks", () => {
  const drawApp = async (isByRoute = false) => {
    const root = await realpath(await makeTempRoot());
    const lib = (file: string, source: string) => writeText(path.join(root, "node_modules/drawlib", file), source);
    await lib("package.json", '{ "name": "drawlib", "type": "module", "exports": "./index.js" }\n');
    await lib("shared.js", "export const scale = (value) => value * 2;\n");
    await lib(
      "index.js",
      [
        'import { useState } from "react";',
        'import { scale } from "./shared.js";',
        "const ratio = window.devicePixelRatio;",
        "export const useRatio = () => useState(scale(ratio));",
        'export const loadWorker = () => import("./worker.js");',
        'export const loadLazy = () => import("./lazy.js");',
        "",
      ].join("\n"),
    );
    await lib(
      "worker.js",
      [
        'import { scale } from "./shared.js";',
        "export const WorkerUrl = new URL(import.meta.url);",
        'if (typeof window === "undefined") self.onmessage = (event) => self.postMessage(scale(event.data));',
        "",
      ].join("\n"),
    );
    await lib(
      "lazy.js",
      'import { scale } from "./shared.js";\nexport const own = new URL(import.meta.url);\nexport const big = scale(4);\n',
    );
    const entry = path.join(root, "Draw.tsx");
    await writeText(
      entry,
      '"use client";\nimport { loadLazy, loadWorker, useRatio } from "drawlib";\nexport const Draw = () => [useRatio, loadLazy, loadWorker];\n',
    );
    const app = {
      name: "probe",
      cwdPath: path.join(root, "app"),
      dist: { cwdPath: path.join(root, "dist") },
      workspace: { workspaceRoot: root },
      getConfig: async () => ({ optimizeImports: [] }),
      getPublicEnv: () => ({}),
    };
    const result = await new ClientEntriesBundler({
      app: app as never,
      entries: [entry],
      buildTarget: BuildTarget.production(app as never),
      external: ["react"],
      ...(isByRoute
        ? {
            roots: ClientRouteRoots.plan([{ entry, file: entry, names: ["Draw"] }], {
              first: new Map([["/draw", [entry]]]),
            }),
          }
        : {}),
    }).bundle();
    const outdir = path.join(root, "dist/.akan/artifact/client");
    const chunks = await Promise.all(
      [...new Bun.Glob("chunks/*.js").scanSync(outdir)].map(async (file) => ({
        file: path.join(outdir, file),
        text: await Bun.file(path.join(outdir, file)).text(),
      })),
    );
    return { result, chunks };
  };
  const staticImportsOf = (text: string) =>
    [...text.matchAll(/(?:\bfrom|\bimport)\s*["']([^"']+)["']/g)].map((m) => m[1]);

  for (const isByRoute of [false, true])
    test(`rebuilds a module that hands its own URL to a worker into its chunk alone, so a worker can load it${isByRoute ? ", cut by route" : ""}`, async () => {
      const { result, chunks } = await drawApp(isByRoute);
      const worker = chunks.find((chunk) => chunk.text.includes("onmessage"));
      expect(worker && staticImportsOf(worker.text)).toEqual([]);
      expect(result.graph.importsByChunk.get(worker?.file ?? "")).toEqual([]);
      const loaded = (await import(worker?.file ?? "")) as { WorkerUrl: URL };
      expect(loaded.WorkerUrl.href).toEndWith(path.basename(worker?.file ?? ""));
      expect(typeof (globalThis as { onmessage?: unknown }).onmessage).toBe("function");
    }, 30_000);

  test("leaves a lazy chunk that only reads its own URL sharing what the page loaded", async () => {
    const { chunks } = await drawApp();
    const lazy = chunks.find((chunk) => chunk.text.includes("own"));
    expect(lazy && staticImportsOf(lazy.text).length).toBeGreaterThan(0);
  }, 30_000);
});

describe("ClientEntriesBundler cut by route", () => {
  const bannerApp = async () => {
    const root = await realTempRoot();
    const at = (file: string) => path.join(root, "apps/demo", file);
    const from = (file: string) => JSON.stringify(at(file));
    const store = "lib/__client/memo.st.ts";
    const files = {
      [store]: 'globalThis.ran = [...(globalThis.ran ?? []), "store"];\nexport const loaded = 1;\n',
      "ui/Banner.tsx?akan-part=rest": `import ${from(store)};\n`,
      "ui/Banner.tsx?akan-part=p0": `import ${from("ui/Banner.tsx?akan-part=rest")};\nexport const Banner = () => "banner";\n`,
      "ui/Home.tsx": `export { Banner } from ${from("ui/Banner.tsx?akan-part=p0")};\n`,
      "ui/words.ts": 'export const words = () => "words";\n',
      "ui/Live.tsx": `import { words } from ${from("ui/words.ts")};\nexport const Live = async () => words() + (await import(${from("ui/Card.tsx")})).Card();\n`,
      "ui/Card.tsx": `import { words } from ${from("ui/words.ts")};\nexport const Card = () => words();\n`,
      "ui/Memo.tsx": `import ${from(store)};\nexport const Memo = 1;\n`,
      "ui/Extra.tsx": `import { loaded } from ${from(store)};\nexport const Extra = loaded;\n`,
    };
    const sources = new Map(Object.entries(files).map(([file, source]) => [at(file), source]));
    await Promise.all(
      [...sources].filter(([file]) => !ModuleParts.specifier.test(file)).map(([file, text]) => writeText(file, text)),
    );
    const partOf = (name: string) => ({ entry: at(`ui/${name}.tsx`), file: at(`ui/${name}.tsx`), names: [name] });
    const home = { ...partOf("Home"), names: ["Banner"] };
    const parts = [home, partOf("Live"), partOf("Memo"), partOf("Extra")];
    const app = {
      name: "demo",
      cwdPath: path.join(root, "apps/demo"),
      dist: { cwdPath: path.join(root, "dist/apps/demo") },
      workspace: { workspaceRoot: root },
      getConfig: async () => ({ optimizeImports: [] }),
      getPublicEnv: () => ({}),
    } as never;
    const { graph } = await new ClientEntriesBundler({
      app,
      entries: parts.map(({ entry }) => entry),
      buildTarget: BuildTarget.production(app),
      roots: ClientRouteRoots.plan(parts, {
        first: new Map([
          ["/home", [at("ui/Home.tsx"), at("ui/Live.tsx")]],
          ["/more", [at("ui/Home.tsx"), at("ui/Live.tsx"), at("ui/Extra.tsx")]],
          ["/memo", [at("ui/Memo.tsx")]],
        ]),
      }),
      plugins: [
        {
          name: "parts",
          setup: (build) => {
            build.onResolve({ filter: ModuleParts.specifier }, ({ path: asked }) => ({ path: asked }));
            build.onLoad({ filter: ModuleParts.specifier }, ({ path: asked }) => ({
              contents: sources.get(asked) ?? "",
              loader: "tsx",
            }));
          },
        },
      ],
    }).bundle();
    return { root, graph, banner: at("ui/Banner.tsx") };
  };

  test("the order check passes the bundle, and names a part whose chunk no longer loads the store its file imports", async () => {
    const { root, graph, banner } = await bannerApp();
    const [holding = ""] = graph.chunksByModule.get(banner) ?? [];

    expect(new RouteRuntimeCheck(root, graph).failures).toEqual([]);
    expect(
      new RouteRuntimeCheck(root, { ...graph, importsByChunk: new Map([...graph.importsByChunk, [holding, []]]) })
        .failures,
    ).toEqual([
      `apps/demo/ui/Banner.tsx needs apps/demo/lib/__client/memo.st.ts loaded first, but its chunk ${path.basename(holding)} does not import the chunk holding that piece`,
    ]);
  }, 30_000);

  test("a component new on one page renames no file of the pages without it", async () => {
    const root = await realTempRoot();
    const at = (name: string) => path.join(root, `apps/demo/ui/${name}.tsx`);
    const helpers = (name: string, count: number) =>
      Array.from({ length: count }, (_, index) => `const ${name}${index} = (value) => [value, ${index}];`);
    const sourceOf = (name: string, count: number) =>
      `${helpers(name, count).join("\n")}\nexport const ${name} = (value) => [${helpers(name, count)
        .map((_, index) => `${name}${index}(value)`)
        .join(", ")}];\n`;
    const counts = { Table: 40, Chart: 25, Fresh: 90 };
    await Promise.all(Object.entries(counts).map(([name, count]) => writeText(at(name), sourceOf(name, count))));
    const filesOf = async (name: string, routes: Record<string, string[]>) => {
      const app = {
        name: "demo",
        cwdPath: path.join(root, "apps/demo"),
        dist: { cwdPath: path.join(root, "dist", Object.values(routes).flat().join("-")) },
        workspace: { workspaceRoot: root },
        getConfig: async () => ({ optimizeImports: [] }),
        getPublicEnv: () => ({}),
      } as never;
      const parts = [...new Set(Object.values(routes).flat())].map((part) => ({
        entry: at(part),
        file: at(part),
        names: [part],
      }));
      const { manifest } = await new ClientEntriesBundler({
        app,
        entries: parts.map(({ entry }) => entry),
        buildTarget: BuildTarget.production(app),
        roots: ClientRouteRoots.plan(parts, {
          first: new Map(Object.entries(routes).map(([route, held]) => [route, held.map(at)])),
        }),
      }).bundle();
      return Object.entries(manifest).flatMap(([key, { chunks }]) => (key.endsWith(`#${name}`) ? chunks : []));
    };
    const [other, more] = [["Table"], ["Table", "Chart"]];
    const before = await filesOf("Table", { "/other": other, "/more": more });

    expect(before).not.toBeEmpty();
    expect(await filesOf("Table", { "/other": other, "/more": [...more, "Fresh"] })).toEqual(before);
  }, 30_000);
});
