import { describe, expect, test } from "bun:test";
import { rm, stat, utimes } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText as write } from "../test/testHelpers";
import { resolveSsrPageEntries } from "./implicitRootLayout";

const makeTempRoot = tempDirs("akan-implicit-root-layout-");

describe("resolveSsrPageEntries", () => {
  test("inherits root layout static exports for grouped root boundaries", async () => {
    const appRoot = await makeTempRoot();
    const pageRoot = path.join(appRoot, "page");
    const rootLayoutPath = path.join(pageRoot, "_layout.tsx");
    const groupedLayoutPath = path.join(pageRoot, "(home)", "_layout.tsx");

    await write(path.join(appRoot, "env", "env.client.ts"), "export const env = {};\n");
    await write(
      rootLayoutPath,
      'export const theme = "dark";\nexport const fonts = [{ name: "pretendard" }];\nexport const head = null;\n',
    );
    await write(
      groupedLayoutPath,
      "export function generateHead() { return null; }\nexport default function Layout({ children }) { return children; }\n",
    );

    const entries = await resolveSsrPageEntries({
      appCwdPath: appRoot,
      appName: "demo",
      pageKeys: ["./_layout.tsx", "./(home)/_layout.tsx", "./(home)/_index.tsx"],
    });

    const groupedRoot = entries.find((entry) => entry.key === "./(home)/__root_layout.tsx");
    expect(groupedRoot).toBeDefined();
    expect(groupedRoot?.seedAbsPaths).toContain(rootLayoutPath);
    expect(groupedRoot?.seedAbsPaths).toContain(groupedLayoutPath);

    const generatedSource = await Bun.file(groupedRoot?.moduleAbsPath ?? "").text();
    expect(generatedSource).toContain('import * as inheritedModule from "../../../page/_layout.tsx";');
    expect(generatedSource).toContain(
      'const inheritedLayout = resolveRouteModule(inheritedModule as never, "page/_layout.tsx").module as LayoutModule;',
    );
    expect(generatedSource).not.toContain("<System.Provider");
    expect(generatedSource).toContain("export async function generateHead(props: PageProps)");
    // The ancestor root is a level of the route tree, which merges its head; this boundary returns only its own.
    expect(generatedSource).toContain("[userLayout].map((layout)");
    expect(generatedSource).toContain("return RouteHead.mergeNodes(heads);");
    expect(generatedSource).not.toContain("generateMetadata");
    expect(generatedSource).toContain("export const NotFound = userLayout.NotFound ?? inheritedLayout.NotFound;");
    expect(generatedSource).toContain("export const Error = userLayout.Error ?? inheritedLayout.Error;");
    expect(generatedSource).toContain("export const pageConfig = userLayout.pageConfig ?? inheritedLayout.pageConfig;");
    // The ancestor root is its own level of the stack, so inheriting its loading would nest it inside itself.
    expect(generatedSource).toContain("export const Loading = userLayout.Loading;");
    // Its guard runs from that level too, ahead of this one, and an MCP view takes its providers from there.
    expect(generatedSource).toContain("export const guard = userLayout.guard;");
    expect(generatedSource).not.toContain("McpAppRoot");
    expect(generatedSource).not.toContain("LevelBoundary");
    expect(generatedSource).toContain(
      "<UserLayout params={params} searchParams={searchParams}>{children}</UserLayout>",
    );
  });

  test("bounds the System root layout's own content inside System.Provider, for a server render only", async () => {
    const appRoot = await makeTempRoot();
    await write(path.join(appRoot, "env", "env.client.ts"), "export const env = {};\n");
    await write(
      path.join(appRoot, "page", "_layout.tsx"),
      "export default function Layout({ children }) { return children; }\n",
    );
    await write(
      path.join(appRoot, "page", "(home)", "_layout.tsx"),
      "export default function Layout({ children }) { return children; }\n",
    );

    const entries = await resolveSsrPageEntries({
      appCwdPath: appRoot,
      appName: "demo",
      pageKeys: ["./_layout.tsx", "./(home)/_layout.tsx", "./(home)/_index.tsx"],
    });

    const source = await Bun.file(
      entries.find((entry) => entry.key === "./__root_layout.tsx")?.moduleAbsPath ?? "",
    ).text();
    expect(source).toContain('import { RouteLevelBoundary } from "akanjs/webkit/RouteLevelBoundary.tsx";');
    expect(source).toContain(
      "  const layout = <UserLayout params={params} searchParams={searchParams}>{children}</UserLayout>;\n  return (\n    <System.Provider",
    );
    expect(source).toContain(
      '    >\n      {process.env.AKAN_PUBLIC_RENDER_ENV === "csr" ? layout : <RouteLevelBoundary>{layout}</RouteLevelBoundary>}\n    </System.Provider>',
    );
    expect(source.match(/<RouteLevelBoundary>/g)).toHaveLength(1);
    expect(source.slice(source.indexOf("export function McpAppRoot"))).not.toContain("RouteLevelBoundary");

    const nested = await Bun.file(
      entries.find((entry) => entry.key === "./(home)/__root_layout.tsx")?.moduleAbsPath ?? "",
    ).text();
    expect(nested).not.toContain("RouteLevelBoundary");
  });

  test("leaves the boundary out of a CSR build, which an MCP App view's namespace import of the layout shares", async () => {
    const appRoot = await makeTempRoot();
    await write(path.join(appRoot, "env", "env.client.ts"), "export const env = {};\n");
    await write(path.join(appRoot, "page", "_layout.tsx"), "export default ({ children }) => children;\n");
    const entries = await resolveSsrPageEntries({
      appCwdPath: appRoot,
      appName: "demo",
      pageKeys: ["./_layout.tsx", "./_index.tsx"],
    });
    const source = await Bun.file(
      entries.find((entry) => entry.key === "./__root_layout.tsx")?.moduleAbsPath ?? "",
    ).text();
    const compiled = (renderEnv: "csr" | "ssr") =>
      new Bun.Transpiler({
        loader: "tsx",
        define: { "process.env.AKAN_PUBLIC_RENDER_ENV": JSON.stringify(renderEnv) },
        trimUnusedImports: true,
      }).transformSync(source);

    expect(compiled("csr")).toContain("export const LevelBoundary = undefined;");
    expect(compiled("csr")).not.toMatch(/\bRouteLevelBoundary\b(?!\.tsx)/);
    expect(compiled("ssr")).toContain("export const LevelBoundary = RouteLevelBoundary;");
    expect(compiled("ssr")).toMatch(/import \{ ?RouteLevelBoundary ?\} from "akanjs\/webkit\/RouteLevelBoundary\.tsx"/);
  });

  test("keeps system provider for grouped root boundaries without an ancestor root", async () => {
    const appRoot = await makeTempRoot();
    const pageRoot = path.join(appRoot, "page");
    const groupedLayoutPath = path.join(pageRoot, "(home)", "_layout.tsx");

    await write(path.join(appRoot, "env", "env.client.ts"), "export const env = {};\n");
    await write(groupedLayoutPath, 'export const theme = "dark";\n');

    const entries = await resolveSsrPageEntries({
      appCwdPath: appRoot,
      appName: "demo",
      pageKeys: ["./(home)/_layout.tsx", "./(home)/_index.tsx"],
    });

    const groupedRoot = entries.find((entry) => entry.key === "./(home)/__root_layout.tsx");
    expect(groupedRoot).toBeDefined();

    const generatedSource = await Bun.file(groupedRoot?.moduleAbsPath ?? "").text();
    expect(generatedSource).toContain("<System.Provider");
    expect(generatedSource).toContain("export const theme = userLayout.theme ?? inheritedLayout.theme;");
    expect(generatedSource).toContain("theme={theme}");
    expect(generatedSource).toContain("export const viewport = userLayout.viewport ?? inheritedLayout.viewport;");
    expect(generatedSource).toContain("viewport={viewport}");
    expect(generatedSource).toContain("notices={userLayout.notices ?? inheritedLayout.notices}");
    expect(generatedSource).toContain("[inheritedLayout, userLayout].map((layout)");
    expect(generatedSource).toContain(
      "export const guard = RouteGuards.compose(inheritedLayout.guard, userLayout.guard);",
    );
    expect(generatedSource).toContain("export function McpAppRoot({ children, params, path }: McpAppRootProps) {");
    expect(generatedSource).toContain("<System.App");
    expect(generatedSource).toContain(
      'export const LevelBoundary = process.env.AKAN_PUBLIC_RENDER_ENV === "csr" ? undefined : RouteLevelBoundary;',
    );
    expect(generatedSource).toContain('import { allDictionary } from "../dict/useDict.ts";');
    expect(generatedSource).toContain(
      'allDictionary={process.env.AKAN_PUBLIC_RENDER_ENV === "ssr" ? allDictionary : undefined}',
    );
    expect(generatedSource).toContain(
      'if (process.env.AKAN_PUBLIC_RENDER_ENV === "ssr")\n  for (const [lang, dictionary] of Object.entries(allDictionary)) Translator.replace(',
    );
    expect(generatedSource).not.toContain("getAllDictionary");
    expect(generatedSource).not.toContain("// export default function GeneratedLayout");

    const generatedDictMacro = await Bun.file(path.join(appRoot, ".akan", "generated", "dict", "useDict.ts")).text();
    expect(generatedDictMacro).toContain(
      'import { getAllDictionary } from "@apps/demo/lib/dict" with { type: "macro" };',
    );
    expect(generatedDictMacro).toContain("export const allDictionary = getAllDictionary();");
  });

  test("bootstraps the client runtime and store, not the client barrel, at every root boundary", async () => {
    const appRoot = await makeTempRoot();
    const pageRoot = path.join(appRoot, "page");

    await write(path.join(appRoot, "env", "env.client.ts"), "export const env = {};\n");
    await write(path.join(appRoot, "lib", "st.ts"), "export const st = {};\n");
    await write(path.join(pageRoot, "(home)", "_layout.tsx"), 'export const theme = "dark";\n');
    await write(path.join(pageRoot, "(admin)", "_layout.tsx"), 'export const theme = "light";\n');

    const entries = await resolveSsrPageEntries({
      appCwdPath: appRoot,
      appName: "demo",
      pageKeys: ["./(home)/_layout.tsx", "./(home)/_index.tsx", "./(admin)/_layout.tsx", "./(admin)/users.tsx"],
    });

    const roots = entries.filter((entry) => entry.key.endsWith("__root_layout.tsx"));
    expect(roots.map((entry) => entry.key)).toEqual(["./(admin)/__root_layout.tsx", "./(home)/__root_layout.tsx"]);
    for (const root of roots) {
      const generatedSource = await Bun.file(root.moduleAbsPath).text();
      expect(generatedSource).toContain('import "@apps/demo/lib/useClient";\nimport "@apps/demo/lib/st";\n');
      expect(generatedSource).not.toContain("@apps/demo/client");
    }
  });

  test("registers the models' client references after the store, only where the per-route runtime asks for them", async () => {
    const appRoot = await makeTempRoot();
    await write(path.join(appRoot, "env", "env.client.ts"), "export const env = {};\n");
    await write(path.join(appRoot, "lib", "st.ts"), "export const st = {};\n");
    await write(path.join(appRoot, "page", "_layout.tsx"), 'export const theme = "dark";\n');
    const pageKeys = ["./_layout.tsx", "./_index.tsx"];
    const sourceOf = async (modelReferences?: boolean) => {
      const entries = await resolveSsrPageEntries({ appCwdPath: appRoot, appName: "demo", pageKeys, modelReferences });
      return Bun.file(entries.find((entry) => entry.key === "./__root_layout.tsx")?.moduleAbsPath ?? "").text();
    };

    const whole = await sourceOf();
    expect(whole).not.toContain("__client/refs");
    expect(await sourceOf(false)).toBe(whole);
    expect(await sourceOf(true)).toContain(
      'import "@apps/demo/lib/useClient";\nimport "@apps/demo/lib/st";\nimport "@apps/demo/lib/__client/refs";\n',
    );
  });

  test("imports no store bootstrap for an app without a store", async () => {
    const appRoot = await makeTempRoot();
    await write(path.join(appRoot, "env", "env.client.ts"), "export const env = {};\n");
    await write(path.join(appRoot, "page", "_layout.tsx"), 'export const theme = "dark";\n');

    const entries = await resolveSsrPageEntries({
      appCwdPath: appRoot,
      appName: "demo",
      pageKeys: ["./_layout.tsx", "./_index.tsx"],
    });

    const root = entries.find((entry) => entry.key === "./__root_layout.tsx");
    const generatedSource = await Bun.file(root?.moduleAbsPath ?? "").text();
    expect(generatedSource).toContain("<System.Provider");
    expect(generatedSource).not.toContain("@apps/demo/lib/");
    expect(generatedSource).not.toContain("@apps/demo/client");
  });

  test("awaits an async grouped root layout in the CSR bundle instead of mounting it as JSX", async () => {
    const appRoot = await makeTempRoot();
    const pageRoot = path.join(appRoot, "page");

    await write(path.join(appRoot, "env", "env.client.ts"), "export const env = {};\n");
    await write(
      path.join(pageRoot, "(user)", "_layout.tsx"),
      "export default async function Layout({ children }) { await Promise.resolve(); return <div>{children}</div>; }\n",
    );
    await write(
      path.join(pageRoot, "(sign)", "_layout.tsx"),
      "export default function Layout({ children }) { return children; }\n",
    );

    const entries = await resolveSsrPageEntries({
      appCwdPath: appRoot,
      appName: "demo",
      pageKeys: ["./(user)/_layout.tsx", "./(user)/self/_index.tsx", "./(sign)/_layout.tsx", "./(sign)/signin.tsx"],
    });

    const userRoot = entries.find((entry) => entry.key === "./(user)/__root_layout.tsx");
    const userSource = await Bun.file(userRoot?.moduleAbsPath ?? "").text();
    expect(userSource).toContain("<System.Provider");
    expect(userSource).toContain("export default async function GeneratedLayout(");
    expect(userSource).toContain("RouteDefinition.carryArgs(GeneratedLayout, userLayout.default);\n");
    expect(userSource).toContain('process.env.AKAN_PUBLIC_RENDER_ENV === "csr"');
    expect(userSource).toContain("? await UserLayout({ params, searchParams, children })");
    expect(userSource).toContain(": <UserLayout params={params} searchParams={searchParams}>{children}</UserLayout>;");
    expect(userSource).toContain(
      '      {process.env.AKAN_PUBLIC_RENDER_ENV === "csr" ? layout : <RouteLevelBoundary>{layout}</RouteLevelBoundary>}\n    </System.Provider>',
    );

    const signRoot = entries.find((entry) => entry.key === "./(sign)/__root_layout.tsx");
    const signSource = await Bun.file(signRoot?.moduleAbsPath ?? "").text();
    expect(signSource).toContain("<System.Provider");
    expect(signSource).toContain("export default function GeneratedLayout(");
    expect(signSource).not.toContain("await UserLayout(");
    expect(signSource).toContain(
      "  const layout = <UserLayout params={params} searchParams={searchParams}>{children}</UserLayout>;\n",
    );
  });

  test("returns the awaited node directly for an async nested root boundary", async () => {
    const appRoot = await makeTempRoot();
    const pageRoot = path.join(appRoot, "page");

    await write(path.join(appRoot, "env", "env.client.ts"), "export const env = {};\n");
    await write(
      path.join(pageRoot, "_layout.tsx"),
      "export default function Layout({ children }) { return children; }\n",
    );
    await write(
      path.join(pageRoot, "(home)", "_layout.tsx"),
      "const Layout = async ({ children }) => children;\nexport default Layout;\n",
    );

    const entries = await resolveSsrPageEntries({
      appCwdPath: appRoot,
      appName: "demo",
      pageKeys: ["./_layout.tsx", "./(home)/_layout.tsx", "./(home)/_index.tsx"],
    });

    const groupedRoot = entries.find((entry) => entry.key === "./(home)/__root_layout.tsx");
    const generatedSource = await Bun.file(groupedRoot?.moduleAbsPath ?? "").text();
    expect(generatedSource).not.toContain("<System.Provider");
    expect(generatedSource).toContain("export default async function GeneratedLayout(");
    expect(generatedSource).toContain("? await UserLayout({ params, searchParams, children })");
    expect(generatedSource).toContain("RouteDefinition.carryArgs(GeneratedLayout, userLayout.default);\n");
    expect(generatedSource).toContain("  return layout;\n}");
  });

  test("leaves a generated file that reads the same alone, since another build may be bundling it, and replaces one that does not", async () => {
    const appRoot = await makeTempRoot();
    await write(path.join(appRoot, "env", "env.client.ts"), "export const env = {};\n");
    await write(path.join(appRoot, "page", "_overrides.tsx"), "export default {};\n");
    await write(path.join(appRoot, "page", "_index.tsx"), "export default () => null;\n");
    const generated = async () => {
      const pageKeys = ["./_index.tsx", "./_overrides.tsx"];
      const entries = await resolveSsrPageEntries({ appCwdPath: appRoot, appName: "demo", pageKeys });
      const files = entries.map((entry) => entry.moduleAbsPath).filter((file) => file.includes("generated"));
      return await Promise.all(
        files.map(async (file) => ({ file, inode: (await stat(file)).ino, source: await Bun.file(file).text() })),
      );
    };

    const first = await generated();
    expect(first).toHaveLength(2);
    const old = new Date(2020, 0, 1);
    await Promise.all(first.map(({ file }) => utimes(file, old, old)));
    expect(await generated()).toEqual(first);
    for (const { file } of first) expect((await stat(file)).mtime).toEqual(old);

    for (const { file } of first) await Bun.write(file, "cut sho");
    const again = await generated();
    expect(again.map(({ source }) => source)).toEqual(first.map(({ source }) => source));
  });

  test("prunes generated wrappers whose route file moved away", async () => {
    const appRoot = await makeTempRoot();
    const pageRoot = path.join(appRoot, "page");
    await write(path.join(appRoot, "env", "env.client.ts"), "export const env = {};\n");
    await write(path.join(pageRoot, "a", "_overrides.tsx"), "export default {};\n");
    await write(path.join(pageRoot, "b", "_overrides.tsx"), "export default {};\n");
    await write(path.join(pageRoot, "(home)", "_layout.tsx"), "export default ({ children }) => children;\n");
    const resolve = async (pageKeys: string[]) =>
      await resolveSsrPageEntries({ appCwdPath: appRoot, appName: "demo", pageKeys });
    const generatedPaths = async (pageKeys: string[]) =>
      (await resolve(pageKeys))
        .filter((entry) => entry.moduleAbsPath.includes(`${path.sep}.akan${path.sep}`))
        .map((entry) => entry.moduleAbsPath);

    const before = await generatedPaths(["./(home)/_layout.tsx", "./a/_overrides.tsx", "./a/x.tsx"]);
    await rm(path.join(pageRoot, "(home)"), { recursive: true });
    await rm(path.join(pageRoot, "a"), { recursive: true });
    const after = await generatedPaths(["./b/_overrides.tsx", "./b/y.tsx"]);

    expect(before).toHaveLength(2);
    for (const stale of before) expect(await Bun.file(stale).exists()).toBe(false);
    expect(after).toHaveLength(2);
    for (const fresh of after) expect(await Bun.file(fresh).exists()).toBe(true);
  });

  test("leaves the wrappers of pages this route set lacks, which a build beside a dev server does not have", async () => {
    const appRoot = await makeTempRoot();
    const pageRoot = path.join(appRoot, "page");
    await write(path.join(appRoot, "env", "env.client.ts"), "export const env = {};\n");
    await write(path.join(pageRoot, "_layout.tsx"), "export default ({ children }) => children;\n");
    await write(path.join(pageRoot, "(e2e)", "_layout.tsx"), "export default ({ children }) => children;\n");
    await write(path.join(pageRoot, "(e2e)", "_overrides.tsx"), "export default {};\n");
    const shared = { appCwdPath: appRoot, appName: "demo" };
    const devOnly = ["./(e2e)/_layout.tsx", "./(e2e)/_overrides.tsx", "./(e2e)/x.tsx"];

    const dev = await resolveSsrPageEntries({ ...shared, pageKeys: ["./_layout.tsx", "./y.tsx", ...devOnly] });
    await resolveSsrPageEntries({ ...shared, pageKeys: ["./_layout.tsx", "./y.tsx"] });

    const wrappers = dev.map(({ moduleAbsPath }) => moduleAbsPath).filter((file) => file.includes(".akan"));
    expect(wrappers).toHaveLength(3);
    for (const wrapper of wrappers) expect(await Bun.file(wrapper).exists()).toBe(true);
  });
});
