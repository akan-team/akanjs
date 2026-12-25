import { existsSync } from "node:fs";
import path from "node:path";
import { readModuleSource } from "../transforms/moduleSource";
import { importsHead, loaderFor } from "../transforms/moduleSyntax";
import { parseSourceWithoutParents, ts } from "../util/typescript";
import { type RscChainLink, RscImportGraph } from "./rscImportGraph";

interface ReactImport {
  specifier: string;
  name: string;
  line: number;
  reexport: boolean;
}

interface Offender extends Omit<ReactImport, "name"> {
  input: string;
  names: string[];
}

const REACT_CLAUSE_RE = /\bimport\s*(?:[\w$]+\s*,\s*)?\{([^{}]*)\}\s*from\s*["'](react|react-dom)["']/g;
const REACT_RE = /^react(?:-dom)?$/;
//? Under the react-server condition these two resolve to a file that only throws.
const BROWSER_RENDERER_RE = /^react-dom\/(?:client|profiling)$/;
const HOOK_FILE_RE = /^use[A-Z0-9]/;
const SERVER_ONLY_FILE_RE = /(?:^|\/)page\/|\.(?:Unit|View)\.tsx$/;
const scriptKinds = { ts: ts.ScriptKind.TS, tsx: ts.ScriptKind.TSX, js: ts.ScriptKind.JS, jsx: ts.ScriptKind.JSX };

/** Refuses a pages bundle that imports what React has in the browser only: the RSC worker cannot link it, so no page loads. */
export class RscReactImportGuard {
  readonly #graph: RscImportGraph;
  readonly #serverNames: ReadonlyMap<string, ReadonlySet<string>>;

  constructor(graph: RscImportGraph, serverNames: ReadonlyMap<string, ReadonlySet<string>>) {
    this.#graph = graph;
    this.#serverNames = serverNames;
  }

  static async assert(
    { metafile, outputs }: Pick<Bun.BuildOutput, "metafile" | "outputs">,
    workspaceRoot: string,
  ): Promise<void> {
    if (!metafile) return;
    const scripts = outputs.filter(({ kind }) => kind === "entry-point" || kind === "chunk");
    const emitted = await Promise.all(scripts.map((output) => output.text()));
    const serverNames = await RscReactImportGuard.serverNames(workspaceRoot);
    const guard = new RscReactImportGuard(new RscImportGraph(metafile, workspaceRoot), serverNames);
    const offenders = guard.offenders(emitted);
    if (offenders.length) throw new Error(guard.#message(offenders));
  }

  //? Read off React's own file, so an upgrade that moves a name to the server needs no edit here.
  static async serverNames(workspaceRoot: string): Promise<Map<string, Set<string>>> {
    const names = new Map<string, Set<string>>();
    for (const specifier of ["react", "react-dom"]) {
      const file = `${specifier}/cjs/${specifier}.react-server.production.js`;
      const text = await Bun.file(path.join(workspaceRoot, "node_modules", file))
        .text()
        .catch(() => "");
      const exported = [...text.matchAll(/\bexports\.([\w$]+)\s*=/g)].map((match) => match[1] ?? "");
      if (exported.length) names.set(specifier, new Set([...exported, "default"]));
    }
    return names;
  }

  offenders(emitted: string[]): Offender[] {
    const renderers = this.#graph
      .externalImports(BROWSER_RENDERER_RE)
      .map(({ input, specifier }): Offender => ({ input, specifier, names: [], line: 0, reexport: false }));
    return [...renderers, ...this.#named(emitted)].sort(
      (a, b) => Number(a.input.includes("node_modules")) - Number(b.input.includes("node_modules")),
    );
  }

  #isUnlinked(specifier: string, name: string) {
    return this.#serverNames.get(specifier)?.has(name) === false;
  }

  //? The emitted code alone says which imports are left. It is parsed last: 14 MB of a docs site takes 0.7 s, and a
  //? page that shows code holds these words in a string.
  #named(emitted: string[]): Offender[] {
    const isSuspect = emitted.some((text) =>
      [...text.matchAll(REACT_CLAUSE_RE)].some(([, clause = "", specifier = ""]) =>
        clause.split(",").some((item) => this.#isUnlinked(specifier, item.trim().split(/\s/)[0] || "default")),
      ),
    );
    const written = isSuspect ? this.#written() : [];
    if (!written.length) return [];
    const left = new Set(
      emitted.flatMap((text) =>
        this.#unlinkedImports("pages.js", text, text).map(({ specifier, name }) => `${specifier} ${name}`),
      ),
    );
    return written.flatMap(({ input, imports }) => {
      const found = imports.filter(({ specifier, name }) => left.has(`${specifier} ${name}`));
      const [first] = found;
      return first ? [{ ...first, input, names: found.map(({ name }) => name) }] : [];
    });
  }

  #written(): { input: string; imports: ReactImport[] }[] {
    const inputs = [...new Set(this.#graph.externalImports(REACT_RE).map(({ input }) => input))];
    return inputs.flatMap((input) => {
      const file = path.resolve(input);
      if (!existsSync(file)) return [];
      const text = readModuleSource(file);
      const imports = this.#unlinkedImports(file, importsHead(text), text);
      return imports.length ? [{ input, imports }] : [];
    });
  }

  #unlinkedImports(file: string, statements: string, text: string): ReactImport[] {
    const source = parseSourceWithoutParents(file, statements, scriptKinds[loaderFor(file)]);
    return source.statements.flatMap((statement) => {
      const reexport = ts.isExportDeclaration(statement);
      if (!reexport && !ts.isImportDeclaration(statement)) return [];
      const specifier =
        statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
          ? statement.moduleSpecifier.text
          : "";
      const clause = reexport ? statement : statement.importClause;
      const names = reexport ? statement.exportClause : statement.importClause?.namedBindings;
      if (!REACT_RE.test(specifier) || !clause || clause.isTypeOnly || !names || !("elements" in names)) return [];
      const rest = text.slice(0, statement.pos) + text.slice(statement.end);
      return (
        [...names.elements]
          .filter(
            ({ isTypeOnly, propertyName, name }) =>
              !isTypeOnly && this.#isUnlinked(specifier, (propertyName ?? name).text),
          )
          //? The bundler drops a named import that nothing reads, so it stops no page.
          .filter(({ name }) => reexport || new RegExp(`(?<![\\w$])${RegExp.escape(name.text)}(?![\\w$])`).test(rest))
          .map((element) => ({
            specifier,
            name: (element.propertyName ?? element.name).text,
            line: source.getLineAndCharacterOfPosition(element.getStart(source)).line + 1,
            reexport,
          }))
      );
    });
  }

  #message(offenders: Offender[]): string {
    const [first, ...rest] = offenders;
    if (!first) return "";
    const chain = this.#graph.chain(first.input);
    return [
      `[PagesBundleBuilder] ${this.#importOf(first)}, which React has in the browser only, and no page loads on the server with it. ${this.#remedyFor(first, chain)} It is reached through:`,
      ...this.#graph.lines(chain),
      ...(rest.length ? ["The same goes for:"] : []),
      ...rest.slice(0, 10).map((offender) => `  ${this.#importOf(offender)}`),
      ...(rest.length > 10 ? [`  and ${rest.length - 10} more`] : []),
    ].join("\n");
  }

  #importOf({ input, line, names, specifier }: Offender): string {
    const what = names.length ? `${names.join(", ")} from "${specifier}"` : `"${specifier}"`;
    return `${this.#graph.shown(input)}${line ? `:${line}` : ""} imports ${what}`;
  }

  //? The directive belongs on the component: on a hook's own file it turns the hook into a reference nobody can call.
  #remedyFor({ input: offender, reexport }: Offender, chain: RscChainLink[]): string {
    const own = chain
      .map(({ input }) => input)
      .filter((input) => !input.includes("node_modules") && existsSync(path.resolve(input)))
      .filter((input) => !(reexport && input === offender));
    const component = own.findLast((input) => !HOOK_FILE_RE.test(path.basename(input))) ?? own.at(-1) ?? offender;
    const file = this.#graph.shown(component);
    return SERVER_ONLY_FILE_RE.test(file)
      ? `Move what uses it out of ${file} into a component file that begins with "use client".`
      : `Add "use client" as the first line of ${file}.`;
  }
}
