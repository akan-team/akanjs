import { describe, expect, spyOn, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import { RuntimeNameTable } from "../routeAnalysis/runtimeNameTable";
import { tempDirs, writeText as write } from "../test/testHelpers";
import { ModelReference } from "../transforms/modelReference";
import { RouteRuntime } from "../transforms/routeRuntime";
import { StoreBootstrap } from "../transforms/storeBootstrap";
import { SsrDevBundler } from "./ssrDevBundler";

const makeTempRoot = tempDirs("akan-ssr-dev-bundler-");

describe("SsrDevBundler bootstrap", () => {
  const bootstrapOf = async (root: string) => {
    const appDir = path.join(root, "apps/demo");
    const app = { name: "demo", cwdPath: appDir, workspace: { workspaceRoot: root } } as never;
    const { files } = await new SsrDevBundler(app).writeEntries();
    return await Bun.file(files[SsrDevBundler.bootstrapKey] ?? "").text();
  };

  test("runs the client runtime and the store, not the client barrel", async () => {
    const root = await makeTempRoot();
    await write(path.join(root, "apps/demo/lib/st.ts"), "export const st = {};\n");

    expect(await bootstrapOf(root)).toBe('import "@apps/demo/lib/useClient";\nimport "@apps/demo/lib/st";\n');
  });

  test("runs nothing for an app without a store", async () => {
    expect(await bootstrapOf(await makeTempRoot())).toBe("export {};\n");
  });
});

describe("SsrDevBundler loading per module", () => {
  const appOf = (root: string, warnings: string[] = []) =>
    ({
      name: "demo",
      cwdPath: path.join(root, "apps/demo"),
      workspace: { workspaceRoot: root },
      basePaths: new Set<string>(),
      getConfig: async () => ({ optimizeImports: [], barrelImports: [], basePaths: new Set<string>() }),
      getPublicEnv: () => ({}),
      logger: { warn: (message: string) => warnings.push(message) },
    }) as never;
  const writeLib = async (root: string, files: string[]) => {
    for (const file of files) await write(path.join(root, "apps/demo/lib", file), "export {};\n");
  };

  const pageFiles = [
    "st.ts",
    "useClient.ts",
    `${StoreBootstrap.pageRuntime}.ts`,
    `${StoreBootstrap.baseDescriptors}.ts`,
    ...StoreBootstrap.assembled.map((file) => `${file}.ts`),
    `${ModelReference.registry}.ts`,
  ];

  const writeFrameworkBase = async (root: string) => {
    const akanjsRoot = path.dirname(Bun.resolveSync("akanjs/package.json", import.meta.dir));
    for (const file of ["package.json", ...RuntimeNameTable.baseFiles])
      await write(path.join(root, "node_modules/akanjs", file), await Bun.file(path.join(akanjsRoot, file)).text());
  };

  test("boots the page runtime with the framework's own descriptors and answers the model runtime marker with the app's assembled pieces", async () => {
    const root = await makeTempRoot();
    await writeLib(root, pageFiles);
    await writeFrameworkBase(root);
    const warnings: string[] = [];
    const bundler = new SsrDevBundler(appOf(root, warnings));
    const context = await bundler.context();
    const { files } = await bundler.writeEntries(context);

    expect(warnings).toEqual([]);

    const bootstrap = await Bun.file(files[SsrDevBundler.bootstrapKey] ?? "").text();
    expect(bootstrap).toStartWith(
      `import "@apps/demo/lib/${StoreBootstrap.pageRuntime}";\nimport "@apps/demo/lib/${StoreBootstrap.baseDescriptors}";\n`,
    );
    expect(bootstrap).toEndWith('import "./storeOwners";\n');
    const owners = path.join(path.dirname(files[SsrDevBundler.bootstrapKey] ?? ""), "storeOwners.ts");
    expect(await Bun.file(owners).text()).toContain('[Symbol.for("akanjs.store.owners")] = {"use":');
    expect(context.routeRuntime).toBeDefined();
    const [useClient, st] = StoreBootstrap.assembled.map((piece) =>
      JSON.stringify(path.join(root, "apps/demo/lib", `${piece}.ts`).split(path.sep).join("/")),
    );
    const constants = JSON.stringify(path.join(root, "apps/demo/lib/cnst.ts").split(path.sep).join("/"));
    expect(context.modelRuntime).toBe(
      [
        'import { loadedAfter as __akanLoadedAfter } from "akanjs/base";',
        `import * as __akanLoaded0 from ${constants};`,
        `import { sig as __akanLoaded1 } from ${useClient};`,
        `import { st as __akanLoaded2 } from ${st};`,
        "__akanLoadedAfter(__akanLoaded0, __akanLoaded1, __akanLoaded2);",
        "",
      ].join("\n"),
    );
    await Bun.file(path.join(root, "apps/demo/lib", pageFiles.at(-1) ?? "")).delete();
    const whole = await new SsrDevBundler(appOf(root)).context();
    expect(context.configKey).not.toBe(whole.configKey);
    expect(whole.routeRuntime).toBeUndefined();
    expect(whole.modelRuntime).toBeUndefined();
  });

  test("tells which files the page's vendors hold, to the registry and of a save", async () => {
    const root = await makeTempRoot();
    const akanjsRoot = path.dirname(Bun.resolveSync("akanjs/package.json", import.meta.dir));
    await mkdir(path.join(root, "pkgs"), { recursive: true });
    await symlink(akanjsRoot, path.join(root, "pkgs/akanjs"), "dir");

    const bundler = new SsrDevBundler(appOf(root));
    const { externals, vendorFiles } = await bundler.context();

    expect(externals).toContain("akanjs/client");
    expect(vendorFiles?.vendorOf("../../client/cookie", path.join(root, "pkgs/akanjs/ui/System/Client.tsx"))).toBe(
      "akanjs/client",
    );
    const saved = ["client/href.ts", "client/cookie.ts", "client/nativeThemeColor.ts", "ui/System/Client.tsx"];
    expect(await bundler.vendorFilesAmong(saved.map((file) => path.join(akanjsRoot, file)))).toEqual(
      ["client/href.ts", "client/cookie.ts"].map((file) => path.join(akanjsRoot, file)),
    );
  });

  for (const missing of pageFiles.slice(2))
    test(`keeps the whole runtime when the app was not synced to lib/${missing} yet`, async () => {
      const root = await makeTempRoot();
      await writeLib(
        root,
        pageFiles.filter((file) => file !== missing),
      );
      const bundler = new SsrDevBundler(appOf(root));
      const context = await bundler.context();
      const { files } = await bundler.writeEntries(context);

      expect(context.modelRuntime).toBeUndefined();
      expect(await Bun.file(files[SsrDevBundler.bootstrapKey] ?? "").text()).toBe(
        'import "@apps/demo/lib/useClient";\nimport "@apps/demo/lib/st";\n',
      );
    });

  test("says once, not on every save, that an app missing its runtime files loads the whole runtime", async () => {
    const root = await makeTempRoot();
    await writeLib(root, pageFiles.slice(0, -1));
    await writeFrameworkBase(root);
    const warnings: string[] = [];
    const bundler = new SsrDevBundler(appOf(root, warnings));

    await bundler.context();
    await bundler.context();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toBe(
      "[client-runtime] the per-module runtime files of demo or a lib it mounts are missing, so every page of the development server loads the whole client runtime, not only what it uses. Run `akan sync demo`.",
    );

    await writeLib(root, pageFiles.slice(-1));
    expect((await bundler.context()).routeRuntime).toBeDefined();
    await Bun.file(path.join(root, "apps/demo/lib", pageFiles.at(-1) ?? "")).delete();
    await bundler.context();
    expect(warnings).toHaveLength(2);
  });

  test("loads per module again once a lib the app mounts is synced, with no change to the app's own files", async () => {
    const root = await makeTempRoot();
    await writeLib(root, pageFiles);
    await write(path.join(root, "apps/demo/lib/st.ts"), 'export { st as shared } from "@libs/shared/client";\n');
    await writeFrameworkBase(root);
    const warnings: string[] = [];
    const bundler = new SsrDevBundler(appOf(root, warnings));

    expect((await bundler.context()).routeRuntime).toBeUndefined();
    expect(warnings).toEqual([expect.stringContaining("runtime files of demo or a lib it mounts are missing")]);

    await write(path.join(root, "libs/shared/lib/st.ts"), "export const st = {};\n");
    expect((await bundler.context()).routeRuntime?.scopes).toEqual(["libs/shared", "apps/demo"]);
    expect(warnings).toHaveLength(1);
  });

  test("says what failed when the modules cannot be read, and loads per module again once they can", async () => {
    const root = await makeTempRoot();
    await writeLib(root, pageFiles);
    await writeFrameworkBase(root);
    const warnings: string[] = [];
    const bundler = new SsrDevBundler(appOf(root, warnings));
    const read = spyOn(RouteRuntime, "read").mockRejectedValue(new Error("memo.store.ts is unreadable"));
    try {
      expect((await bundler.context()).routeRuntime).toBeUndefined();
      await bundler.context();
    } finally {
      read.mockRestore();
    }

    expect(warnings).toEqual([
      expect.stringContaining("the modules of demo or a lib it mounts could not be read (memo.store.ts is unreadable)"),
    ]);
    expect(warnings[0]).toContain("Fix that, then run `akan sync demo`.");
    expect((await bundler.context()).routeRuntime).toBeDefined();
  });
});
