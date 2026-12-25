import path from "node:path";
import { importsHead } from "../transforms/moduleSyntax";
import { CliError } from "../util/cliError";
import { forEachChild, parseSourceWithoutParents, ts } from "../util/typescript";

export interface ServerImport {
  file: string;
  line: number;
  specifier: string;
  hint: string;
}

export class ClientServerBoundary {
  static readonly rules = [
    {
      patterns: [String.raw`.*\.(?:document|dictionary|service|signal)`],
      hint: "Server module. A client or shared file must not import a *.document, *.dictionary, *.service, or *.signal file — take the model from the package client entrypoint ('@libs/<lib>/client') or from its *.constant instead. Write 'import type' if only the type is needed.",
    },
    {
      patterns: [String.raw`(?:.*/)?srvkit(?:/.*)?`, String.raw`.*/server(?:/.*)?`],
      hint: "Server entrypoint. A client or shared file must not import srvkit/ or a package server entrypoint such as '@apps/<app>/server' or 'akanjs/server' — import the matching client entrypoint instead.",
    },
    {
      patterns: [String.raw`(?:.*/)?(?:db|srv|sig|dict|option|useServer)`],
      hint: "Server barrel. A client or shared file must not import db, srv, sig, dict, option, or useServer — read models from cnst, state from st, and Err from the package client entrypoint.",
    },
  ].map((rule) => ({ ...rule, pattern: new RegExp(`^(?:${rule.patterns.join("|")})$`) }));
  static readonly #sources = new Bun.Glob("**/*.{ts,tsx}");
  static readonly #skippedDir = /(?:^|\/)(?:node_modules|dist|dump|local)\//;
  //? The rule list of an `eslint-disable` ends at `--`; the reason after it may name any rule.
  static readonly #ruleList = String.raw`(?:(?!--)[^*\n])*\bakan\/no-import-server-in-client\b`;
  static readonly #silencedFile = new RegExp(String.raw`\/\*\s*eslint-disable\s${ClientServerBoundary.#ruleList}`);
  static readonly #silencedImport = new RegExp(String.raw`eslint-disable-next-line\s${ClientServerBoundary.#ruleList}`);

  static readonly #dynamicImport = /\bimport\s*\(\s*(?:\/\*[^]*?\*\/\s*)?["']([^"'\n]+)["']/g;

  static isClientFile(relativePath: string) {
    if (/\.(?:test|spec)\.tsx?$/.test(relativePath)) return false;
    return (
      relativePath.endsWith(".tsx") ||
      relativePath.endsWith(".store.ts") ||
      relativePath.endsWith(".constant.ts") ||
      /(?:^|\/)(?:ui|webkit|page|common)\//.test(relativePath)
    );
  }

  static serverImportsOf(file: string, text: string): ServerImport[] {
    if (ClientServerBoundary.#silencedFile.test(text)) return [];
    //? An `import()` stands anywhere in the text, so only a file with one of a server module is read whole.
    const whole = [...text.matchAll(ClientServerBoundary.#dynamicImport)].some(([, specifier = ""]) =>
      ClientServerBoundary.#ruleOf(specifier),
    );
    const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const source = parseSourceWithoutParents(file, whole ? text : importsHead(text), kind);
    const imports = source.statements.flatMap((statement) => {
      const specifier = ClientServerBoundary.#loadedBy(statement);
      const comments = specifier === null ? [] : (ts.getLeadingCommentRanges(text, statement.pos) ?? []);
      const silenced = comments.some(({ pos, end }) => ClientServerBoundary.#silencedImport.test(text.slice(pos, end)));
      return specifier === null || silenced ? [] : [{ specifier, pos: statement.getStart(source) }];
    });
    return [...imports, ...(whole ? ClientServerBoundary.#dynamicImportsOf(source, text) : [])].flatMap(
      ({ specifier, pos }) => {
        const found = ClientServerBoundary.#ruleOf(specifier);
        const line = source.getLineAndCharacterOfPosition(pos).line + 1;
        return found ? [{ file, line, specifier, hint: found.hint }] : [];
      },
    );
  }

  static #ruleOf(specifier: string) {
    return ClientServerBoundary.rules.find(({ pattern }) => pattern.test(specifier));
  }

  static #loadedBy(statement: ts.Statement): string | null {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) return null;
    if (ts.isImportDeclaration(statement) ? statement.importClause?.isTypeOnly : statement.isTypeOnly) return null;
    const { moduleSpecifier } = statement;
    if (!moduleSpecifier || !ts.isStringLiteral(moduleSpecifier)) return null;
    const names = ts.isExportDeclaration(statement) ? statement.exportClause : undefined;
    const isTypesOnly =
      !!names &&
      ts.isNamedExports(names) &&
      names.elements.length > 0 &&
      names.elements.every((name) => name.isTypeOnly);
    return isTypesOnly ? null : moduleSpecifier.text;
  }

  static #dynamicImportsOf(source: ts.SourceFile, text: string) {
    const found: { specifier: string; pos: number }[] = [];
    const visit = (node: ts.Node) => {
      const specifier =
        ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : null;
      if (specifier && ts.isStringLiteral(specifier)) {
        const pos = specifier.getStart(source);
        const lineStart = text.lastIndexOf("\n", pos);
        const lineAbove = text.slice(text.lastIndexOf("\n", lineStart - 1) + 1, Math.max(lineStart, 0));
        if (!ClientServerBoundary.#silencedImport.test(lineAbove)) found.push({ specifier: specifier.text, pos });
      }
      forEachChild(node, visit);
    };
    visit(source);
    return found;
  }

  static async find(dirs: string[], workspaceRoot: string): Promise<{ files: number; found: ServerImport[] }> {
    let files = 0;
    const found: ServerImport[] = [];
    for (const dir of dirs)
      for await (const relativePath of ClientServerBoundary.#sources.scan({ cwd: dir, followSymlinks: false })) {
        const posix = relativePath.split(path.sep).join("/");
        if (ClientServerBoundary.#skippedDir.test(posix) || !ClientServerBoundary.isClientFile(posix)) continue;
        files++;
        const absolute = path.join(dir, relativePath);
        const file = path.relative(workspaceRoot, absolute).split(path.sep).join("/");
        found.push(...ClientServerBoundary.serverImportsOf(file, await Bun.file(absolute).text()));
      }
    return { files, found };
  }

  static async assert(dirs: string[], workspaceRoot: string): Promise<number> {
    const { files, found } = await ClientServerBoundary.find(dirs, workspaceRoot);
    if (!found.length) return files;
    const lines = ClientServerBoundary.rules.flatMap(({ hint }) => {
      const each = found.filter((serverImport) => serverImport.hint === hint);
      return each.length ? [hint, ...each.map(({ file, line, specifier }) => `  ${file}:${line} "${specifier}"`)] : [];
    });
    throw new CliError(
      "checkFailed",
      [
        `${found.length} import${found.length === 1 ? "" : "s"} would put server code in the browser bundle (\`akan lint\` reports ${found.length === 1 ? "it" : "them"} as no-import-server-in-client):`,
        ...lines,
      ].join("\n"),
    );
  }
}
