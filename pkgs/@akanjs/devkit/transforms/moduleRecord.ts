import { forEachChild, parseSourceWithoutParents, ts } from "../util/typescript";
import { readModuleSource } from "./moduleSource";
import { importCall, importsHead, loaderFor, type NamedItem, scanLoaderFor } from "./moduleSyntax";

export interface ModuleName extends NamedItem {
  /** Written as a string: `"a-b" as c`. */
  isQuoted: boolean;
  line: number;
}

/** One `import … from "x"` or `export … from "x"`. `names` is null without a list: a bare import, or `export *`. */
export interface ModuleStatement {
  kind: "import" | "export";
  specifier: string;
  specifierStart: number;
  specifierEnd: number;
  /** `import type` or `export type`: the whole statement is erased. */
  isType: boolean;
  hasAttributes: boolean;
  default: string | null;
  /** The name in `* as name`. */
  namespace: string | null;
  names: ModuleName[] | null;
  /** Where the comments above the statement begin. */
  fullStart: number;
  start: number;
  end: number;
  line: number;
}

export interface DynamicImport {
  specifier: string;
  start: number;
  line: number;
}

interface RecordParts {
  statements?: ModuleStatement[];
  dynamicImports?: DynamicImport[];
  followed?: Bun.Import[];
  exports?: ReadonlySet<string>;
}

const scriptKinds = { ts: ts.ScriptKind.TS, tsx: ts.ScriptKind.TSX, js: ts.ScriptKind.JS, jsx: ts.ScriptKind.JSX };

// `Transpiler.scan` has no file path to resolve a macro import from, so a module calling one fails as "Parse error".
const macroAttribute = /\swith\s*\{\s*type\s*:\s*["']macro["']\s*\}/g;

/** What one file imports and exports. Each part is read when first asked for, and once for the same text. */
export class ModuleRecord {
  static readonly #limit = 20_000;
  static readonly #read = new Map<string, RecordParts>();
  static readonly #transpilers = {
    ts: new Bun.Transpiler({ loader: "ts" }),
    tsx: new Bun.Transpiler({ loader: "tsx" }),
    js: new Bun.Transpiler({ loader: "js" }),
    jsx: new Bun.Transpiler({ loader: "jsx" }),
  };
  readonly #file: string;
  readonly #source: string;
  readonly #parts: RecordParts;

  private constructor(file: string, source: string) {
    this.#file = file;
    this.#source = source;
    const key = `${loaderFor(file)} ${source.length} ${Bun.hash(source).toString(36)}`;
    const known = ModuleRecord.#read.get(key);
    this.#parts = known ?? {};
    if (known) return;
    //? A dev server reads a new text at every save.
    if (ModuleRecord.#read.size >= ModuleRecord.#limit) ModuleRecord.#read.clear();
    ModuleRecord.#read.set(key, this.#parts);
  }

  static of(file: string, source: string) {
    return new ModuleRecord(file, source);
  }

  static ofFile(absPath: string) {
    return new ModuleRecord(absPath, readModuleSource(absPath));
  }

  get statements(): readonly ModuleStatement[] {
    this.#parts.statements ??= detached(statementsIn(this.#parsed(importsHead(this.#source))));
    return this.#parts.statements;
  }

  /** The `export … from` among them; a file with none is not parsed to tell. */
  get reexports(): readonly ModuleStatement[] {
    if (!this.#parts.statements && !/\bexport\b/.test(importsHead(this.#source))) return [];
    return this.statements.filter(({ kind }) => kind === "export");
  }

  /** The modules `export * from "x"` passes every value of on. */
  get stars(): readonly string[] {
    return this.reexports.flatMap(({ isType, names, namespace, specifier }) =>
      isType || names || namespace ? [] : [specifier],
    );
  }

  /** Every `import("x")` of a written specifier, wherever it stands. */
  get dynamicImports(): readonly DynamicImport[] {
    this.#parts.dynamicImports ??= importCall.test(this.#source)
      ? detached(dynamicImportsIn(this.#parsed(this.#source)))
      : [];
    return this.#parts.dynamicImports;
  }

  /** What a bundler follows, by Bun's own scan: no type, and `import()` too. Throws for a file that does not parse. */
  get followed(): readonly Bun.Import[] {
    this.#parts.followed ??= ModuleRecord.#transpilers[scanLoaderFor(this.#file)].scanImports(this.#source);
    return this.#parts.followed;
  }

  /** The names that exist when the module runs, `export *` left out. Throws for a file that does not parse. */
  get exports(): ReadonlySet<string> {
    this.#parts.exports ??= new Set(this.#scanned());
    return this.#parts.exports;
  }

  #scanned(): string[] {
    try {
      return ModuleRecord.#transpilers[loaderFor(this.#file)].scan(this.#source.replaceAll(macroAttribute, "")).exports;
    } catch (error) {
      //? The transpiler takes a text without its path, and says `input.tsx` of any it cannot parse.
      for (const message of error instanceof AggregateError ? error.errors : [error]) {
        const { position } = message as { position?: { file: string } | null };
        if (position) position.file = this.#file;
      }
      throw error;
    }
  }

  #parsed(text: string) {
    return parseSourceWithoutParents(this.#file, text, scriptKinds[loaderFor(this.#file)]);
  }
}

//? JavaScriptCore keeps a whole text alive behind any part cut from it, so a kept name would keep its file.
const detached = <Parts extends object[]>(parts: Parts) => JSON.parse(JSON.stringify(parts)) as Parts;

const lineOf = (sourceFile: ts.SourceFile, at: number) => sourceFile.getLineAndCharacterOfPosition(at).line + 1;

const namesOf = (
  sourceFile: ts.SourceFile,
  elements: readonly (ts.ImportSpecifier | ts.ExportSpecifier)[],
): ModuleName[] =>
  elements.map((element) => ({
    imported: (element.propertyName ?? element.name).text,
    local: element.name.text,
    isType: element.isTypeOnly,
    isQuoted: !ts.isIdentifier(element.propertyName ?? element.name) || !ts.isIdentifier(element.name),
    line: lineOf(sourceFile, element.getStart(sourceFile)),
  }));

const clauseOf = (
  sourceFile: ts.SourceFile,
  statement: ts.ImportDeclaration | ts.ExportDeclaration,
): Pick<ModuleStatement, "kind" | "isType" | "default" | "namespace" | "names"> => {
  if (ts.isExportDeclaration(statement)) {
    const { exportClause: clause, isTypeOnly: isType } = statement;
    const namespace = clause && ts.isNamespaceExport(clause) ? clause.name.text : null;
    const names = clause && ts.isNamedExports(clause) ? namesOf(sourceFile, clause.elements) : null;
    return { kind: "export", isType, default: null, namespace, names };
  }
  const { name, namedBindings: bindings, isTypeOnly: isType = false } = statement.importClause ?? {};
  const namespace = bindings && ts.isNamespaceImport(bindings) ? bindings.name.text : null;
  const names = bindings && ts.isNamedImports(bindings) ? namesOf(sourceFile, bindings.elements) : null;
  return { kind: "import", isType, default: name?.text ?? null, namespace, names };
};

/** The same statements, for a reader that has the file's tree for another reason. */
export const statementsIn = (sourceFile: ts.SourceFile): ModuleStatement[] =>
  sourceFile.statements.flatMap((statement): ModuleStatement[] => {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) return [];
    const { moduleSpecifier: specifier, attributes, pos: fullStart, end } = statement;
    if (!specifier || !ts.isStringLiteral(specifier)) return [];
    const start = statement.getStart(sourceFile);
    return [
      {
        ...clauseOf(sourceFile, statement),
        specifier: specifier.text,
        specifierStart: specifier.getStart(sourceFile),
        specifierEnd: specifier.end,
        hasAttributes: !!attributes,
        fullStart,
        start,
        end,
        line: lineOf(sourceFile, start),
      },
    ];
  });

/** What a file calls the values it imports by the name `imported`. */
export const localNamesOf = (sourceFile: ts.SourceFile, imported: string): Set<string> =>
  new Set(
    statementsIn(sourceFile)
      .filter(({ kind, isType }) => kind === "import" && !isType)
      .flatMap(({ names }) => names ?? [])
      .filter((name) => !name.isType && name.imported === imported)
      .map(({ local }) => local),
  );

const dynamicImportsIn = (sourceFile: ts.SourceFile): DynamicImport[] => {
  const found: DynamicImport[] = [];
  //? A stack, not recursion: minified code folds a long body into one comma chain, deeper than the call stack.
  const stack: ts.Node[] = [sourceFile];
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      if (specifier && ts.isStringLiteralLike(specifier)) {
        const start = specifier.getStart(sourceFile);
        found.push({ specifier: specifier.text, start, line: lineOf(sourceFile, start) });
      }
    }
    forEachChild(node, (child) => {
      stack.push(child);
    });
  }
  return found.sort((a, b) => a.start - b.start);
};
