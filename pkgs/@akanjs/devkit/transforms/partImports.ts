import { ModuleRecord, type ModuleStatement } from "../util/moduleRecord";
import { ModuleParts } from "./moduleParts";

export interface PartImportsOptions {
  resolve: (specifier: string, importer: string) => Promise<string | null>;
  //? Null for a file that stays one module.
  partsOf: (file: string) => Promise<ModuleParts | null>;
  //? What each source asks of which file, by importer and text, for the bundles of one build.
  asks?: Map<string, Promise<AskedStatement[]>>;
}

interface Asked {
  imported: string;
  local: string;
}

interface Statement {
  kind: "import" | "export";
  specifier: string;
  written: string;
  names: Asked[];
}

export interface AskedStatement {
  start: number;
  end: number;
  asked: Statement;
  file: string;
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

const FROM = /\bfrom\s*["']/;

//* Sends each name an import or re-export asks of a file in parts to the part holding it, so a bundler follows that
//* part alone. A namespace import, `export *`, a bare import and `import()` keep asking the file, which loads them all.
export class PartImports {
  readonly #resolve: PartImportsOptions["resolve"];
  readonly #partsOf: PartImportsOptions["partsOf"];
  readonly #asks: NonNullable<PartImportsOptions["asks"]>;

  constructor({ resolve, partsOf, asks = new Map() }: PartImportsOptions) {
    this.#resolve = resolve;
    this.#partsOf = partsOf;
    this.#asks = asks;
  }

  async rewrite(source: string, importer: string): Promise<string | null> {
    if (!FROM.test(source)) return null;
    const key = `${importer}\n${Bun.hash(source).toString(36)}`;
    const edits: Edit[] = [];
    for (const { start, end, asked, file } of await this.#asks.getOrInsertComputed(key, () =>
      this.#read(source, importer),
    )) {
      const parts = await this.#partsOf(file);
      if (parts) edits.push({ start, end, text: PartImports.#lines(asked, parts, file).join("\n") });
    }
    if (edits.length === 0) return null;
    let next = "";
    let cursor = 0;
    for (const { start, end, text } of edits) {
      next += `${source.slice(cursor, start)}${text}`;
      cursor = end;
    }
    return `${next}${source.slice(cursor)}`;
  }

  async #read(source: string, importer: string): Promise<AskedStatement[]> {
    const statements: AskedStatement[] = [];
    for (const statement of ModuleRecord.of(importer, source).statements) {
      const asked = PartImports.#askedBy(statement, source);
      const file = asked ? await this.#resolve(asked.specifier, importer) : null;
      if (!asked || !file || file === importer) continue;
      statements.push({ start: statement.start, end: statement.end, asked, file });
    }
    return statements;
  }

  static #askedBy(statement: ModuleStatement, source: string): Statement | null {
    const { kind, specifier, specifierStart, specifierEnd } = statement;
    if (statement.isType || statement.namespace || statement.hasAttributes) return null;
    if (ModuleParts.specifier.test(specifier)) return null;
    const names: Asked[] = (statement.names ?? [])
      .filter(({ isType }) => !isType)
      .map(({ imported, local }) => ({ imported, local }));
    if (statement.default) names.unshift({ imported: "default", local: statement.default });
    return names.length ? { kind, specifier, written: source.slice(specifierStart, specifierEnd), names } : null;
  }

  //? A name the file's parts do not hold stays asked of the file, so the bundler reports it as it did before.
  static #lines({ kind, names, written }: Statement, parts: ModuleParts, file: string): string[] {
    const byTarget = new Map<string, Asked[]>();
    for (const asked of names) {
      const part = parts.partOf(asked.imported);
      if (!part && parts.isType(asked.imported)) continue;
      const target = part ? JSON.stringify(`${file}${ModuleParts.query}${part}`) : written;
      byTarget.set(target, [...(byTarget.get(target) ?? []), asked]);
    }
    return [...byTarget].map(([target, held]) => {
      const list = held.map(({ imported, local }) => (imported === local ? local : `${imported} as ${local}`));
      return `${kind} { ${list.join(", ")} } from ${target};`;
    });
  }
}
