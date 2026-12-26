import path from "node:path";
import { RuntimeSource } from "../routeAnalysis/runtimeSource";
import { RuntimeUse } from "../routeAnalysis/runtimeUse";
import { ModuleRecord, type ModuleStatement, statementsIn } from "../transforms/moduleRecord";
import { readModuleSource } from "../transforms/moduleSource";
import type { RouteRuntime } from "../transforms/routeRuntime";
import { forEachChild, parseSource, ts } from "../util/typescript";

export interface RouteHandoffRead {
  referenceFiles: string[];
  unread: { file: string; why: string } | null;
}

interface FileRead {
  models: string[];
  unread: string | null;
}

const capitalize = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
const serverFetchSource =
  /^(?:@(?:apps|libs)\/[^/]+\/(?:server|lib\/(?:sig|useServer))|\.{1,2}\/(?:.+\/)?(?:server|sig|useServer))$/;
const generatedFile = /^(?:apps|libs)\/[^/]+\/(?:(?:server|client)\.ts$|lib\/[^/]+\.ts$|lib\/__client\/)/;
//? A store's actions run in the browser, so what one names is never handed over while the server renders.
const storeFile = /\.store\.ts$/;
const handoffName = /\b(?:init|view|edit)[A-Z]|\bget[A-Z]\w*(?:Init|View|Edit)\b|\bslice\b/;
const handoffMember = /^(?:(?:init|view|edit)[A-Z]|get[A-Z]\w*(?:Init|View|Edit)$|slice$)/;
const handoffRead = /\bfetch\s*\??\.\s*(?:(?:init|view|edit)[A-Z]|get[A-Z]\w*(?:Init|View|Edit)\b|slice\b)/;
const fetchExport = /\bexport\s*\{[^}]*\bfetch\b/;

//? Only `fetch.init<Model>`, `view<Model>`, `edit<Model>`, their `get` forms and `fetch.slice` build a handoff object.
export class RouteHandoffs {
  readonly #workspaceRoot: string;
  readonly #runtime: RouteRuntime;
  readonly #references: Map<string, string>;
  readonly #files = new Map<string, Promise<FileRead>>();

  constructor(workspaceRoot: string, runtime: RouteRuntime, references: Map<string, string>) {
    this.#workspaceRoot = workspaceRoot;
    this.#runtime = runtime;
    this.#references = references;
  }

  async read(serverModules: string[]): Promise<RouteHandoffRead> {
    const models = new Set<string>();
    for (const file of serverModules) {
      const read = await this.#fileOf(file);
      if (read.unread)
        return {
          referenceFiles: [...this.#references.values()].sort(),
          unread: { file: path.relative(this.#workspaceRoot, file).split(path.sep).join("/"), why: read.unread },
        };
      for (const model of read.models) models.add(model);
    }
    return { referenceFiles: [...models].flatMap((model) => this.#references.get(model) ?? []).sort(), unread: null };
  }

  #fileOf(absPath: string): Promise<FileRead> {
    const known = this.#files.get(absPath);
    if (known) return known;
    const read = (async (): Promise<FileRead> => {
      const fileName = this.#runtime.fileNameOf(absPath);
      if (!fileName || generatedFile.test(fileName) || storeFile.test(fileName)) return { models: [], unread: null };
      const text = readModuleSource(absPath);
      const serverFetchLine = RouteHandoffs.#serverFetchLineOf(fileName, text);
      if (serverFetchLine)
        return {
          models: [],
          unread: `line ${serverFetchLine}: \`fetch\` comes from the server barrel, where the names read from it are not checked; take it from the client barrel`,
        };
      if (!RuntimeSource.isRuntimeSource(fileName)) return { models: [], unread: null };
      const verdict = RuntimeUse.analyze({ fileName, text }, this.#runtime.table);
      if (!verdict.resolvable) return { models: [], unread: `line ${verdict.line}: ${verdict.message}` };
      const named = verdict.owners.map(({ module }) => module).filter((module) => this.#references.has(module));
      //? Every name of a readable file is written out in it, so a model none of these names can hand nothing over.
      const anySlice = /slice/i.test(text);
      const hands = (module: string) => new RegExp(`(?:init|view|edit|get)${capitalize(module)}`).test(text);
      return { models: named.filter((module) => anySlice || hands(module)), unread: null };
    })();
    this.#files.set(absPath, read);
    return read;
  }

  //? The server barrel's `fetch` hands the same references over, and the analysis reads only a client barrel's.
  static #serverFetchLineOf(fileName: string, text: string): number | null {
    const record = ModuleRecord.of(fileName, text);
    const passedOn = record.reexports.find(
      (statement) =>
        RouteHandoffs.#isServerBarrel(statement) && (!statement.names || !!RouteHandoffs.#fetchIn(statement)),
    );
    if (passedOn) return passedOn.line;
    if (!text.includes("fetch") || !(handoffName.test(text) || fetchExport.test(text))) return null;
    const loaded = handoffRead.test(text)
      ? record.dynamicImports.find(({ specifier }) => serverFetchSource.test(specifier))
      : undefined;
    if (loaded) return loaded.line;
    const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const source = parseSource(fileName, text, kind);
    const imported = statementsIn(source).find((statement) => {
      if (statement.kind !== "import" || !RouteHandoffs.#isServerBarrel(statement)) return false;
      const taken = RouteHandoffs.#fetchIn(statement);
      return !!statement.namespace || (!!taken && RouteHandoffs.#handsOver(source, taken.local));
    });
    return imported?.line ?? null;
  }

  static #isServerBarrel({ isType, specifier }: ModuleStatement) {
    return !isType && serverFetchSource.test(specifier);
  }

  static #fetchIn({ names }: ModuleStatement) {
    return names?.find(({ imported, isType }) => !isType && imported === "fetch");
  }

  //? Text alone took `ips.slice(0, 1)` in a service that calls an endpoint for a slice handed over, on every route.
  static #handsOver(source: ts.SourceFile, local: string): boolean {
    const visit = (node: ts.Node): boolean => {
      if (ts.isImportDeclaration(node)) return false;
      if (ts.isIdentifier(node) && node.text === local) {
        const { parent } = node;
        const named =
          (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
          ((ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent)) &&
            parent.name === node);
        if (named) return false;
        if (ts.isPropertyAccessExpression(parent) && parent.expression === node)
          return handoffMember.test(parent.name.text);
        return true;
      }
      return forEachChild(node, visit) ?? false;
    };
    return visit(source);
  }
}
