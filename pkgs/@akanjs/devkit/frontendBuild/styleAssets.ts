import path from "node:path";
import { optimize } from "@tailwindcss/node";
import type { BaseBuildArtifact } from "akanjs/server/buildContract";
import type { ImportedStylesheet } from "./cssCompiler";
import type { StylesheetFiles } from "./stylesheetFiles";

export interface StyleAssetsInput {
  artifactDir: string;
  minify: boolean;
  cssByBasePath: Record<string, string>;
  fontCss: string;
  splitFontSrcs?: Record<string, string>;
  importedByBasePath: Record<string, ImportedStylesheet[]>;
  files?: StylesheetFiles;
  warn: (message: string) => void;
}

export interface WrittenStyleAssets {
  cssAssets: NonNullable<BaseBuildArtifact["cssAssets"]>;
  cssTextByUrl: Record<string, string>;
}

export class StyleAssets {
  static prepare(cssText: string, { basePath, minify }: { basePath: string; minify: boolean }): string {
    return optimize(cssText, { file: `${basePath || "root"}.css`, minify }).code;
  }

  static async write(input: StyleAssetsInput): Promise<WrittenStyleAssets> {
    const written = await Promise.all(
      Object.entries(input.cssByBasePath).flatMap(([basePath, baseCssText]) => {
        const cssText = [baseCssText, input.fontCss].filter(Boolean).join("\n");
        return cssText ? [StyleAssets.#writeOne(input, basePath, cssText)] : [];
      }),
    );
    await input.files?.write(
      path.join(input.artifactDir, "styles"),
      written.map(({ cssText }) => cssText),
      input.warn,
    );
    const splitFonts = Object.keys(input.splitFontSrcs ?? {}).length ? { splitFontSrcs: input.splitFontSrcs } : {};
    return {
      cssAssets: Object.fromEntries(
        written.map(({ basePath, cssUrl, cssRelPath }) => [basePath, { cssUrl, cssRelPath, ...splitFonts }]),
      ),
      cssTextByUrl: Object.fromEntries(written.map(({ cssUrl, cssText }) => [cssUrl, cssText])),
    };
  }

  static async #writeOne(input: StyleAssetsInput, basePath: string, compiled: string) {
    const cssText = StyleAssets.prepare(compiled, { basePath, minify: input.minify });
    const name = `${basePath || "root"}-${Bun.hash(`${basePath}\n${cssText}`).toString(36)}.css`;
    const cssRelPath = `styles/${name}`;
    await Bun.write(path.join(input.artifactDir, cssRelPath), cssText);
    for (const { cssPath, declaredNames } of input.importedByBasePath[basePath] ?? []) {
      if (declaredNames.length === 0 || declaredNames.some((declared) => cssText.includes(`${declared}:`))) continue;
      input.warn(
        `[base-artifact] @import ${cssPath} declares ${declaredNames.length} custom propert${declaredNames.length === 1 ? "y" : "ies"} and none of them are in ${cssRelPath}`,
      );
    }
    return { basePath, cssUrl: `/_akan/styles/${name}`, cssRelPath, cssText };
  }
}
