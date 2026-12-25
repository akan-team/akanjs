import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText as write } from "../test/testHelpers";
import { CssCompiler } from "./cssCompiler";
import { StyleAssets } from "./styleAssets";

const makeTempRoot = tempDirs("akan-stylesheet-files-");

const buildSheet = async (files: Record<string, string>) => {
  const root = await makeTempRoot();
  const appDir = path.join(root, "apps/demo");
  for (const [file, content] of Object.entries(files)) await write(path.join(root, file), content);
  await write(path.join(appDir, "page/_index.tsx"), 'import "./styles.css";\nexport default () => null;\n');
  const warnings: string[] = [];
  const cssCompiler = new CssCompiler({
    workspace: { workspaceRoot: root },
    cwdPath: appDir,
    getTsConfig: async () => ({ compilerOptions: { paths: {} } }),
    getPageKeys: async () => ["./_index.tsx"],
    getConfig: async () => ({ barrelImports: [], basePaths: [] }),
  } as never);
  const artifactDir = path.join(root, "artifact");
  const { cssTextByUrl } = await StyleAssets.write({
    artifactDir,
    minify: true,
    cssByBasePath: await cssCompiler.getCssByBasePath(),
    fontCss: "",
    importedByBasePath: {},
    files: cssCompiler.stylesheetFiles,
    warn: (message) => warnings.push(message),
  });
  const served = (await readdir(path.join(artifactDir, "styles")))
    .filter((name) => !name.endsWith(".css"))
    .sort((a, b) => path.extname(a).localeCompare(path.extname(b)));
  const textOf = async (name: string) => await Bun.file(path.join(artifactDir, "styles", name)).text();
  return { css: Object.values(cssTextByUrl).join("\n"), served, textOf, warnings };
};

const mapPackage = {
  "node_modules/map-kit/package.json": '{"name":"map-kit"}',
  "node_modules/map-kit/dist/map.css": [
    "/* url(images/commented.png) */",
    ".layers{background-image:url(images/layers.png)}",
    '@font-face{font-family:MapIcons;src:url("../fonts/icons.eot?#iefix") format("embedded-opentype"),url(\'../fonts/icons.woff2\') format("woff2")}',
    ".pin{mask:url(images/pins.svg#red)}",
    ".pin::after{content:'url(images/quoted.png)'}",
    ".inline{background:url(data:image/png;base64,AA==)}",
    ".remote{background:url(https://cdn.example/a.png),url(//cdn.example/b.png),url(/logo.png),url(#clip)}",
  ].join("\n"),
  "node_modules/map-kit/dist/images/layers.png": "layers",
  "node_modules/map-kit/dist/images/pins.svg": "<svg/>",
  "node_modules/map-kit/fonts/icons.eot": "eot",
  "node_modules/map-kit/fonts/icons.woff2": "woff2",
};

describe("the files a stylesheet names", () => {
  test("a package's images and fonts are served beside the sheet under hashed names", async () => {
    const { css, served, textOf, warnings } = await buildSheet({
      ...mapPackage,
      "apps/demo/page/styles.css": '@import "map-kit/dist/map.css";\n',
    });
    const [eot, layers, pins, woff2] = served;
    expect(served).toEqual([
      expect.stringMatching(/^icons-[a-z0-9]+\.eot$/),
      expect.stringMatching(/^layers-[a-z0-9]+\.png$/),
      expect.stringMatching(/^pins-[a-z0-9]+\.svg$/),
      expect.stringMatching(/^icons-[a-z0-9]+\.woff2$/),
    ]);
    expect(await textOf(layers ?? "")).toBe("layers");
    expect(css).toContain(`url(/_akan/styles/${layers})`);
    expect(css).toContain(`/_akan/styles/${eot}?#iefix`);
    expect(css).toContain(`/_akan/styles/${woff2}`);
    expect(css).toContain(`/_akan/styles/${pins}#red`);
    expect(css).toContain("url(images/quoted.png)");
    for (const kept of ["data:image/png;base64,AA==", "https://cdn.example/a.png", "//cdn.example/b.png", "/logo.png"])
      expect(css).toContain(kept);
    expect(warnings).toEqual([]);
  });

  test("the app's own sheet is read the same way, through Tailwind too, and only what the result names is copied", async () => {
    const { css, served } = await buildSheet({
      "node_modules/tailwindcss/package.json": '{"name":"tailwindcss"}',
      "apps/demo/page/styles.css":
        '@theme { --color-brand: red; }\n@utility unused-photo { background: url("./unused.png"); }\n.hero { background: url("./art/hero%20one.png"); }\n',
      "apps/demo/page/art/hero one.png": "hero",
      "apps/demo/page/unused.png": "unused",
    });
    expect(served).toEqual([expect.stringMatching(/^hero_one-[a-z0-9]+\.png$/)]);
    expect(css).toContain(`url(/_akan/styles/${served[0]})`);
  });

  test("an address with no file beside the sheet, or one that is no image, font or medium, is left and named", async () => {
    const { css, served, warnings } = await buildSheet({
      "apps/demo/page/styles.css": ".a { background: url(../img/gone.png); }\n.b { background: url(../../../.env); }\n",
      ".env": "SECRET=1",
    });
    expect(served).toEqual([]);
    expect(css).toContain("url(../img/gone.png)");
    expect(css).toContain("url(../../../.env)");
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain(path.join("page", "styles.css"));
    expect(warnings[0]).toContain("url(../img/gone.png)");
    expect(warnings[0]).toContain("public/");
  });
});
