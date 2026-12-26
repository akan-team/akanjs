import path from "node:path";
import { CliError } from "../util/cliError";
import { ModuleRecord, type ModuleStatement } from "../util/moduleRecord";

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

  static isClientFile(relativePath: string) {
    if (/\.(?:test|spec)\.tsx?$/.test(relativePath)) return false;
    return (
      relativePath.endsWith(".tsx") ||
      relativePath.endsWith(".store.ts") ||
      relativePath.endsWith(".constant.ts") ||
      relativePath === "background.ts" ||
      /(?:^|\/)(?:ui|webkit|page|common)\//.test(relativePath)
    );
  }

  static serverImportsOf(file: string, text: string): ServerImport[] {
    if (ClientServerBoundary.#silencedFile.test(text)) return [];
    const record = ModuleRecord.of(file, text);
    const silenced = (from: number, to: number) => ClientServerBoundary.#silencedImport.test(text.slice(from, to));
    const imports = record.statements.filter(
      (statement) => ClientServerBoundary.#isLoaded(statement) && !silenced(statement.fullStart, statement.start),
    );
    //? The lint rule takes `import()` of a quoted specifier alone, not of a template.
    const dynamic = record.dynamicImports.filter(({ start }) => {
      const lineStart = text.lastIndexOf("\n", start);
      return text[start] !== "`" && !silenced(text.lastIndexOf("\n", lineStart - 1) + 1, Math.max(lineStart, 0));
    });
    return [...imports, ...dynamic].flatMap(({ specifier, line }) => {
      const found = ClientServerBoundary.rules.find(({ pattern }) => pattern.test(specifier));
      return found ? [{ file, line, specifier, hint: found.hint }] : [];
    });
  }

  static #isLoaded({ kind, isType, names }: ModuleStatement) {
    return !isType && !(kind === "export" && names?.length && names.every((name) => name.isType));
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
