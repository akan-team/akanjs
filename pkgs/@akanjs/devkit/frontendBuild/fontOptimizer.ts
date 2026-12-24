import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { ReactFont, ReactFontDeclaration, ReactFontFace, ReactFontPath, ReactFontStyle } from "akanjs/client";
import type { FontCategory } from "fontaine";
import ts from "typescript";
import type { App } from "../command";
import { FileSys } from "../util/fileSys";
import { type BuildCacheStamp, buildCacheStamp, isBuildCacheStamp } from "./buildCacheStamp";
import type { BuildTarget } from "./buildTarget";
import { FontLetters, type FontSlice } from "./fontLetters";
import { FontSubsetter } from "./fontSubsetter";
import { UnicodeRange } from "./unicodeRange";

const FONT_URL_PREFIX = "/_akan/fonts";

export interface OptimizeAppFontsResult {
  css: string;
  fonts: ReactFont[];
  files: string[];
  /** Of each split face, the URL its declaration hashes to and the URL of the file with its first letters. */
  splitSrcs: Record<string, string>;
}

interface FontPart {
  src: string;
  bytes: Uint8Array;
  unicodeRange?: string;
}

interface FontCacheFile {
  path: string;
  size: number;
  sha256: string;
}

interface FontOptimizerCache extends BuildCacheStamp {
  version: number;
  key: string;
  css: string;
  files: FontCacheFile[];
  splitSrcs: Record<string, string>;
}

export class FontOptimizer {
  #app: App;
  #target: BuildTarget;
  #artifactRoot: string;
  #cacheRoot: string;
  #stamp = buildCacheStamp([
    import.meta.path,
    ...["fontLetters.ts", "fontSubsetter.ts", "fontTables.ts", "hangulLetters.ts", "unicodeRange.ts"].map((name) =>
      path.join(import.meta.dir, name),
    ),
  ]);
  #files: string[] = [];
  #splitSrcs: Record<string, string> = {};
  readonly #letters: FontLetters;
  #cssParts: string[] = [];
  #woff2Ready: Promise<void> | null = null;

  static readonly #cacheVersion = 7;
  static readonly #genericFamilies = new Set([
    "serif",
    "sans-serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-serif",
    "ui-sans-serif",
    "ui-monospace",
    "ui-rounded",
    "math",
    "emoji",
    "fangsong",
  ]);
  //? Quoted, a system-font keyword such as `-apple-system` names a family no font has.
  static readonly #bareFamilies = new Set([...FontOptimizer.#genericFamilies, "-apple-system", "BlinkMacSystemFont"]);

  constructor(app: App, target: BuildTarget) {
    this.#app = app;
    this.#target = target;
    this.#letters = new FontLetters(app);
    this.#artifactRoot = target.artifactDir;
    //? A build reads fonts from fresh `dist/public` copies, whose stamps never match, so it caches beside its output.
    this.#cacheRoot = target.production ? this.#artifactRoot : path.join(app.cwdPath, ".akan/cache");
  }

  async optimize(): Promise<OptimizeAppFontsResult> {
    const fonts = await this.discoverFonts();
    const cacheKey = await this.#buildCacheKey(fonts);
    const cached = cacheKey ? await this.#readCache(cacheKey) : null;
    if (cached) {
      this.#app.verbose(`[font] reused ${cached.files.length} cached file(s); skipped subsetting`);
      return { ...cached, fonts };
    }
    for (const font of fonts) {
      if (!this.#isFontOptimizationEnabled(font)) continue;
      await this.#optimizeFont(font);
    }
    const fontUtilityCss = this.#buildFontUtilityRules(fonts);
    if (fontUtilityCss) this.#cssParts.push(fontUtilityCss);
    const result = { css: this.#cssParts.join("\n"), fonts, files: this.#files, splitSrcs: this.#splitSrcs };
    // An unwritable cache is a slower start, never a failed one.
    if (cacheKey) await this.#writeCache(cacheKey, result).catch(() => undefined);
    return result;
  }

  get #cachePath() {
    return path.join(this.#cacheRoot, "fontCache.json");
  }

  // null skips the cache: an unreadable source's staleness is undetectable, and the uncached path warns about it.
  async #buildCacheKey(fonts: ReactFont[]): Promise<string | null> {
    const sources: unknown[] = [];
    for (const font of fonts) {
      if (!this.#isFontOptimizationEnabled(font)) continue;
      for (const face of this.#getFontFaces(font)) {
        const sourcePath = await this.#resolveFontSourcePath(face.src);
        const digest = sourcePath ? await this.#fileDigest(sourcePath) : null;
        if (!digest) return null;
        sources.push({ optimizedSrc: face.optimizedSrc, sourcePath, ...digest });
      }
      for (const filePath of font.subsetFiles ?? []) {
        const abs = path.isAbsolute(filePath) ? filePath : path.join(this.#app.cwdPath, filePath);
        const stamp = await this.#fileStamp(abs);
        if (!stamp) return null;
        sources.push({ subsetFile: filePath, ...stamp });
      }
      if (FontLetters.subsetsOf(font).includes("auto"))
        sources.push({ autoSubsetLetters: this.#cacheDigest([...new Set(await this.#letters.auto())].sort()) });
    }
    const lockfile = await this.#lockfileDigest();
    return this.#cacheDigest({
      version: FontOptimizer.#cacheVersion,
      command: this.#target.production ? "build" : "start",
      lockfile,
      fonts,
      sources,
    });
  }

  //? Only the lockfile moves when the subsetter, the woff2 encoder or fontaine's metrics change version.
  async #lockfileDigest() {
    const root = this.#app.workspace.workspaceRoot;
    const lockfiles = await Promise.all(
      ["bun.lock", "bun.lockb"].map((name) =>
        Bun.file(path.join(root, name))
          .bytes()
          .catch(() => null),
      ),
    );
    return lockfiles.map((bytes) => (bytes ? this.#sha256(bytes) : null));
  }

  #sha256(bytes: Uint8Array) {
    return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  }

  // sha256, not #hashFontConfig's 32-bit FNV: a key collision would serve a stale subset as current.
  #cacheDigest(value: unknown) {
    return new Bun.CryptoHasher("sha256").update(this.#stableStringify(value)).digest("hex");
  }

  async #fileDigest(filePath: string): Promise<{ size: number; sha256: string } | null> {
    const bytes = await Bun.file(filePath)
      .bytes()
      .catch(() => null);
    return bytes ? { size: bytes.byteLength, sha256: this.#sha256(bytes) } : null;
  }

  async #fileStamp(filePath: string): Promise<{ mtimeMs: number; size: number } | null> {
    try {
      const stats = await stat(filePath);
      return { mtimeMs: Math.round(stats.mtimeMs), size: stats.size };
    } catch {
      return null;
    }
  }

  async #readCache(key: string): Promise<Omit<OptimizeAppFontsResult, "fonts"> | null> {
    const cache = (await Bun.file(this.#cachePath)
      .json()
      .catch(() => null)) as Partial<FontOptimizerCache> | null;
    if (cache?.version !== FontOptimizer.#cacheVersion || cache.key !== key || typeof cache.css !== "string")
      return null;
    if (!isBuildCacheStamp(cache, this.#stamp) || !Array.isArray(cache.files)) return null;
    const files: string[] = [];
    for (const file of cache.files) {
      const bytes = await this.#readIntact(this.#cacheRoot, file);
      if (!bytes) return null;
      if (this.#cacheRoot !== this.#artifactRoot && !(await this.#readIntact(this.#artifactRoot, file)))
        await Bun.write(path.join(this.#artifactRoot, file.path), bytes);
      files.push(path.join(this.#artifactRoot, file.path));
    }
    return { css: cache.css, files, splitSrcs: cache.splitSrcs ?? {} };
  }

  // A start killed mid-write leaves a short or stale file under the name the entry lists, so the bytes must match.
  async #readIntact(root: string, file: Partial<FontCacheFile> | null): Promise<Uint8Array | null> {
    if (typeof file?.path !== "string" || typeof file.size !== "number") return null;
    const bytes = await Bun.file(path.join(root, file.path))
      .bytes()
      .catch(() => null);
    if (!bytes || bytes.byteLength !== file.size || this.#sha256(bytes) !== file.sha256) return null;
    return bytes;
  }

  // The entry is written last, so a start killed before it keeps the previous entry, which its checksums then refuse.
  async #writeCache(key: string, result: OptimizeAppFontsResult): Promise<void> {
    const files: FontCacheFile[] = [];
    for (const filePath of result.files) {
      const bytes = await Bun.file(filePath).bytes();
      const relativePath = path.relative(this.#artifactRoot, filePath);
      const cachedPath = path.join(this.#cacheRoot, relativePath);
      if (cachedPath !== filePath) await FileSys.writeTextAtomic(cachedPath, bytes);
      files.push({ path: relativePath, size: bytes.byteLength, sha256: this.#sha256(bytes) });
    }
    const cache: FontOptimizerCache = {
      version: FontOptimizer.#cacheVersion,
      ...this.#stamp,
      key,
      css: result.css,
      files,
      splitSrcs: result.splitSrcs,
    };
    await FileSys.writeTextAtomic(this.#cachePath, JSON.stringify(cache));
    await this.#pruneCachedFonts(files);
  }

  async #pruneCachedFonts(kept: FontCacheFile[]) {
    if (this.#cacheRoot === this.#artifactRoot) return;
    const dir = path.join(this.#cacheRoot, FONT_URL_PREFIX.replace(/^\/_akan\//, ""));
    const keep = new Set(kept.map((file) => path.join(this.#cacheRoot, file.path)));
    const names = await readdir(dir).catch(() => [] as string[]);
    await Promise.all(
      names
        .filter((name) => !name.endsWith(".tmp"))
        .map((name) => path.join(dir, name))
        .filter((filePath) => !keep.has(filePath))
        .map((filePath) => rm(filePath, { force: true })),
    );
  }

  async discoverFonts(): Promise<ReactFont[]> {
    const pageKeys = await this.#app.getPageKeys();
    const fonts: ReactFont[] = [];
    await Promise.all(
      pageKeys.map(async (key) => {
        const filePath = path.resolve(this.#app.cwdPath, "page", key);
        const file = Bun.file(filePath);
        if (!(await file.exists())) return;
        const source = await file.text();
        if (!source.includes("fonts")) return;
        fonts.push(...this.#extractFontsExport(source, filePath));
      }),
    );
    return [...new Map(fonts.map((font) => [JSON.stringify(font), font] as const)).values()];
  }

  async #optimizeFont(font: ReactFont) {
    const faceCss: string[] = [];
    let hasFallbackFace = false;
    for (const face of this.#getFontFaces(font)) {
      const sourcePath = await this.#resolveFontSourcePath(face.src);
      if (!sourcePath) {
        this.#app.logger.warn(`[font] source not found: ${face.src}`);
        continue;
      }

      const sourceBuffer = Buffer.from(await Bun.file(sourcePath).arrayBuffer());
      const parts = await this.#buildFontParts(font, face, sourceBuffer, sourcePath);
      for (const part of parts) {
        const outputPath = path.join(this.#artifactRoot, part.src.replace(/^\/_akan\//, ""));
        await mkdir(path.dirname(outputPath), { recursive: true });
        await Bun.write(outputPath, part.bytes);
        this.#files.push(outputPath);
      }
      //? Where two ranges hold a letter a browser takes the rule written last, so the first file's comes last.
      faceCss.push(...parts.toReversed().map((part) => this.#buildOptimizedFontFaceRule(font, face, part)));
      const fallbackCss = await this.#buildFontaineFallbackCss(font, face, sourcePath);
      if (!fallbackCss) continue;
      faceCss.push(fallbackCss);
      hasFallbackFace = true;
    }

    if (faceCss.length > 0) this.#cssParts.push(...faceCss, this.#buildRootVariableRule(font, hasFallbackFace));
  }

  #extractFontsExport(source: string, filePath: string): ReactFont[] {
    const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const declaration = this.#findFontsDeclaration(sourceFile);
    if (!declaration) return [];
    const value = this.#literalToValue(declaration);
    const entries: unknown[] = Array.isArray(value) ? value : [];
    const fonts = entries.filter((entry): entry is ReactFont => this.#isReadableFont(entry));
    if (fonts.length !== entries.length || !Array.isArray(value))
      this.#app.logger.warn(
        `[font] ${path.relative(this.#app.cwdPath, filePath)} declares fonts the build cannot read without evaluating the module — write the list inline, or nothing is subset for it and every /_akan/fonts request 404s`,
      );
    return fonts.map((font) => ({ ...font, subsets: [...FontLetters.subsetsOf(font)] }));
  }

  #isReadableFont(value: unknown): value is ReactFont {
    if (!value || typeof value !== "object") return false;
    const font = value as Partial<ReactFont>;
    return typeof font.name === "string" && Array.isArray(font.paths);
  }

  #findFontsDeclaration(sourceFile: ts.SourceFile): ts.Expression | null {
    for (const statement of sourceFile.statements) {
      if (ts.isExportAssignment(statement)) {
        if (statement.isExportEquals) continue;
        const stage = this.#findChainStageArgument(statement.expression, "fonts");
        if (stage) return stage;
        continue;
      }
      if (!ts.isVariableStatement(statement)) continue;
      const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
      if (!modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.name.text !== "fonts") continue;
        if (declaration.initializer) return declaration.initializer;
      }
    }
    return null;
  }

  // Outermost call first, so `??=` keeps the stage that wins at runtime.
  #findChainStageArgument(expression: ts.Expression, stageName: string): ts.Expression | null {
    let node = this.#unwrapExpression(expression);
    let argument: ts.Expression | null = null;
    while (node && ts.isCallExpression(node)) {
      const callee = this.#unwrapExpression(node.expression);
      if (!callee) return null;
      if (ts.isIdentifier(callee)) return callee.text === "rootLayout" ? argument : null;
      if (!ts.isPropertyAccessExpression(callee)) return null;
      if (callee.name.text === stageName) argument ??= node.arguments[0] ?? null;
      node = this.#unwrapExpression(callee.expression);
    }
    return null;
  }

  #unwrapExpression(expression?: ts.Expression): ts.Expression | undefined {
    let current = expression;
    while (
      current &&
      (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isParenthesizedExpression(current))
    ) {
      current = current.expression;
    }
    return current;
  }

  #literalToValue(node: ts.Node): unknown {
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (ts.isArrayLiteralExpression(node)) return node.elements.map((element) => this.#literalToValue(element));
    if (ts.isObjectLiteralExpression(node)) {
      const obj: Record<string, unknown> = {};
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const name = this.#getPropertyName(prop.name);
        if (!name) continue;
        obj[name] = this.#literalToValue(prop.initializer);
      }
      return obj;
    }
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) {
      return this.#literalToValue(node.expression);
    }
    return undefined;
  }

  #getPropertyName(name: ts.PropertyName): string | null {
    if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
    return null;
  }

  #getFontVariableName(font: ReactFont) {
    return font.variable ?? `--font-${font.name}`;
  }

  #getFontFallbackName(font: ReactFont) {
    return font.fallbackName ?? `${font.name} fallback`;
  }

  #isFontOptimizationEnabled(font: ReactFont) {
    return font.optimize !== false;
  }

  #getFontFaces(font: ReactFont): ReactFontFace[] {
    const enabledStyles = new Set<ReactFontStyle>(font.styles?.length ? font.styles : ["normal"]);
    return font.paths
      .map((fontPath) => {
        const style = fontPath.style ?? "normal";
        return {
          font,
          path: fontPath,
          src: fontPath.src,
          weight: fontPath.weight,
          style,
          optimizedSrc: this.#getOptimizedFontSrc(font, fontPath),
        };
      })
      .filter((face) => enabledStyles.has(face.style));
  }

  #getOptimizedFontSrc(font: ReactFont, fontPath: ReactFontPath) {
    const style = fontPath.style ?? "normal";
    const hash = this.#hashFontConfig({
      name: font.name,
      src: fontPath.src,
      weight: fontPath.weight,
      style,
      display: font.display,
      subset: font.subset,
      subsets: FontLetters.subsetsOf(font),
      subsetText: font.subsetText,
      subsetFiles: font.subsetFiles,
      split: font.split,
      declarations: [...(font.declarations ?? []), ...(fontPath.declarations ?? [])],
    });
    return `${FONT_URL_PREFIX}/${this.#slugFontPart(font.name)}-${this.#slugFontPart(String(fontPath.weight))}-${style}-${hash}.woff2`;
  }

  #hashFontConfig(value: unknown) {
    const input = this.#stableStringify(value);
    let hash = 0x811c9dc5;
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(36);
  }

  #stableStringify(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map((item) => this.#stableStringify(item)).join(",")}]`;
    if (value && typeof value === "object") {
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b));
      return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${this.#stableStringify(v)}`).join(",")}}`;
    }
    return JSON.stringify(value);
  }

  #slugFontPart(value: string) {
    return (
      value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "font"
    );
  }

  async #resolveFontSourcePath(src: string) {
    if (!src.startsWith("/")) return null;
    const rel = src.replace(/^\//, "");
    const candidates = [
      this.#target.production ? path.join(this.#target.outDir, "public", rel) : null,
      path.join(this.#app.cwdPath, "public", rel),
      this.#resolveWorkspacePublicPath(rel),
    ].filter(Boolean) as string[];
    for (const candidate of candidates) {
      if (await Bun.file(candidate).exists()) return candidate;
    }
    return null;
  }

  async #buildFontParts(
    font: ReactFont,
    face: ReactFontFace,
    sourceBuffer: Buffer,
    sourcePath: string,
  ): Promise<FontPart[]> {
    const subsetter = await FontSubsetter.open(sourceBuffer, face.weight);
    if (font.subset === false) {
      //? fonteditor-core rewrites only the tables it knows, which would leave a variable font with one weight.
      const isVariable = !!subsetter.tables?.has("fvar");
      const bytes = isVariable ? await subsetter.toWoff2() : await this.#convertToWoff2(sourceBuffer, sourcePath);
      return [{ src: face.optimizedSrc, bytes }];
    }
    const slices =
      font.split === "auto"
        ? await this.#letters.split(font, subsetter.tables?.codePoints() ?? null)
        : [{ text: await this.#letters.of(font), rangeGap: 1 }];
    if (font.split === "auto" && slices.length === 1)
      this.#app.logger.warn(
        `[font] ${font.name} (${face.src}) is served as one file: its subsets hold no letter past the first file's. For Korean, add "ks-x-1001" to subsets, or remove split`,
      );
    const subsets: (FontSlice & { bytes: Buffer })[] = [];
    let isAxisKept = false;
    for (const slice of slices) {
      const subset = await subsetter.subset(slice.text);
      if (!subset.bytes) {
        this.#app.logger.warn(
          `[font] ${font.name} (${face.src}) loses its weights when it is subset, so the whole file is served`,
        );
        return [{ src: face.optimizedSrc, bytes: await subsetter.toWoff2() }];
      }
      isAxisKept ||= subset.isAxisKept;
      subsets.push({ ...slice, bytes: subset.bytes });
    }
    if (isAxisKept)
      this.#app.logger.warn(
        `[font] ${font.name} (${face.src}) cannot have its weight axis limited to ${face.weight} without losing weights, so the whole axis is served`,
      );
    if (subsets.length === 1) return [{ src: face.optimizedSrc, bytes: subsets[0].bytes }];
    const parts = subsets.map(({ text, rangeGap, bytes }, idx) => ({
      src: this.#getSplitFontSrc(face, idx === 0 ? "" : "rest-", bytes),
      bytes,
      unicodeRange: UnicodeRange.of(
        [...text].map((char) => char.codePointAt(0) ?? 0),
        rangeGap,
      ),
    }));
    this.#splitSrcs[face.optimizedSrc] = parts[0].src;
    return parts;
  }

  // Named after its bytes: a font URL is cached for good, and `subsetText` or a font update changes what a file holds.
  #getSplitFontSrc(face: ReactFontFace, part: string, bytes: Uint8Array) {
    return face.optimizedSrc.replace(/\.woff2$/, `-${part}${this.#sha256(bytes).slice(0, 12)}.woff2`);
  }

  async #convertToWoff2(buffer: Buffer, sourcePath: string) {
    const { createFont } = await import("fonteditor-core");
    this.#woff2Ready ??= import("fonteditor-core").then(({ woff2 }) => woff2.init()).then(() => undefined);
    await this.#woff2Ready;
    const font = createFont(buffer, { type: this.#getFontType(sourcePath, buffer) });
    return font.write({ type: "woff2", toBuffer: true });
  }

  #getFontType(sourcePath: string, buffer: Buffer) {
    const signature = buffer.toString("ascii", 0, 4);
    if (signature === "wOFF") return "woff";
    if (signature === "wOF2") return "woff2";
    if (signature === "OTTO") return "otf";
    const ext = path.extname(sourcePath).slice(1).toLowerCase();
    if (ext === "otf" || ext === "woff" || ext === "woff2") return ext;
    return "ttf";
  }

  #resolveWorkspacePublicPath(rel: string) {
    const [root, dep, ...rest] = rel.split("/");
    if (root !== "libs" || !dep || rest.length === 0) return null;
    return path.join(this.#app.workspace.workspaceRoot, "libs", dep, "public", ...rest);
  }

  #buildOptimizedFontFaceRule(font: ReactFont, face: ReactFontFace, part: FontPart) {
    const declarations = [
      ["font-family", this.#quote(font.name)],
      ["src", `url(${this.#quote(part.src)}) format("woff2")`],
      ["font-weight", String(face.weight)],
      ["font-style", face.style],
      ["font-display", font.display ?? "swap"],
      ...this.#toDeclarationEntries(font.declarations),
      ...this.#toDeclarationEntries(face.path.declarations),
      ...(part.unicodeRange ? [["unicode-range", part.unicodeRange] as const] : []),
    ];
    return `@font-face {\n${declarations.map(([prop, value]) => `  ${prop}: ${value};`).join("\n")}\n}`;
  }

  async #buildFontaineFallbackCss(font: ReactFont, face: ReactFontFace, sourcePath: string) {
    if (font.adjustFontFallback === false) return "";
    const { generateFontFace, getMetricsForFamily, readMetrics, resolveCategoryFallbacks } = await import("fontaine");
    // The source, not the subset: without Latin glyphs a subset measures .notdef, so xWidthAvg reads as a full em.
    const metrics = await readMetrics(Bun.pathToFileURL(sourcePath)).catch(() => null);
    if (!metrics) return "";
    const fallbacks = resolveCategoryFallbacks({
      fontFamily: font.name,
      fallbacks: font.fallbacks ?? {},
      metrics: { ...metrics, category: font.category },
    });
    const css: string[] = [];
    for (let i = fallbacks.length - 1; i >= 0; i--) {
      const fallback = fallbacks[i];
      const fallbackMetrics = await getMetricsForFamily(fallback);
      if (!fallbackMetrics) continue;
      css.push(
        generateFontFace(
          { ...metrics, category: font.category as FontCategory | undefined },
          {
            name: this.#getFontFallbackName(font),
            font: fallback,
            metrics: fallbackMetrics,
            "font-weight": String(face.weight),
            "font-style": face.style,
          },
        ),
      );
    }
    return css.join("");
  }

  //? The fallback face holds only fallbacks capsize has metrics for, so the declared ones and a generic follow it.
  #buildRootVariableRule(font: ReactFont, hasFallbackFace: boolean) {
    const declared = font.fallbacks ?? [];
    const generic = font.category === "serif" || font.category === "monospace" ? font.category : "sans-serif";
    const families = new Set([
      font.name,
      ...(hasFallbackFace ? [this.#getFontFallbackName(font)] : []),
      ...declared,
      ...(declared.some((family) => FontOptimizer.#genericFamilies.has(family)) ? [] : [generic]),
    ]);
    const listed = [...families].map((family) =>
      FontOptimizer.#bareFamilies.has(family) ? family : this.#quote(family),
    );
    return `:root { ${this.#getFontVariableName(font)}: ${listed.join(", ")}; }`;
  }

  #buildFontUtilityRules(fonts: ReactFont[]) {
    const rules: string[] = [];
    const seen = new Set<string>();
    for (const font of fonts) {
      const className = font.className || `font-${font.name}`;
      const selector = `.${this.#escapeCssClassName(className)}`;
      const rule = `${selector} { font-family: var(${this.#getFontVariableName(font)}); }`;
      if (seen.has(rule)) continue;
      seen.add(rule);
      rules.push(rule);
    }
    return rules.join("\n");
  }

  #escapeCssClassName(value: string) {
    return value.replace(/^-?\d|[^a-zA-Z0-9_-]/g, (part) =>
      [...part].map((char) => `\\${char.codePointAt(0)?.toString(16)} `).join(""),
    );
  }

  #toDeclarationEntries(declarations: ReactFontDeclaration[] = []) {
    return declarations.map((declaration) => [declaration.prop, declaration.value] as const);
  }

  #quote(value: string) {
    return JSON.stringify(value);
  }
}
