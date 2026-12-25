/** A file a chunk opens late, and which other rows stand for the files it needs besides. */
export type LateFileRow = [file: string, ...needs: number[]];

interface LateFiles {
  late: Iterable<string>;
  closureOf: (chunk: string) => ReadonlySet<string>;
  /** What is there once the chunk runs. */
  loaded: ReadonlySet<string>;
  urlOf: (chunk: string) => string;
}

interface WrittenImports {
  code: string;
  hasLate: boolean;
  /** Bun's helpers the code no longer names. */
  unused: ReadonlySet<string>;
}

/**
 * The `import()`s of a built chunk, written so that the page asks for every file they need before it runs them
 * (`client/lateFiles` of akanjs). Bun writes `(helper("<id>"),import("<file>"))`: the helper asks for the files the
 * chunk needs and the `import()` runs beside it, which in WebKit and older Firefox loses a part for good with the first file.
 */
export class LateImports {
  static readonly #name = "__akanLate";
  static readonly #import =
    /\(\s*([\w$]+)\(\s*"[^"\n]+"\s*\)\s*,\s*import\(\s*("\.[^"\n]+")\s*\)\s*\)|(?<![\w$.])import\(\s*("\.[^"\n]+")\s*\)/g;

  /** `isLate`: whether a file is one of the bundle's. */
  static write(code: string, isLate: (file: string) => boolean): WrittenImports {
    const helpers = new Set<string>();
    let hasLate = false;
    const written = code.replace(LateImports.#import, (found, helper: string | undefined, beside, alone) => {
      const file: string = beside ?? alone;
      if (!isLate(JSON.parse(file) as string)) return found;
      hasLate = true;
      if (helper) helpers.add(helper);
      return `${LateImports.#name}(${file},()=>import(${file}))`;
    });
    const isUsed = (name: string) => new RegExp(`(?<![\\w$])${name.replaceAll("$", "\\$")}(?![\\w$])`).test(written);
    return { code: written, hasLate, unused: new Set([...helpers].filter((name) => !isUsed(name))) };
  }

  /** What stands before the code of a chunk that opens files late. */
  static head(files: LateFiles): string {
    const args = `import.meta,${JSON.stringify(LateImports.#rows(files))},f,l`;
    return `const ${LateImports.#name}=(f,l)=>globalThis.__AKAN_LATE__?globalThis.__AKAN_LATE__(${args}):l();`;
  }

  static #rows({ late, closureOf, loaded, urlOf }: LateFiles): LateFileRow[] {
    const needs = new Map<string, string[]>();
    for (const chunk of new Set(late)) {
      const needed = [...closureOf(chunk)].filter((key) => key !== chunk && !loaded.has(key));
      if (needed.length === 0) continue;
      needs.set(chunk, needed);
      for (const key of needed) if (!needs.has(key)) needs.set(key, []);
    }
    const order = [...needs.keys()];
    return order.map((chunk) => [urlOf(chunk), ...(needs.get(chunk) ?? []).map((needed) => order.indexOf(needed))]);
  }
}
