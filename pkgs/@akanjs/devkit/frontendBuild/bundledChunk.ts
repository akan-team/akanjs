import path from "node:path";

export interface ChunkBinding {
  /** The name the other chunk exports it under. */
  imported: string;
  local: string;
}

export interface ChunkImport {
  chunk: string;
  bindings: ChunkBinding[];
}

/** One file Bun wrote, taken apart: what it takes from other chunks, the code left, and what it exports. */
export class BundledChunk {
  static readonly #importStatement = /\bimport\s*(?:\{([^{}]*)\}\s*from\s*)?"([^"\n]+)"\s*;?/g;
  static readonly #importOutside = /\bimport\b[\w$*\s,]*(?:\{[^{}]*\}\s*)?from\s*"[^"\n]+"/g;
  static readonly #parser = new Bun.Transpiler({ loader: "js" });
  static readonly #exportStatement = /\bexport\s*\{([^{}]*)\}\s*;?\s*$/;
  //? Bun registers here, for `import()`, the files each lazy chunk imports; `LateImports` writes a chunk's own.
  static readonly #preloadTable =
    /(?<![\w$.])[\w$]+\(import\.meta\.url,\s*\["[^\]]*\]\s*,\s*\[(?:\[[^\][]*\][\s,]*)*\]\s*,\s*\d+\s*\);?/;

  readonly imports: ChunkImport[];
  readonly code: string;
  readonly exports: ChunkBinding[];
  #ownCode?: string;
  #outside?: string[];

  private constructor(imports: ChunkImport[], code: string, exports: ChunkBinding[]) {
    this.imports = imports;
    this.code = code;
    this.exports = exports;
  }

  /** `chunkOf` names the chunk a specifier loads, or null for a specifier the bundle left as it was. */
  static read(source: string, chunkOf: (specifier: string) => string | null): BundledChunk {
    const imports: ChunkImport[] = [];
    let code = source.replace(BundledChunk.#importStatement, (statement, clause: string | undefined, specifier) => {
      const chunk = chunkOf(BundledChunk.#unquote(specifier));
      if (!chunk) return statement;
      imports.push({ chunk, bindings: BundledChunk.#bindings(clause ?? "", "import") });
      return "";
    });
    const exported = code.match(BundledChunk.#exportStatement);
    if (exported) code = code.slice(0, exported.index);
    return new BundledChunk(
      imports,
      BundledChunk.withoutPreloadTable(code).trim(),
      BundledChunk.#bindings(exported?.[1] ?? "", "export"),
    );
  }

  static withoutPreloadTable(code: string): string {
    return code.replace(BundledChunk.#preloadTable, "");
  }

  /** The names it imports that the bundle left as they were: files of another bundle. */
  get outside(): readonly string[] {
    this.#outside ??= BundledChunk.outsideOf(this.code);
    return this.#outside;
  }

  //? Parsed: a text may show an `import` of a package the page has no file for.
  static outsideOf(code: string): string[] {
    const imports = BundledChunk.#parser.scanImports(code).filter(({ kind }) => kind === "import-statement");
    return [...new Set(imports.map(({ path }) => path).filter((name) => /^[^./]/.test(name)))].sort();
  }

  /** Whether the code may name the variable: a property or a string of that name only keeps an import too many. */
  uses(local: string): boolean {
    //? A minified variable can be called `as`, a word every import the bundle left as it was may hold.
    this.#ownCode ??= this.code.replace(BundledChunk.#importOutside, "");
    return new RegExp(`(?<![\\w$])${local.replaceAll("$", "\\$")}(?![\\w$])`).test(this.#ownCode);
  }

  //? Bun writes a specifier as a string literal, so a Windows path comes with each backslash doubled.
  static #unquote(literal: string): string {
    return literal.includes("\\") ? (JSON.parse(`"${literal}"`) as string) : literal;
  }

  static #bindings(clause: string, kind: "import" | "export"): ChunkBinding[] {
    return clause
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => {
        const [first = "", second = first] = item.split(/\s+as\s+/);
        return kind === "import" ? { imported: first, local: second } : { imported: second, local: first };
      });
  }

  static importOf(specifier: string, bindings: readonly ChunkBinding[]): string {
    if (bindings.length === 0) return `import${JSON.stringify(specifier)};`;
    const names = bindings.map(({ imported, local }) => (imported === local ? local : `${imported} as ${local}`));
    return `import{${names.join(",")}}from${JSON.stringify(specifier)};`;
  }

  static exportOf(bindings: readonly ChunkBinding[]): string {
    if (bindings.length === 0) return "";
    const names = bindings.map(({ imported, local }) => (imported === local ? local : `${local} as ${imported}`));
    return `export{${names.join(",")}};`;
  }

  static specifier(from: string, to: string): string {
    const relative = path.relative(path.dirname(from), to).split(path.sep).join("/");
    return relative.startsWith(".") ? relative : `./${relative}`;
  }
}
