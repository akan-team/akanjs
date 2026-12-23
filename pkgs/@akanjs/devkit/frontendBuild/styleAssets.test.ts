import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs } from "../test/testHelpers";
import { StyleAssets } from "./styleAssets";

const makeRoot = tempDirs("akan-style-assets-");

const css = ".card {\n  color: red;\n  color: red;\n}\n";

describe("StyleAssets.write", () => {
  test("writes each base path's prepared stylesheet under a name hashed from what it wrote", async () => {
    const artifactDir = await makeRoot();
    const { cssAssets, cssTextByUrl } = await StyleAssets.write({
      artifactDir,
      minify: false,
      cssByBasePath: { "": css, admin: css },
      fontCss: "@font-face {\n  font-family: A;\n}\n",
      importedByBasePath: {},
      warn: () => {},
    });

    expect(new Set(Object.keys(cssAssets))).toEqual(new Set(["", "admin"]));
    const root = cssAssets[""];
    expect(root?.cssRelPath).toMatch(/^styles\/root-[a-z0-9]+\.css$/);
    expect(root?.cssUrl).toBe(`/_akan/${root?.cssRelPath}`);
    expect(cssAssets.admin?.cssRelPath).toMatch(/^styles\/admin-[a-z0-9]+\.css$/);
    const written = await Bun.file(path.join(artifactDir, root?.cssRelPath ?? "")).text();
    expect(written).toBe(cssTextByUrl[root?.cssUrl ?? ""] ?? "");
    expect(written).toBe(
      StyleAssets.prepare(`${css}\n@font-face {\n  font-family: A;\n}\n`, { basePath: "", minify: false }),
    );
    expect(written.match(/color: red/g)).toHaveLength(1);
    expect(written).toContain("font-family: A");
  });

  test("names the file to preload for a split font on every stylesheet, and nothing when no font is split", async () => {
    const artifactDir = await makeRoot();
    const input = { artifactDir, minify: false, fontCss: "", importedByBasePath: {}, warn: () => {} };
    const cssByBasePath = { "": css, admin: css };
    const splitFontSrcs = { "/_akan/fonts/a.woff2": "/_akan/fonts/a-1.woff2" };
    const split = await StyleAssets.write({ ...input, cssByBasePath, splitFontSrcs });
    expect(Object.values(split.cssAssets).map((asset) => asset.splitFontSrcs)).toEqual([splitFontSrcs, splitFontSrcs]);
    const unsplit = await StyleAssets.write({ ...input, cssByBasePath, splitFontSrcs: {} });
    expect(Object.keys(unsplit.cssAssets[""] ?? {})).toEqual(["cssUrl", "cssRelPath"]);
  });

  test("a build that minifies writes the same rules under another name", async () => {
    const artifactDir = await makeRoot();
    const cssByBasePath = { "": css, empty: "" };
    const input = { artifactDir, cssByBasePath, fontCss: "", importedByBasePath: {}, warn: () => {} };
    const dev = await StyleAssets.write({ ...input, minify: false });
    const built = await StyleAssets.write({ ...input, minify: true });
    expect(Object.values(built.cssTextByUrl)).toEqual([".card{color:red}"]);
    expect(Object.keys(built.cssAssets)).toEqual([""]);
    expect(built.cssAssets[""]?.cssUrl).not.toBe(dev.cssAssets[""]?.cssUrl);
  });

  test("warns when none of an imported stylesheet's custom properties reached the written asset", async () => {
    const warnings: string[] = [];
    await StyleAssets.write({
      artifactDir: await makeRoot(),
      minify: false,
      cssByBasePath: { "": ":root {\n  --kept: 1;\n}\n" },
      fontCss: "",
      importedByBasePath: {
        "": [
          { cssPath: "/ui/kept.css", declaredNames: ["--kept", "--gone"] },
          { cssPath: "/ui/dropped.css", declaredNames: ["--dropped"] },
          { cssPath: "/ui/plain.css", declaredNames: [] },
        ],
      },
      warn: (message) => warnings.push(message),
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("@import /ui/dropped.css declares 1 custom property");
  });
});
