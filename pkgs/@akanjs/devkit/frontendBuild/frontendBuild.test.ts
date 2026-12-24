import { describe, expect, test } from "bun:test";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { RoutesManifest } from "akanjs/server/buildContract";
import { tempDirs, writeText as write } from "../test/testHelpers";
import { CsrArtifactBuilder } from "./csrArtifactBuilder";
import { CssCompiler, isIgnoredNodeModuleSource } from "./cssCompiler";
import { CssImportResolver } from "./cssImportResolver";
import { DevChangePlanner } from "./devChangePlanner";
import { DevGeneratedIndexSync } from "./devGeneratedIndexSync";
import { HmrChangeClassifier } from "./hmrChangeClassifier";
import { HtmlInliner } from "./htmlInliner";
import { PagesBundleBuilder } from "./pagesBundleBuilder";
import { PagesEntrySourceGenerator } from "./pagesEntrySourceGenerator";
import { RoutesManifestArtifactSerializer } from "./routesManifestArtifactSerializer";
import { SsrBaseArtifactBuilder } from "./ssrBaseArtifactBuilder";
import { StyleAssets } from "./styleAssets";

const makeTempRoot = tempDirs("akan-devkit-frontend-");

describe("PagesEntrySourceGenerator", () => {
  const toSpecifier = (absPath: string) => path.resolve(absPath).split(path.sep).join("/");
  const indexAbs = path.resolve("/repo/apps/demo/page/_index.tsx");
  const adminAbs = path.resolve("/repo/apps/demo/page/admin.tsx");
  const entries = [
    { key: "./_index.tsx", moduleAbsPath: indexAbs },
    { key: "./admin.tsx", moduleAbsPath: adminAbs },
  ];

  test("generates dynamic import source using forward-slash module paths", () => {
    const source = PagesEntrySourceGenerator.generate(entries);

    expect(source).toBe(
      [
        "export const pages = {",
        `  "./_index.tsx": () => import(${JSON.stringify(toSpecifier(indexAbs))}),`,
        `  "./admin.tsx": () => import(${JSON.stringify(toSpecifier(adminAbs))}),`,
        "};",
        "",
      ].join("\n"),
    );
  });

  test("generates static import source for single-file CSR bundles", async () => {
    const source = await PagesEntrySourceGenerator.generateStatic(entries);

    expect(source).toBe(
      [
        `import * as page0 from ${JSON.stringify(toSpecifier(indexAbs))};`,
        `import * as page1 from ${JSON.stringify(toSpecifier(adminAbs))};`,
        "export const pages = {",
        '  "./_index.tsx": { loader: async () => page0, isAsyncDefault: false },',
        '  "./admin.tsx": { loader: async () => page1, isAsyncDefault: false },',
        "};",
        "",
      ].join("\n"),
    );
  });

  test("marks async default exports for static CSR bundles", async () => {
    const root = await makeTempRoot();
    const indexPath = path.join(root, "page/_index.tsx");
    const adminPath = path.join(root, "page/admin.tsx");
    const typedPath = path.join(root, "page/typed.tsx");
    const expressionPath = path.join(root, "page/expression.tsx");
    const namedExportPath = path.join(root, "page/named-export.tsx");
    await write(indexPath, "export default async function Page() { return null; }");
    await write(adminPath, "const Admin = async () => null;\nexport default Admin;");
    await write(typedPath, "const Typed: () => Promise<null> = async () => null;\nexport default Typed;");
    await write(expressionPath, "export default async () => null;");
    await write(namedExportPath, "async function NamedExport() { return null; }\nexport { NamedExport as default };");

    const source = await PagesEntrySourceGenerator.generateStatic([
      { key: "./_index.tsx", moduleAbsPath: indexPath },
      { key: "./admin.tsx", moduleAbsPath: adminPath },
      { key: "./typed.tsx", moduleAbsPath: typedPath },
      { key: "./expression.tsx", moduleAbsPath: expressionPath },
      { key: "./named-export.tsx", moduleAbsPath: namedExportPath },
    ]);

    expect(source).toContain('"./_index.tsx": { loader: async () => page0, isAsyncDefault: true },');
    expect(source).toContain('"./admin.tsx": { loader: async () => page1, isAsyncDefault: true },');
    expect(source).toContain('"./typed.tsx": { loader: async () => page2, isAsyncDefault: true },');
    expect(source).toContain('"./expression.tsx": { loader: async () => page3, isAsyncDefault: true },');
    expect(source).toContain('"./named-export.tsx": { loader: async () => page4, isAsyncDefault: true },');
  });

  test("imports a route lazily with the declaration read off its chain, and the others as the static source does", async () => {
    const root = await makeTempRoot();
    const abs = (file: string) => path.join(root, "page", file);
    const client = 'import { layout, page } from "akanjs/client";\n';
    await write(abs("_index.tsx"), "export default function Page() { return null; }");
    await write(
      abs("org/_layout.tsx"),
      `${client}export default layout().param("orgId", String).notFound(() => null).render(({ children }) => children);`,
    );
    await write(
      abs("org/[orgId]/_index.tsx"),
      `${client}export default page()\n  .param("orgId", String)\n  .search("tab", String)\n  .config({ transition: "stack", topInset: { base: 48, md: 0 } })\n  .guard(async () => {})\n  .loading(() => null)\n  .render(() => null);`,
    );
    await write(abs("setting.tsx"), `${client}export default page().config(shared).render(() => null);`);
    const pageEntries = ["./_index.tsx", "./org/[orgId]/_index.tsx", "./org/_layout.tsx", "./setting.tsx"].map(
      (key) => ({ key, moduleAbsPath: abs(key) }),
    );

    const source = await new PagesEntrySourceGenerator(pageEntries).generateDeclared();

    expect(source).toBe(
      [
        `import * as page0 from ${JSON.stringify(toSpecifier(abs("_index.tsx")))};`,
        `import * as page3 from ${JSON.stringify(toSpecifier(abs("setting.tsx")))};`,
        "export const pages = {",
        '  "./_index.tsx": { loader: async () => page0, isAsyncDefault: false },',
        `  "./org/[orgId]/_index.tsx": { loader: () => import(${JSON.stringify(toSpecifier(abs("org/[orgId]/_index.tsx")))}), isAsyncDefault: true, declaration: {"args":[{"kind":"param","name":"orgId"},{"kind":"search","name":"tab"}],"pageConfig":{"transition":"stack","topInset":{"base":48,"md":0}},"hasGuard":true,"hasLoading":true} },`,
        `  "./org/_layout.tsx": { loader: () => import(${JSON.stringify(toSpecifier(abs("org/_layout.tsx")))}), isAsyncDefault: true, declaration: {"args":[{"kind":"param","name":"orgId"}],"hasNotFound":true} },`,
        '  "./setting.tsx": { loader: async () => page3, isAsyncDefault: true },',
        "};",
        "",
      ].join("\n"),
    );
    expect(await new PagesEntrySourceGenerator(pageEntries.slice(0, 1)).generateDeclared()).toBe(
      await PagesEntrySourceGenerator.generateStatic(pageEntries.slice(0, 1)),
    );
  });
});

describe("PagesBundleBuilder", () => {
  test("stubs CSS imports in the server pages bundle", async () => {
    const root = await makeTempRoot();
    const entry = path.join(root, "entry.tsx");
    const css = path.join(root, "styles.css");
    const outdir = path.join(root, "out");
    await write(entry, ['import "./styles.css";', "export const marker = 1;", ""].join("\n"));
    await write(
      css,
      ['@plugin "tailwind-scrollbar" {', "  themes: false;", "}", "@theme {", "  --color-primary: red;", "}", ""].join(
        "\n",
      ),
    );

    const result = await Bun.build({
      entrypoints: [entry],
      outdir,
      target: "bun",
      format: "esm",
      plugins: [PagesBundleBuilder.createCssStubPlugin()],
    });

    expect(result.success).toBe(true);
    expect(result.logs).toEqual([]);
    expect(result.outputs.some((output) => output.kind === "entry-point")).toBe(true);
  });
});

describe("CsrArtifactBuilder", () => {
  test("replaces module script src with inline script", async () => {
    const html = [
      "<html>",
      "<head></head>",
      "<body>",
      '<script type="module" crossorigin src="./chunk.js"></script>',
      "</body>",
      "</html>",
    ].join("\n");

    const inlined = await HtmlInliner.replaceModuleScriptSrc(html, (src) => {
      expect(src).toBe("./chunk.js");
      return 'console.log("</script>");';
    });

    expect(inlined).toContain('<script type="module">\nconsole.log("<\\/script>");\n</script>');
    expect(inlined).not.toContain("src=");
  });

  test("creates inline stylesheet with the closing tag escaped", () => {
    const style = HtmlInliner.createInlineStyle("body::before{content:'</style>';}");

    expect(style).toBe("<style data-akan-css=\"active\">\nbody::before{content:'<\\/style>';}\n</style>");
  });

  test("injects into the real head even when an inline bundle quotes body and head tags", () => {
    const bundle = 'console.info("<body>", "</head>", "<!--");';
    const html = [
      "<!doctype html>",
      "<html>",
      "<head>",
      `<script type="module">${bundle}</script>`,
      "</head>",
      '<body><div id="root"></div></body>',
      "</html>",
    ].join("\n");

    const first = HtmlInliner.injectBeforeHeadEnd(html, "<style>a{}</style>");
    const second = HtmlInliner.injectBeforeHeadEnd(first, "<style>b{}</style>");

    expect(second.startsWith("<!doctype html>")).toBe(true);
    expect(second.indexOf("<style>a{}</style>")).toBeGreaterThan(second.indexOf(bundle));
    expect(second.indexOf("<style>b{}</style>")).toBeGreaterThan(second.indexOf("<style>a{}</style>"));
    expect(second.indexOf("<style>b{}</style>")).toBeLessThan(second.indexOf("\n</head>"));
  });

  test("never prepends: without a head the snippet lands before body, else at the end", () => {
    expect(HtmlInliner.injectBeforeHeadEnd("<html><body></body></html>", "<style></style>")).toBe(
      "<html><style></style>\n<body></body></html>",
    );
    expect(HtmlInliner.injectBeforeHeadEnd("<div></div>", "<style></style>")).toBe("<div></div>\n<style></style>");
  });

  test("blanks embedded bodies the way the HTML tokenizer closes them", () => {
    const blank = (html: string) => HtmlInliner.blankEmbeddedContent(html).trim();

    expect(blank("<script>a</script >")).toBe("");
    expect(blank("<script>a</script\t\n bar>")).toBe("");
    expect(blank("<SCRIPT>a</SCRIPT>")).toBe("");
    expect(blank("<style>a</style foo>")).toBe("");
    expect(blank("<!-- a --!></head>")).toBe("</head>");
    expect(blank("<script>a</scripts></head>")).toBe("");
    expect(blank("<!-- a </head>")).toBe("");
    expect(HtmlInliner.blankEmbeddedContent(`<!--${"<!--".repeat(50_000)}`)).toHaveLength(200_004);
    expect(HtmlInliner.blankEmbeddedContent(`<script>${"</script\t".repeat(50_000)}`)).toHaveLength(450_008);
  });

  test("gives each basePath its own routes plus the routes outside every basePath", () => {
    const entries = [
      { key: "./_layout.tsx", moduleAbsPath: "/repo/page/_layout.tsx" },
      { key: "./(sign)/signin.tsx", moduleAbsPath: "/repo/page/(sign)/signin.tsx" },
      {
        key: "./office/__root_layout.tsx",
        moduleAbsPath: "/repo/.akan/generated/root-layouts/office__root_layout.tsx",
      },
      { key: "./office/_index.tsx", moduleAbsPath: "/repo/page/office/_index.tsx" },
      {
        key: "./(user)/soft/__root_layout.tsx",
        moduleAbsPath: "/repo/.akan/generated/root-layouts/soft__root_layout.tsx",
      },
      { key: "./(user)/soft/home.tsx", moduleAbsPath: "/repo/page/(user)/soft/home.tsx" },
    ];
    const basePaths = ["office", "soft"];

    expect(CsrArtifactBuilder.pageEntriesForBasePath(entries, "office", basePaths).map((entry) => entry.key)).toEqual([
      "./_layout.tsx",
      "./(sign)/signin.tsx",
      "./office/__root_layout.tsx",
      "./office/_index.tsx",
    ]);
    expect(CsrArtifactBuilder.pageEntriesForBasePath(entries, "soft", basePaths).map((entry) => entry.key)).toEqual([
      "./_layout.tsx",
      "./(sign)/signin.tsx",
      "./(user)/soft/__root_layout.tsx",
      "./(user)/soft/home.tsx",
    ]);
    expect(CsrArtifactBuilder.pageEntriesForBasePath(entries, "", [])).toEqual(entries);
  });

  test("keeps route stylesheets out of the browser bundle so the HTML links no CSS", async () => {
    const root = await makeTempRoot();
    const htmlPath = path.join(root, "src/index.html");
    await write(
      htmlPath,
      '<!doctype html><html><head></head><body><script type="module" src="./index.csr.tsx"></script></body></html>',
    );
    await write(path.join(root, "src/index.csr.tsx"), 'import "./styles.css";\nconsole.info("boot");\n');
    await write(path.join(root, "src/styles.css"), ":root { --foreground: #fff; }\n");

    const result = await Bun.build({
      target: "browser",
      entrypoints: [htmlPath],
      root: path.join(root, "src"),
      outdir: path.join(root, "out"),
      plugins: [PagesBundleBuilder.createCssStubPlugin()],
    });

    expect(result.success).toBe(true);
    expect(result.outputs.some((output) => output.path.endsWith(".css"))).toBe(false);
    expect(await readFile(path.join(root, "out/index.html"), "utf8")).not.toContain("stylesheet");
  });
});

describe("SsrBaseArtifactBuilder", () => {
  test("a dev artifact serves every web surface, and a build the one akan.config.ts keeps", () => {
    for (const web of [
      { ssr: true, csr: false },
      { ssr: false, csr: false },
    ]) {
      expect(SsrBaseArtifactBuilder.servedWeb({ production: false }, web)).toEqual({ ssr: true, csr: true });
      expect(SsrBaseArtifactBuilder.servedWeb({ production: true }, web)).toEqual(web);
    }
  });

  test("minifies CSS assets only for production builds", async () => {
    const css = [
      ".card {",
      "  color: red;",
      "  padding: 1rem;",
      "}",
      "",
      "@media (width >= 768px) {",
      "  .card {",
      "    color: blue;",
      "  }",
      "}",
      "",
    ].join("\n");

    const development = StyleAssets.prepare(css, { basePath: "", minify: false });
    const production = StyleAssets.prepare(css, { basePath: "", minify: true });

    expect(development).toContain(".card");
    expect(development).toContain("color: red");
    expect(production.length).toBeLessThan(css.length);
    expect(production).toContain(".card{");
    expect(production).not.toContain("\n  ");
  });
});

describe("RoutesManifestArtifactSerializer", () => {
  test("serializes absolute artifact paths relative to artifact directory", () => {
    const manifest = {
      knownEntries: ["/repo/dist/apps/demo/.akan/artifact/pages.js", "already-relative.js"],
      clientManifest: {
        "/repo/dist/apps/demo/.akan/artifact/client.js": { file: "client.js" },
      },
      ssrManifest: {
        moduleMap: {
          "/entry": {
            default: {
              id: "/repo/dist/apps/demo/.akan/artifact/server/page.js",
              chunks: ["/repo/dist/apps/demo/.akan/artifact/chunks/a.js", "chunks/b.js"],
              name: "default",
            },
          },
        },
      },
    } as unknown as RoutesManifest;

    const serialized = RoutesManifestArtifactSerializer.serialize(manifest, "/repo/dist/apps/demo/.akan/artifact");
    expect(serialized.knownEntries).toEqual(["pages.js", "already-relative.js"]);
    expect(Object.keys(serialized.clientManifest)).toEqual(["client.js"]);
    expect(serialized.ssrManifest.moduleMap["/entry"]?.default?.id).toBe("server/page.js");
    expect(serialized.ssrManifest.moduleMap["/entry"]?.default?.chunks).toEqual(["chunks/a.js", "chunks/b.js"]);

    const production = RoutesManifestArtifactSerializer.serialize(manifest, "/repo/dist/apps/demo/.akan/artifact", {
      production: true,
    });
    expect(production.knownEntries).toBeUndefined();
  });
});

describe("HmrChangeClassifier", () => {
  test("classifies code, css, config, and ignored files", () => {
    const classifier = new HmrChangeClassifier();
    const app = path.resolve("/repo/apps/demo");
    expect(classifier.classify(path.join(app, "page/_index.tsx"))).toBe("code");
    expect(classifier.classify(path.join(app, "page/styles.css"))).toBe("css");
    expect(classifier.classify(path.join(app, "akan.config.ts"))).toBe("config");
    expect(classifier.classify(path.join(app, ".DS_Store"))).toBe("ignore");
    expect(classifier.classify(path.join(app, "node_modules/pkg/index.ts"))).toBe("ignore");
    expect(classifier.classify(path.join(app, ".akan/generated/page.tsx"))).toBe("ignore");
    expect(classifier.classify(path.join(app, "public/logo.png"))).toBe("ignore");
  });

  test("counts a .json where code lives as code, and one an app only serves, writes or is configured by as nothing", () => {
    const classifier = new HmrChangeClassifier();
    const kindOf = (file: string) => classifier.classify(path.resolve("/repo", file));
    expect(kindOf("apps/demo/common/cities.json")).toBe("code");
    expect(kindOf("libs/shared/lib/user/data/roles.json")).toBe("code");
    expect(kindOf("apps/demo/page/tsconfig.json")).toBe("config");
    for (const file of [
      "apps/demo/akan.app.json",
      "apps/demo/akan.budget.json",
      "apps/demo/public/manifest.json",
      "apps/demo/private/seed.json",
      "apps/demo/script/baseline.json",
      "apps/demo/local/storage/common/a.json",
      "pkgs/akanjs/common/data.json",
    ])
      expect([file, kindOf(file)]).toEqual([file, "ignore"]);
  });
});

describe("DevGeneratedIndexSync", () => {
  test("updates barrel facet index for file add and delete", async () => {
    const root = await makeTempRoot();
    const foo = path.join(root, "libs/shared/common/foo.ts");
    const index = path.join(root, "libs/shared/common/index.ts");
    const sync = new DevGeneratedIndexSync({ workspaceRoot: root });

    await write(foo, "export const foo = 1;\n");
    const added = await sync.syncForBatch([foo]);

    expect(added.errors).toEqual([]);
    expect(added.changedFiles).toEqual([index]);
    expect(await readFile(index, "utf8")).toBe('export * from "./foo";\n');

    await rm(foo);
    const removed = await sync.syncForBatch([foo]);

    expect(removed.errors).toEqual([]);
    expect(removed.changedFiles).toEqual([index]);
    expect(await readFile(index, "utf8")).toBe("export {};\n");
  });

  test("ignores server/client folders as barrel facets", async () => {
    const root = await makeTempRoot();
    const serverFile = path.join(root, "libs/shared/server/foo.ts");
    const clientFile = path.join(root, "libs/shared/client/foo.ts");
    const sync = new DevGeneratedIndexSync({ workspaceRoot: root });

    await write(serverFile, "export const foo = 1;\n");
    await write(clientFile, "export const foo = 1;\n");
    const result = await sync.syncForBatch([serverFile, clientFile]);

    expect(result.errors).toEqual([]);
    expect(result.changedFiles).toEqual([]);
  });

  test("ignores individual module UI file changes for module index sync", async () => {
    const root = await makeTempRoot();
    const template = path.join(root, "libs/shared/lib/admin/Admin.Template.tsx");
    const sync = new DevGeneratedIndexSync({ workspaceRoot: root });

    await write(template, "export const Admin = () => null;\n");
    const result = await sync.syncForBatch([template]);

    expect(result.errors).toEqual([]);
    expect(result.changedFiles).toEqual([]);
  });
});

describe("DevChangePlanner", () => {
  test("classifies server, client, shared, and generated barrel changes", () => {
    const root = path.resolve("/repo");
    const planner = new DevChangePlanner({ workspaceRoot: root });
    const generatedIndex = path.join(root, "libs/shared/common/index.ts");
    const plan = planner.plan({
      generation: 7,
      files: [
        path.join(root, "libs/shared/lib/admin/admin.service.ts"),
        path.join(root, "libs/shared/lib/admin/Admin.Template.tsx"),
        path.join(root, "libs/shared/lib/admin/admin.constant.ts"),
        path.join(root, "libs/shared/common/foo.ts"),
      ],
      kinds: ["code"],
      generatedFiles: [generatedIndex],
    });

    expect(plan.generatedFiles).toEqual([generatedIndex]);
    expect(plan.files).toContain(generatedIndex);
    expect(plan.roles).toEqual(["barrel", "client", "server", "shared"]);
    expect(plan.actions).toEqual(["rebuild-client", "restart-backend"]);
    expect(plan.reasonByFile[generatedIndex]).toContain("generated-index");
  });

  test("keeps css-only and config changes separate from backend restarts", () => {
    const root = "/repo";
    const planner = new DevChangePlanner({ workspaceRoot: root });

    expect(
      planner.plan({ generation: 1, files: [`${root}/apps/akan/page/style.css`], kinds: ["css"] }).actions,
    ).toEqual(["rebuild-css"]);
    expect(
      planner.plan({ generation: 2, files: [`${root}/apps/akan/akan.config.ts`], kinds: ["config"] }).actions,
    ).toEqual(["restart-dev-host"]);
  });

  test("plans a data file as the code of its folder, never as a child of the generated barrel", () => {
    const root = path.resolve("/repo");
    const planner = new DevChangePlanner({ workspaceRoot: root });
    const rolesOf = (file: string) =>
      planner.plan({ generation: 1, files: [path.join(root, file)], kinds: ["code"] }).roles;
    expect(rolesOf("apps/demo/common/cities.json")).toEqual(["shared"]);
    expect(rolesOf("apps/demo/page/map/pins.json")).toEqual(["client"]);
    expect(rolesOf("libs/shared/srvkit/regions.json")).toEqual(["server"]);
    expect(rolesOf("apps/demo/lib/task/seed.json")).toEqual(["shared"]);
    expect(rolesOf("apps/demo/public/manifest.json")).toEqual([]);
  });

  test("restarts only the backend for macro-backed dictionary and signal metadata, which the plan marks", () => {
    const root = path.resolve("/repo");
    const planner = new DevChangePlanner({ workspaceRoot: root });
    const dictionaryFile = path.join(root, "apps/demo/lib/_demo/demo.dictionary.ts");
    const dictionaryPlan = planner.plan({
      generation: 3,
      files: [dictionaryFile],
      kinds: ["code"],
    });
    const signalPlan = planner.plan({
      generation: 4,
      files: [path.join(root, "libs/shared/lib/admin/admin.signal.ts")],
      kinds: ["code"],
    });

    expect(dictionaryPlan.actions).toEqual(["rebuild-client", "restart-backend"]);
    expect(dictionaryPlan).toMatchObject({ metadataFiles: [dictionaryFile], restartsBackend: true });
    expect(signalPlan.actions).toEqual(["rebuild-client", "restart-backend"]);
    expect(signalPlan.metadataFiles).toEqual([path.join(root, "libs/shared/lib/admin/admin.signal.ts")]);
    const clientPlan = planner.plan({
      generation: 5,
      files: [path.join(root, "apps/demo/ui/Button.tsx"), path.join(root, "apps/demo/lib/useServer.ts")],
      kinds: ["code"],
    });
    expect(clientPlan.metadataFiles).toEqual([path.join(root, "apps/demo/lib/useServer.ts")]);
    expect(
      planner.plan({ generation: 6, files: [path.join(root, "apps/demo/ui/Button.tsx")], kinds: ["code"] }),
    ).toMatchObject({
      metadataFiles: [],
      restartsBackend: false,
    });
  });

  test("a failed generated-index sync reports the error and leaves the backend running", () => {
    const root = path.resolve("/repo");
    const plan = new DevChangePlanner({ workspaceRoot: root }).plan({
      generation: 7,
      files: [path.join(root, "apps/demo/lib/task/task.service.ts")],
      kinds: ["code"],
      syncFailed: true,
    });
    expect(plan.actions).toEqual(["report-error", "restart-backend"]);
    expect(plan.restartsBackend).toBe(false);
  });

  test("owns the config and source file tables the watcher classifies by", () => {
    expect(DevChangePlanner.isConfigFile("/repo/apps/demo/akan.config.ts")).toBe(true);
    expect(DevChangePlanner.isConfigFile("/repo/apps/demo/lib/akan.config.tsx")).toBe(false);
    expect(DevChangePlanner.isSourceFile("/repo/apps/demo/a.MJS")).toBe(true);
    expect(DevChangePlanner.isSourceFile("/repo/apps/demo/a.css")).toBe(false);
  });
});

describe("CssImportResolver", () => {
  test("identifies package names and css files", () => {
    expect(CssImportResolver.getPackageName("@scope/pkg/button")).toBe("@scope/pkg");
    expect(CssImportResolver.getPackageName("plain-package/styles")).toBe("plain-package");
    expect(CssImportResolver.getPackageName("@broken")).toBeNull();
    expect(CssImportResolver.isCssFile("/repo/style.css")).toBe(true);
    expect(CssImportResolver.isCssFile("/repo/style.scss")).toBe(false);
  });

  test("resolves css from exact and wildcard tsconfig paths", async () => {
    const root = await makeTempRoot();
    await write(path.join(root, "styles/global.css"), "body {}\n");
    await write(path.join(root, "libs/ui/button/styles.css"), ".button {}\n");

    const resolver = new CssImportResolver(root, {
      "@styles/global": ["styles/global"],
      "@libs/ui/*": ["libs/ui/*"],
    });

    expect(await resolver.resolve("@styles/global", root)).toBe(path.join(root, "styles/global.css"));
    expect(await resolver.resolve("@libs/ui/button", root)).toBe(path.join(root, "libs/ui/button/styles.css"));
    expect(await resolver.resolve("@libs/ui/missing", root)).toBeNull();
  });

  test("never substitutes the package stylesheet for a subpath that does not exist", async () => {
    const root = await makeTempRoot();
    await write(
      path.join(root, "node_modules/vendor/package.json"),
      JSON.stringify({ name: "vendor", style: "index.css" }),
    );
    await write(path.join(root, "node_modules/vendor/index.css"), ".vendor {}\n");

    const resolver = new CssImportResolver(root, {});

    expect(await resolver.resolve("vendor", root)).toBe(path.join(root, "node_modules/vendor/index.css"));
    expect(await resolver.resolve("vendor/ui/tokens.css", root)).toBeNull();
  });

  test("resolves css from single-package Akan workspace subpaths", async () => {
    const root = await makeTempRoot();
    await write(path.join(root, "pkgs/akanjs/ui/styles.css"), "body {}\n");

    const resolver = new CssImportResolver(root, {
      "akanjs/ui/*": ["pkgs/akanjs/ui/*"],
    });

    expect(await resolver.resolve("akanjs/ui/styles.css", root)).toBe(path.join(root, "pkgs/akanjs/ui/styles.css"));
  });
});

describe("CssCompiler", () => {
  const cssCompilerFor = (root: string, cwdPath: string, app: object = {}) =>
    new CssCompiler({
      workspace: { workspaceRoot: root },
      cwdPath,
      getTsConfig: async () => ({ compilerOptions: { paths: {} } }),
      ...app,
    } as never);

  test("scans installed akanjs sources while ignoring other node_modules", async () => {
    expect(isIgnoredNodeModuleSource("/repo/node_modules/react/index.js")).toBe(true);
    expect(isIgnoredNodeModuleSource("/repo/node_modules/akanjs/ui/Button.tsx")).toBe(false);
  });

  test("includes Tailwind candidates from installed akanjs ui sources", async () => {
    const root = await makeTempRoot();
    const cssPath = path.join(root, "node_modules/akanjs/ui/styles.css");
    const uiSource = path.join(root, "node_modules/akanjs/ui/Button.tsx");
    const tailwindCssPath = fileURLToPath(await import.meta.resolve("tailwindcss/index.css"));
    await write(cssPath, `@import ${JSON.stringify(tailwindCssPath)};\n@source "./**/*";\n`);
    await write(uiSource, 'export const Button = () => <button className="text-fuchsia-500" />;\n');

    // The candidate cache lands under `<cwdPath>/.akan/cache`, so keep it inside this test's temp root.
    const compiler = cssCompilerFor(root, root);
    const css = await compiler.compileCss([cssPath], []);

    expect(css).toContain(".text-fuchsia-500");
  });

  test("fails loudly on a stylesheet import that resolves to nothing", async () => {
    const root = await makeTempRoot();
    const cssPath = path.join(root, "apps/demo/page/styles.css");
    await write(cssPath, '@import "../../../libs/shared/ui/tokens.css";\n');

    const compiler = cssCompilerFor(root, path.join(root, "apps/demo"));

    await expect(compiler.compileCss([cssPath], [])).rejects.toThrow(
      /failed to resolve stylesheet import "\.\.\/\.\.\/\.\.\/libs\/shared\/ui\/tokens\.css"/,
    );
  });

  test("reports every @import per base path so the written asset can be checked against it", async () => {
    const root = await makeTempRoot();
    const appDir = path.join(root, "apps/demo");
    await write(path.join(appDir, "page/_index.tsx"), 'import "./styles.css";\nexport default () => null;\n');
    await write(path.join(appDir, "page/styles.css"), '@import "../../../libs/shared/ui/brand.css";\n');
    await write(path.join(root, "libs/shared/ui/brand.css"), ":root { --kakao: #fee500; --naver: #1ec800; }\n");

    const compiler = cssCompilerFor(root, appDir, {
      getPageKeys: async () => ["./_index.tsx"],
      getConfig: async () => ({ barrelImports: [], basePaths: [] }),
    });
    const cssByBasePath = await compiler.getCssByBasePath();

    expect(cssByBasePath[""]).toContain("--kakao");
    expect(compiler.importedStylesheetsByBasePath[""]).toEqual([
      { cssPath: path.join(root, "libs/shared/ui/brand.css"), declaredNames: ["--kakao", "--naver"] },
    ]);
  });

  test("compiles lib-owned tokens ahead of the app stylesheets that may override them", async () => {
    const root = await makeTempRoot();
    const appDir = path.join(root, "apps/demo");
    await write(
      path.join(appDir, "page/_index.tsx"),
      'import "./styles.css";\nimport { Card } from "@libs/shared/ui";\nexport default () => <Card />;\n',
    );
    await write(path.join(appDir, "page/styles.css"), ":root { --brand: #111111; }\n");
    await write(path.join(root, "libs/shared/ui/index.ts"), "export const Card = () => null;\n");
    await write(path.join(root, "libs/shared/ui/tokens.css"), ":root { --kakao: #fee500; }\n");
    await write(path.join(root, "libs/unused/ui/tokens.css"), ":root { --unused: #000000; }\n");

    const compiler = cssCompilerFor(root, appDir, {
      getPageKeys: async () => ["./_index.tsx"],
      getConfig: async () => ({ barrelImports: [] }),
      getTsConfig: async () => ({ compilerOptions: { paths: { "@libs/*": ["./libs/*"] } } }),
    });
    const { cssPaths } = await compiler.discoverCssAndSources();

    expect(cssPaths).toEqual([path.join(root, "libs/shared/ui/tokens.css"), path.join(appDir, "page/styles.css")]);
  });
});
