import { describe, expect, spyOn, test } from "bun:test";
import { chmod, mkdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { getFontFaces } from "akanjs/client";
import subsetFont from "subset-font";
import type { App } from "../command";
import { tempDirs } from "../test/testHelpers";
import { BuildTarget } from "./buildTarget";
import { FontOptimizer } from "./fontOptimizer";
import { FontSubsetter } from "./fontSubsetter";
import { FontTables } from "./fontTables";

const SOURCE_FONT = path.resolve(import.meta.dir, "../../../../libs/shared/public/fonts/Assistant-Regular.woff2");

const tempRoot = tempDirs("akan-devkit-font-");

const VARIABLE_FONT = path.resolve(path.dirname(SOURCE_FONT), "NotoSansKR.ttf");

const makeApp = async (layoutSource: string) => {
  const root = await tempRoot();
  const cwdPath = path.join(root, "apps/demo");
  await mkdir(path.join(cwdPath, "page"), { recursive: true });
  await mkdir(path.join(cwdPath, "public/fonts"), { recursive: true });
  await writeFile(path.join(cwdPath, "page/_layout.tsx"), layoutSource);
  await Bun.write(path.join(cwdPath, "public/fonts/Assistant-Regular.woff2"), Bun.file(SOURCE_FONT));
  const warnings: string[] = [];
  const verboses: string[] = [];
  const app = {
    cwdPath,
    dist: { cwdPath: path.join(root, "dist/apps/demo") },
    workspace: { workspaceRoot: root },
    getPageKeys: async () => ["./_layout.tsx"],
    getPageRoots: async () => [],
    verbose: (message: string) => verboses.push(message),
    logger: { warn: (message: string) => warnings.push(message) },
  } as unknown as App;
  const reusedCount = () => verboses.filter((message) => message.startsWith("[font] reused")).length;
  return { app, cwdPath, root, warnings, reusedCount };
};

const layoutWith = (extra = "") => `
export const fonts = [
  {
    name: "Assistant",${extra}
    paths: [{ src: "/fonts/Assistant-Regular.woff2", weight: 400 }],
  },
];
export default function Layout() {
  return null;
}
`;

const chainLayoutWith = (declaration: string) => `
import { rootLayout } from "akanjs/client";

export default rootLayout()
  .fonts(${declaration})
  .theme("dark")
  .render(({ children }) => children);
`;

const chainFontEntry = (extra = "") => `{
      name: "Assistant",${extra}
      paths: [{ src: "/fonts/Assistant-Regular.woff2", weight: 400 }],
    }`;

const chainFontList = (extra = "") => `[\n    ${chainFontEntry(extra)},\n  ]`;

const optimize = (app: App, target = BuildTarget.dev(app)) => new FontOptimizer(app, target).optimize();

const sizeAdjusts = (css: string) => [...css.matchAll(/size-adjust: ([^;]+);/g)].map((match) => match[1]);

const renameSfntTable = (bytes: Uint8Array, from: string, to: string) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = 0; index < view.getUint16(4); index++) {
    const offset = 12 + index * 16;
    if (new TextDecoder().decode(bytes.subarray(offset, offset + 4)) === from)
      bytes.set(new TextEncoder().encode(to), offset);
  }
  return bytes;
};

describe("FontOptimizer cache", () => {
  test("reuses subset output instead of resubsetting an unchanged font", async () => {
    const { app } = await makeApp(layoutWith());

    const first = await optimize(app);
    expect(first.files).toHaveLength(1);
    expect(first.css).toContain("@font-face");
    const writtenAt = (await stat(first.files[0])).mtimeMs;

    const second = await optimize(app);
    expect(second.files).toEqual(first.files);
    expect(second.css).toBe(first.css);
    expect(second.fonts).toEqual(first.fonts);
    expect((await stat(second.files[0])).mtimeMs).toBe(writtenAt);
  }, 20_000);

  test("resubsets when the source font file changes", async () => {
    const { app, cwdPath } = await makeApp(layoutWith());
    const first = await optimize(app);
    const firstBytes = await Bun.file(first.files[0]).bytes();

    // Swapped for a different real font rather than corrupted, so the resubset itself still succeeds.
    const sourcePath = path.join(cwdPath, "public/fonts/Assistant-Regular.woff2");
    await Bun.write(sourcePath, Bun.file(path.resolve(path.dirname(SOURCE_FONT), "Assistant-Bold.woff2")));

    const second = await optimize(app);
    expect(second.files).toEqual(first.files);
    expect(await Bun.file(second.files[0]).bytes()).not.toEqual(firstBytes);
  });

  test("resubsets when a config field changes without changing the output filename", async () => {
    const { app, cwdPath } = await makeApp(layoutWith());
    const first = await optimize(app);
    const writtenAt = (await stat(first.files[0])).mtimeMs;

    // `className` never feeds the output filename hash, so only the cache key can catch it.
    await writeFile(path.join(cwdPath, "page/_layout.tsx"), layoutWith(`\n    className: "font-brand",`));

    const second = await optimize(app);
    expect(second.files).toEqual(first.files);
    expect(second.css).not.toBe(first.css);
    expect(second.css).toContain(".font-brand");
    expect((await stat(second.files[0])).mtimeMs).not.toBe(writtenAt);
  });

  test("a save touches the fonts where it changes a font file or the list a layout declares", async () => {
    const { app, cwdPath } = await makeApp(layoutWith());
    const layout = path.join(cwdPath, "page/_layout.tsx");
    const built = await optimize(app);
    const isUntouched = async (...files: string[]) =>
      await new FontOptimizer(app, BuildTarget.dev(app)).isUntouched(built, files);

    expect(await isUntouched(layout, path.join(cwdPath, "ui/Card.tsx"))).toBe(true);
    expect(await isUntouched(path.join(cwdPath, "public/fonts/Assistant-Regular.woff2"))).toBe(false);
    expect(await isUntouched(built.files[0])).toBe(false);

    await writeFile(layout, layoutWith(`\n    display: "block",`));
    expect(await isUntouched(layout)).toBe(false);
    expect(await isUntouched(path.join(cwdPath, "ui/Card.tsx"))).toBe(true);
  });

  test("ignores a cache whose output file is gone", async () => {
    const { app } = await makeApp(layoutWith());
    const first = await optimize(app);
    await rm(first.files[0]);

    const second = await optimize(app);
    expect(second.files).toEqual(first.files);
    expect(await Bun.file(second.files[0]).exists()).toBe(true);
  });

  test("reuses the subset on the next akan start, which wipes the artifact folder", async () => {
    const { app, cwdPath, reusedCount } = await makeApp(layoutWith());
    const first = await optimize(app);
    const firstBytes = await Bun.file(first.files[0]).bytes();
    await rm(path.join(cwdPath, ".akan/artifact"), { recursive: true, force: true });

    const second = await optimize(app);
    expect(reusedCount()).toBe(1);
    expect(second.files).toEqual(first.files);
    expect(second.css).toBe(first.css);
    expect(await Bun.file(second.files[0]).bytes()).toEqual(firstBytes);
  });

  test.each(["akanjs", "bun", "code"])("resubsets when the cache was written by another %s version", async (field) => {
    const { app, cwdPath, reusedCount } = await makeApp(layoutWith());
    await optimize(app);
    const indexPath = path.join(cwdPath, ".akan/cache/fontCache.json");
    const index = await Bun.file(indexPath).json();
    await Bun.write(indexPath, JSON.stringify({ ...index, [field]: "0.0.1-other" }));

    await optimize(app);
    expect(reusedCount()).toBe(0);
    expect((await Bun.file(indexPath).json())[field]).toBe(index[field]);
  });

  test("is neither read nor written by a production build, which removes its last output first", async () => {
    const { app, cwdPath, root, reusedCount } = await makeApp(layoutWith());
    const target = BuildTarget.production(app);
    await optimize(app, target);
    await optimize(app, target);
    expect(reusedCount()).toBe(0);
    for (const dir of [cwdPath, path.join(root, "dist")])
      expect(await Array.fromAsync(new Bun.Glob("**/fontCache.json").scan({ cwd: dir, dot: true }))).toEqual([]);
  });

  test("resubsets when the lockfile changes, since a font tool version may have moved", async () => {
    const { app, root, reusedCount } = await makeApp(layoutWith());
    await writeFile(path.join(root, "bun.lock"), '{ "lockfileVersion": 1 }\n');
    await optimize(app);
    await optimize(app);
    expect(reusedCount()).toBe(1);

    await writeFile(path.join(root, "bun.lock"), '{ "lockfileVersion": 1, "packages": {} }\n');
    await optimize(app);
    expect(reusedCount()).toBe(1);
  });

  test("rebuilds a cached font file that was cut short", async () => {
    const { app, cwdPath, reusedCount } = await makeApp(layoutWith());
    const first = await optimize(app);
    const firstBytes = await Bun.file(first.files[0]).bytes();
    const cachedPath = path.join(
      cwdPath,
      ".akan/cache",
      path.relative(path.join(cwdPath, ".akan/artifact"), first.files[0]),
    );
    await Bun.write(cachedPath, firstBytes.subarray(0, firstBytes.byteLength / 2));
    await rm(path.join(cwdPath, ".akan/artifact"), { recursive: true, force: true });

    const second = await optimize(app);
    expect(reusedCount()).toBe(0);
    expect(await Bun.file(second.files[0]).bytes()).toEqual(firstBytes);
    expect(await Bun.file(cachedPath).bytes()).toEqual(firstBytes);
  });

  test("replaces an artifact copy that was cut short with the cached font", async () => {
    const { app, reusedCount } = await makeApp(layoutWith());
    const first = await optimize(app);
    const firstBytes = await Bun.file(first.files[0]).bytes();
    await Bun.write(first.files[0], firstBytes.subarray(0, 16));

    const second = await optimize(app);
    expect(reusedCount()).toBe(1);
    expect(await Bun.file(second.files[0]).bytes()).toEqual(firstBytes);
  });

  test("rebuilds when the cache index was cut short", async () => {
    const { app, cwdPath, reusedCount } = await makeApp(layoutWith());
    const first = await optimize(app);
    const indexPath = path.join(cwdPath, ".akan/cache/fontCache.json");
    const index = await Bun.file(indexPath).text();
    await Bun.write(indexPath, index.slice(0, index.length / 2));

    const second = await optimize(app);
    expect(reusedCount()).toBe(0);
    expect(second.css).toBe(first.css);
    expect(await Bun.file(indexPath).text()).toBe(index);
  });

  test("drops cached font files the current entry no longer lists", async () => {
    const { app, cwdPath } = await makeApp(layoutWith());
    const first = await optimize(app);
    const stalePath = path.join(cwdPath, ".akan/cache/fonts/Assistant-400-normal-stale.woff2");
    await Bun.write(stalePath, "stale");

    await writeFile(path.join(cwdPath, "page/_layout.tsx"), layoutWith(`\n    className: "font-brand",`));
    await optimize(app);
    expect(await Bun.file(stalePath).exists()).toBe(false);
    expect(
      await Bun.file(
        path.join(cwdPath, ".akan/cache", path.relative(path.join(cwdPath, ".akan/artifact"), first.files[0])),
      ).exists(),
    ).toBe(true);
  });

  test("still writes the fonts when the cache folder cannot be written", async () => {
    const { app, cwdPath } = await makeApp(layoutWith());
    const cacheDir = path.join(cwdPath, ".akan/cache");
    await mkdir(cacheDir, { recursive: true });
    await chmod(cacheDir, 0o500);
    try {
      const result = await optimize(app);
      expect(result.files).toHaveLength(1);
      expect(await Bun.file(result.files[0]).exists()).toBe(true);
    } finally {
      await chmod(cacheDir, 0o700);
    }
  });

  test("resubsets when the source font is replaced by one of the same size and mtime", async () => {
    const { app, cwdPath, reusedCount } = await makeApp(`
export const fonts = [{ name: "Gilda", paths: [{ src: "/fonts/Gilda.ttf", weight: 400 }] }];
export default function Layout() {
  return null;
}
`);
    const sourcePath = path.join(cwdPath, "public/fonts/Gilda.ttf");
    const source = await Bun.file(path.resolve(path.dirname(SOURCE_FONT), "GildaDisplay-Regular.ttf")).bytes();
    await Bun.write(sourcePath, source);
    await optimize(app);
    const { mtime } = await stat(sourcePath);

    await Bun.write(sourcePath, renameSfntTable(source.slice(), "OS/2", "XS/2"));
    await utimes(sourcePath, mtime, mtime);
    await optimize(app);
    expect(reusedCount()).toBe(0);
  });

  test("leaves a temporary file another start is still writing in the cache folder", async () => {
    const { app, cwdPath } = await makeApp(layoutWith());
    await optimize(app);
    const tempPath = path.join(cwdPath, ".akan/cache/fonts/Assistant-400-normal-abc.woff2.123.abc.tmp");
    await Bun.write(tempPath, "in progress");

    await writeFile(path.join(cwdPath, "page/_layout.tsx"), layoutWith(`\n    className: "font-brand",`));
    await optimize(app);
    expect(await Bun.file(tempPath).exists()).toBe(true);
  });

  test("skips route files that never mention fonts", async () => {
    const { app } = await makeApp("export default function Layout() {\n  return null;\n}\n");
    const result = await optimize(app);
    expect(result.fonts).toEqual([]);
    expect(result.files).toEqual([]);
  });
});

describe("FontOptimizer fallback", () => {
  test("writes a metric-adjusted fallback face next to the optimized face", async () => {
    const { app } = await makeApp(layoutWith());

    const { css } = await optimize(app);

    expect(css).toContain('font-family: "Assistant fallback"');
    expect(sizeAdjusts(css).length).toBeGreaterThan(0);
    expect(css).toMatch(/ascent-override: [\d.]+%/);
    expect(css).toMatch(/descent-override: [\d.]+%/);
  });

  test("sizes the fallback from the source font, so a subset without Latin letters keeps the same size", async () => {
    const { app: latinApp } = await makeApp(layoutWith());
    const { app: digitsApp } = await makeApp(layoutWith(`\n    subsets: [],\n    subsetText: "0123456789",`));

    const latin = sizeAdjusts((await optimize(latinApp)).css);
    const digits = sizeAdjusts((await optimize(digitsApp)).css);

    expect(latin.length).toBeGreaterThan(0);
    expect(digits).toEqual(latin);
  });

  test("still writes the face, with no fallback, when the source font's metrics cannot be read", async () => {
    const { app, cwdPath } = await makeApp(`
export const fonts = [{ name: "Gilda", paths: [{ src: "/fonts/Gilda.ttf", weight: 400 }] }];
export default function Layout() {
  return null;
}
`);
    const source = await Bun.file(path.resolve(path.dirname(SOURCE_FONT), "GildaDisplay-Regular.ttf")).bytes();
    // capsize reads the average width from the OS/2 table, so without one the metrics read throws.
    await Bun.write(path.join(cwdPath, "public/fonts/Gilda.ttf"), renameSfntTable(source, "OS/2", "XS/2"));

    const result = await optimize(app);

    expect(result.files).toHaveLength(1);
    expect(result.css).toContain('font-family: "Gilda"');
    expect(result.css).not.toContain('font-family: "Gilda fallback"');
    expect(result.css).toContain(':root { --font-Gilda: "Gilda", sans-serif; }');
  });

  test("lists the declared fallbacks after the fallback face, and a generic of the category last", async () => {
    const { app } = await makeApp(
      layoutWith(`\n    category: "serif",\n    fallbacks: ["Georgia", "BlinkMacSystemFont"],`),
    );

    const { css } = await optimize(app);

    expect(css).toContain('font-family: "Assistant fallback"');
    expect(css).toContain(
      ':root { --font-Assistant: "Assistant", "Assistant fallback", "Georgia", BlinkMacSystemFont, serif; }',
    );
  });

  test("keeps declared fallbacks it has no metrics for, with no fallback face named", async () => {
    const { app } = await makeApp(
      layoutWith(
        `\n    category: "sans-serif",\n    fallbacks: ["Apple SD Gothic Neo", "Malgun Gothic", "sans-serif"],`,
      ),
    );

    const { css } = await optimize(app);

    expect(css).not.toContain('"Assistant fallback"');
    expect(css).toContain(
      ':root { --font-Assistant: "Assistant", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif; }',
    );
  });
});

describe("FontOptimizer discovery", () => {
  test("reads the .fonts() stage of a rootLayout() chain", async () => {
    const { app, warnings } = await makeApp(chainLayoutWith(chainFontList()));

    const result = await optimize(app);

    expect(result.fonts.map((font) => font.name)).toEqual(["Assistant"]);
    expect(result.files).toHaveLength(1);
    expect(result.css).toContain("@font-face");
    expect(warnings).toEqual([]);
  });

  test("lists fonts in the order of the pages, whichever file is read first", async () => {
    const { app, cwdPath } = await makeApp(layoutWith());
    const named = (name: string, padding: number) =>
      `${"// long\n".repeat(padding)}${layoutWith().replace('name: "Assistant"', `name: "${name}"`)}`;
    await writeFile(path.join(cwdPath, "page/_layout.tsx"), named("First", 400_000));
    await writeFile(path.join(cwdPath, "page/more.tsx"), named("Second", 0));
    app.getPageKeys = async () => ["./_layout.tsx", "./more.tsx"];

    const fonts = await new FontOptimizer(app, BuildTarget.dev(app)).discoverFonts();

    expect(fonts.map((font) => font.name)).toEqual(["First", "Second"]);
  });

  test("keeps reading the legacy fonts export", async () => {
    const { app } = await makeApp(layoutWith());
    const result = await optimize(app);
    expect(result.fonts.map((font) => font.name)).toEqual(["Assistant"]);
    expect(result.files).toHaveLength(1);
  });

  test("picks up a config field the chain declares, so the cache key sees it", async () => {
    const { app, cwdPath } = await makeApp(chainLayoutWith(chainFontList()));
    const first = await optimize(app);

    await writeFile(
      path.join(cwdPath, "page/_layout.tsx"),
      chainLayoutWith(chainFontList(`\n      className: "font-brand",`)),
    );

    const second = await optimize(app);
    expect(second.css).not.toBe(first.css);
    expect(second.css).toContain(".font-brand");
  });

  test("stops a build at a font list it cannot read, and warns in akan start, naming the place and the value", async () => {
    const { app, warnings } = await makeApp(
      chainLayoutWith(`[{ name: "Assistant", paths: [400].map((weight) => ({ src: "/fonts/A.woff2", weight })) }]`),
    );
    const message =
      '[font] apps/demo/page/_layout.tsx:5:39 the build cannot read `[400].map((weight) => ({ src: "/fonts/A.woff2", weight }))` in the font list: write it out there, or in a const of the same file.';

    for (const shipped of [true, false])
      await expect(optimize(app, BuildTarget.production(app, { shipped }))).rejects.toThrow(message);
    expect(warnings).toEqual([]);

    const result = await optimize(app);
    expect(result.fonts).toEqual([]);
    expect(result.files).toEqual([]);
    expect(warnings).toEqual([expect.stringContaining(message)]);
  });

  test("warns about an entry it cannot read in akan start, and keeps the ones it can", async () => {
    const { app, warnings } = await makeApp(chainLayoutWith(`[...brandFonts, ${chainFontEntry()}]`));

    const result = await optimize(app);

    expect(result.fonts.map((font) => font.name)).toEqual(["Assistant"]);
    expect(warnings).toEqual([expect.stringContaining("cannot read `brandFonts` in the font list")]);
  });
});

const latin = Array.from({ length: 95 }, (_, idx) => String.fromCodePoint(0x20 + idx)).join("");

//? The whole 10 MB font takes the woff2 encoder most of a minute, so a test that needs no size reads a cut of it.
const smallVariableFont = async () =>
  await subsetFont(Buffer.from(await Bun.file(VARIABLE_FONT).arrayBuffer()), `${latin}안녕하세요힝쾀뷁`, {
    targetFormat: "sfnt",
  });

const makeVariableApp = async (weight: number | string, extra = "", text = "", source?: Blob) => {
  const made = await makeApp(`
export const fonts = [
  { name: "Noto",${extra} paths: [{ src: "/fonts/Noto.ttf", weight: ${JSON.stringify(weight)} }] },
];
export default function Layout() {
  return ${JSON.stringify(text)};
}
`);
  await Bun.write(path.join(made.cwdPath, "public/fonts/Noto.ttf"), source ?? (await smallVariableFont()));
  return made;
};

const tablesOf = async (file: string) => await FontTables.read(Buffer.from(await Bun.file(file).arrayBuffer()));
const lettersOf = async (file: string) =>
  [...((await tablesOf(file))?.codePoints() ?? [])].map((code) => String.fromCodePoint(code)).join("");

describe("FontOptimizer output of a font with one weight per file", () => {
  test("is the stylesheet and the subset it was before a range or a split existed", async () => {
    const { app, warnings } = await makeApp(layoutWith());
    const result = await optimize(app);

    expect(result.css).toBe(`@font-face {
  font-family: "Assistant";
  src: url("/_akan/fonts/assistant-400-normal-1us4fy1.woff2") format("woff2");
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: "Assistant fallback";
  src: local("Liberation Sans"), local("Liberation Sans Regular"), local("LiberationSans-Regular");
  size-adjust: 92.8666%;
  ascent-override: 109.9427%;
  descent-override: 30.9045%;
  line-gap-override: 0%;
  font-weight: 400;
  font-style: normal;
}
@font-face {
  font-family: "Assistant fallback";
  src: local("Noto Sans"), local("Noto Sans Regular"), local("NotoSans-Regular");
  size-adjust: 87.3418%;
  ascent-override: 116.8971%;
  descent-override: 32.8594%;
  line-gap-override: 0%;
  font-weight: 400;
  font-style: normal;
}
@font-face {
  font-family: "Assistant fallback";
  src: local("Arial"), local("Arial Regular"), local("Arial-Regular"), local("ArialMT");
  size-adjust: 92.8666%;
  ascent-override: 109.9427%;
  descent-override: 30.9045%;
  line-gap-override: 0%;
  font-weight: 400;
  font-style: normal;
}
@font-face {
  font-family: "Assistant fallback";
  src: local("Helvetica Neue"), local("Helvetica Neue Regular"), local("HelveticaNeue-Regular"), local("HelveticaNeue");
  size-adjust: 92%;
  ascent-override: 110.9783%;
  descent-override: 31.1957%;
  line-gap-override: 0%;
  font-weight: 400;
  font-style: normal;
}
@font-face {
  font-family: "Assistant fallback";
  src: local("Segoe UI"), local("Segoe UI Regular"), local("SegoeUI-Regular"), local("SegoeUI");
  size-adjust: 93.378%;
  ascent-override: 109.3406%;
  descent-override: 30.7353%;
  line-gap-override: 0%;
  font-weight: 400;
  font-style: normal;
}

:root { --font-Assistant: "Assistant", "Assistant fallback", sans-serif; }
.font-Assistant { font-family: var(--font-Assistant); }`);
    expect(result.files.map((file) => path.basename(file))).toEqual(["assistant-400-normal-1us4fy1.woff2"]);
    expect(result.splitSrcs).toEqual({});
    expect(warnings).toEqual([]);
  });

  test("is packed as WOFF2 where it is shipped, and as WOFF, in a fraction of the time, for akan start and akan verify", async () => {
    const { app } = await makeApp(layoutWith());
    const source = Buffer.from(await Bun.file(SOURCE_FONT).arrayBuffer());
    for (const [target, targetFormat] of [
      [BuildTarget.dev(app), "woff"],
      [BuildTarget.production(app, { shipped: false }), "woff"],
      [BuildTarget.production(app), "woff2"],
    ] as const) {
      const { css, files } = await optimize(app, target);
      expect(files.map((file) => path.basename(file))).toEqual(["assistant-400-normal-1us4fy1.woff2"]);
      expect(css).toContain('src: url("/_akan/fonts/assistant-400-normal-1us4fy1.woff2") format("woff2");');
      const packed = await subsetFont(source, latin, { targetFormat });
      expect(Buffer.from(await Bun.file(files[0]).bytes()).equals(packed)).toBe(true);
    }
  });
});

describe("FontOptimizer weight range", () => {
  test("limits the weight axis to the range the face declares and keeps its variations", async () => {
    const { app, warnings } = await makeVariableApp("400 700");
    const { css, files } = await optimize(app);

    const tables = await tablesOf(files[0]);
    expect(tables?.axisRange("wght")).toEqual({ min: 400, max: 700 });
    expect(tables?.has("gvar")).toBe(true);
    expect(css).toContain("font-weight: 400 700;");
    expect(warnings).toEqual([]);
  }, 60_000);

  test("leaves the axis of a face with one weight, or with a range as wide as the font's, as it is", async () => {
    for (const weight of [400, "100 900", "1 1000"]) {
      const { app } = await makeVariableApp(weight);
      const { files } = await optimize(app);
      expect((await tablesOf(files[0]))?.axisRange("wght")).toEqual({ min: 100, max: 900 });
    }
  }, 60_000);

  test("keeps the whole axis, and warns once with the font's name, when limiting it drops the variations", async () => {
    const { app, warnings } = await makeVariableApp(
      "400 700",
      ' subsetFiles: ["letters.txt"],',
      "",
      Bun.file(VARIABLE_FONT),
    );
    const syllables = Array.from({ length: 0xd7a3 - 0xac00 + 1 }, (_, idx) => String.fromCodePoint(0xac00 + idx));
    await Bun.write(path.join(app.cwdPath, "letters.txt"), syllables.join(""));
    //? harfbuzz drops the variations before the woff2 encoder sees the font, which takes 20 s over these 4 MB.
    const open = FontSubsetter.open;
    const opened = spyOn(FontSubsetter, "open").mockImplementation(
      async (source, weight) =>
        await open(source, weight, {
          subsetFont: (font, text, options) => subsetFont(font, text, { ...options, targetFormat: "sfnt" }),
        }),
    );
    const { files } = await optimize(app).finally(() => opened.mockRestore());

    const tables = await tablesOf(files[0]);
    expect(tables?.has("gvar")).toBe(true);
    expect(tables?.axisRange("wght")).toEqual({ min: 100, max: 900 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("Noto (/fonts/Noto.ttf)");
  }, 60_000);

  test("a variable font that is not subset keeps its weights", async () => {
    const { app } = await makeVariableApp("400 700", " subset: false,");
    const { files } = await optimize(app);
    const tables = await tablesOf(files[0]);
    expect(tables?.has("gvar")).toBe(true);
    expect(tables?.codePoints()?.size).toBe(latin.length + 8);
  }, 60_000);
});

describe("FontOptimizer split", () => {
  const split = ' split: "auto", subsets: ["latin", "ks-x-1001"],';

  const unicodeRangesOf = (css: string) =>
    [...css.matchAll(/unicode-range: ([^;]+);/g)].map(
      ([, range]) =>
        new Set(
          range.split(",").flatMap((part) => {
            const [start, end = start] = part.replace("U+", "").split("-");
            const from = Number.parseInt(start, 16);
            return Array.from({ length: Number.parseInt(end, 16) - from + 1 }, (_, idx) => from + idx);
          }),
        ),
    );

  test("puts latin and common Hangul in the first file, and rarer letters in files of their own", async () => {
    const { app, warnings } = await makeVariableApp("400 700", split, "안녕하세요");
    const { css, files, fonts, splitSrcs } = await optimize(app);

    const letters = await Promise.all(files.map(lettersOf));
    expect(letters.map((text) => [...text].sort().join(""))).toEqual([
      [...latin, ..."안녕하세요"].sort().join(""),
      "힝",
      "쾀",
    ]);
    const ranges = unicodeRangesOf(css).reverse();
    expect(ranges.map((range) => [...range].map((code) => String.fromCodePoint(code)).join(""))).toEqual(letters);

    const urls = [...css.matchAll(/src: url\("([^"]+)"\) format/g)].map((match) => match[1]).reverse();
    expect(urls).toEqual(files.map((file) => `/_akan/fonts/${path.basename(file)}`));
    expect(splitSrcs).toEqual({ [getFontFaces(fonts[0])[0].optimizedSrc]: urls[0] });
    for (const file of files) expect((await tablesOf(file))?.axisRange("wght")).toEqual({ min: 400, max: 700 });
    expect(warnings).toEqual([]);
  }, 60_000);

  test("holds together the letters the same font holds unsplit", async () => {
    const { app } = await makeVariableApp(400, split, "안녕");
    const { app: unsplitApp } = await makeVariableApp(400, ' subsets: ["latin", "ks-x-1001"],', "안녕");
    const parts = await Promise.all((await optimize(app)).files.map(lettersOf));
    const whole = await lettersOf((await optimize(unsplitApp)).files[0]);
    expect(new Set(parts.join(""))).toEqual(new Set(whole));
  }, 60_000);

  test("writes the fallback face once", async () => {
    const { app } = await makeVariableApp(400, split, "안녕");
    const { app: unsplitApp } = await makeVariableApp(400, "", "안녕");
    const { css } = await optimize(app);
    const { css: unsplitCss } = await optimize(unsplitApp);
    expect(sizeAdjusts(css)).toEqual(sizeAdjusts(unsplitCss));
    expect(sizeAdjusts(css).length).toBeGreaterThan(0);
  }, 60_000);

  test("holds the letters of subsetFiles in the first file", async () => {
    const { app, cwdPath } = await makeApp(
      layoutWith(`\n    split: "auto",\n    subsets: ["latin-ext"],\n    subsetFiles: ["letters.txt"],`),
    );
    await writeFile(path.join(cwdPath, "letters.txt"), "ł");
    const { files } = await optimize(app);
    expect(await lettersOf(files[0])).toContain("ł");
    expect(await lettersOf(files[1])).not.toContain("ł");
  });

  test("stays one file under the declared URL when no letter is left for the second, and says so", async () => {
    const { app, warnings } = await makeApp(layoutWith(`\n    split: "auto",`));
    const { css, files, fonts, splitSrcs } = await optimize(app);
    expect(files).toHaveLength(1);
    expect(`/_akan/fonts/${path.basename(files[0])}`).toBe(getFontFaces(fonts[0])[0].optimizedSrc);
    expect(css).not.toContain("unicode-range");
    expect(splitSrcs).toEqual({});
    expect(warnings).toEqual([expect.stringContaining('add "ks-x-1001" to subsets')]);
  });

  test("a new letter in the source keeps every URL, and one in subsetText moves them", async () => {
    const splitLayout = (text: string, extra = "") =>
      layoutWith(`\n    split: "auto",\n    subsets: ["latin-ext"],${extra}`) + `// ${text}\n`;
    const { app, cwdPath, reusedCount } = await makeApp(splitLayout("é"));
    const first = await optimize(app);
    expect(first.files).toHaveLength(2);

    await writeFile(path.join(cwdPath, "page/_layout.tsx"), splitLayout("é ł"));
    await rm(path.join(cwdPath, ".akan/artifact"), { recursive: true, force: true });
    const second = await optimize(app);
    expect(reusedCount()).toBe(1);
    expect(second).toEqual(first);
    for (const file of second.files) expect(await Bun.file(file).exists()).toBe(true);

    await writeFile(path.join(cwdPath, "page/_layout.tsx"), splitLayout("é ł", '\n    subsetText: "ł",'));
    const third = await optimize(app);
    expect(reusedCount()).toBe(1);
    expect(third.files.some((file) => first.files.includes(file))).toBe(false);
  });
});
