import { lateTextsGlobal } from "akanjs/client/dictionaryTextGroup";

/** A file a chunk opens late, or one it needs, by its importmap name where it has one, and the rows of what it needs. */
export type LateFileRow = [file: string, ...needs: number[]];

interface LateFiles {
  late: Iterable<string>;
  hasTexts?: boolean;
  closureOf: (chunk: string) => ReadonlySet<string>;
  /** The importmap names a chunk imports, which are files of another bundle. */
  outsideOf?: (chunk: string) => readonly string[];
  /** What is there once the chunk runs. */
  loaded: ReadonlySet<string>;
  urlOf: (chunk: string) => string;
}

interface WrittenImports {
  code: string;
  hasLate: boolean;
  /** Whether a file is opened that brings its texts along. */
  hasTexts: boolean;
  /** Bun's helpers the code no longer names. */
  unused: ReadonlySet<string>;
}

/**
 * The `import()`s of a built chunk, written so that the page asks for every file they need before it runs them
 * (`client/lateFiles` of akanjs). Bun writes `(helper("<id>"),import("<file>"))`: the helper asks for the files the
 * chunk needs and the `import()` runs beside it, which in WebKit and older Firefox loses a part for good with the first file.
 * The texts of a part are asked for with its files (`client/lateTexts`), and it is given once both are in.
 */
export class LateImports {
  static readonly #name = "__akanLate";
  static readonly #import =
    /\(\s*([\w$]+)\(\s*"[^"\n]+"\s*\)\s*,\s*import\(\s*("\.[^"\n]+")\s*\)\s*\)|(?<![\w$]|(?<!\.\.)\.)import\(\s*("\.[^"\n]+")\s*\)/g;

  //? `await(`, `if(`: a bracket after one of these is no call's. A word missing here only keeps Bun's helper.
  static readonly #keywordBefore =
    /(?:^|[^\w$.])(?:await|void|return|typeof|yield|case|in|instanceof|new|delete|throw|else|do|if|while|for|switch|with)$/;
  static readonly #statementBefore = /(?:^|[^\w$.])(?:if|while|for|switch|with)$/;

  /** `isLate`: whether a file is one of the bundle's. `textsOf`: the id its texts are asked for by, if it has any. */
  static write(
    code: string,
    isLate: (file: string) => boolean,
    textsOf: (file: string) => string | undefined = () => undefined,
  ): WrittenImports {
    const helpers = new Set<string>();
    let hasLate = false;
    let hasTexts = false;
    const written = code.replace(
      LateImports.#import,
      (found, helper: string | undefined, beside, alone, at: number) => {
        const file: string = beside ?? alone;
        const url = JSON.parse(file) as string;
        if (!isLate(url)) return found;
        hasLate = true;
        const texts = textsOf(url);
        hasTexts ||= !!texts;
        const asked = texts ? `,globalThis.${lateTextsGlobal}?.(${JSON.stringify(texts)})` : "";
        const late = `${LateImports.#name}(${file},()=>import(${file})${asked})`;
        if (!helper) return late;
        const before = code.slice(Math.max(0, at - 12), at).trimEnd();
        //? The brackets of a call, whose first argument is the app's: only the `import()` in them is written anew.
        if (/[\w$)\]}]$/.test(before) && !LateImports.#keywordBefore.test(before))
          return found.replace(/import\([^)]*\)/, () => late);
        helpers.add(helper);
        const isGlued = /[\w$]/.test(code.charAt(at - 1));
        return isGlued || LateImports.#statementBefore.test(before) ? `(${late})` : late;
      },
    );
    const isUsed = (name: string) => new RegExp(`(?<![\\w$])${name.replaceAll("$", "\\$")}(?![\\w$])`).test(written);
    return { code: written, hasLate, hasTexts, unused: new Set([...helpers].filter((name) => !isUsed(name))) };
  }

  /** What stands before the code of a chunk that opens files late. */
  static head(files: LateFiles): string {
    const args = `import.meta,${JSON.stringify(LateImports.#rows(files))},f,l`;
    const opened = `globalThis.__AKAN_LATE__?globalThis.__AKAN_LATE__(${args}):l()`;
    return files.hasTexts
      ? `const ${LateImports.#name}=(f,l,t)=>Promise.all([${opened},t]).then(([m])=>m);`
      : `const ${LateImports.#name}=(f,l)=>${opened};`;
  }

  static #rows({ late, closureOf, outsideOf = () => [], loaded, urlOf }: LateFiles): LateFileRow[] {
    const needs = new Map<string, string[]>();
    const loadedNames = new Set([...loaded].flatMap(outsideOf));
    const names = new Set<string>();
    for (const chunk of new Set(late)) {
      const files = [...closureOf(chunk)].filter((key) => !loaded.has(key));
      const named = [...new Set(files.flatMap(outsideOf))].filter((name) => !loadedNames.has(name));
      for (const name of named) names.add(name);
      const needed = [...files.filter((key) => key !== chunk), ...named];
      if (needed.length === 0) continue;
      needs.set(chunk, needed);
      for (const key of needed) if (!needs.has(key)) needs.set(key, []);
    }
    const order = [...needs.keys()];
    const fileOf = (key: string) => (names.has(key) ? key : urlOf(key));
    return order.map((chunk) => [fileOf(chunk), ...(needs.get(chunk) ?? []).map((needed) => order.indexOf(needed))]);
  }
}
