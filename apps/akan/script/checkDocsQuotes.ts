import path from "node:path";
import { appRoot, type DocsSample, DocsSamples, repoRoot, ts } from "./docsSamples";

const repoPath =
  /(?<![\w./@-])(?:libs\/(?:shared|util)|pkgs\/(?:akanjs|@akanjs\/[\w-]+))\/[\w@()[\]./-]*\.(?:tsx?|md|json)\b/g;
const generated = /\/(index|client|server|cnst|db|dict|sig|srv|st|usePage|useClient|useServer)\.ts$/;

export class CheckDocsQuotes {
  static async run() {
    const findings: string[] = [];
    let paths = 0;
    let quotes = 0;
    for await (const file of new Bun.Glob("page/(docs)/**/*.tsx").scan({ cwd: appRoot })) {
      const text = await Bun.file(path.join(appRoot, file)).text();
      for (const [idx, line] of text.split("\n").entries())
        for (const [named] of line.matchAll(repoPath)) {
          paths++;
          if (!(await CheckDocsQuotes.#exists(named))) findings.push(`${file}:${idx + 1}  no such file: ${named}`);
        }
      for (const sample of DocsSamples.inPage(file, text)) {
        const quoted = CheckDocsQuotes.quotedFileOf(sample);
        if (!quoted || !(await Bun.file(path.join(repoRoot, quoted)).exists())) continue;
        quotes++;
        const source = await Bun.file(path.join(repoRoot, quoted)).text();
        for (const name of CheckDocsQuotes.namesIn(sample.code))
          if (!new RegExp(`(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`).test(source))
            findings.push(`${file}:${sample.line}  ${quoted} has no ${name}`);
      }
    }
    if (findings.length > 0) console.info(findings.sort().join("\n"));
    console.info(`\n${paths} paths · ${quotes} quoted files · ${findings.length} finding(s)`);
    if (findings.length > 0) process.exit(1);
  }

  static quotedFileOf({ title, code }: DocsSample) {
    const [head = ""] = code.trim().split("\n");
    const [named] = `${title} ${head.startsWith("//") ? head : ""}`.match(repoPath) ?? [];
    return named && !generated.test(named) ? named : null;
  }

  static namesIn(code: string) {
    const names = new Set<string>();
    const sourceFile = ts.createSourceFile("quote.tsx", DocsSamples.shownCode(code), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      node.forEachChild(visit);
      if (
        ts.isClassDeclaration(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isVariableDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isPropertyDeclaration(node) ||
        ts.isPropertyAssignment(node)
      )
        if (node.name && ts.isIdentifier(node.name)) names.add(node.name.text);
    };
    visit(sourceFile);
    return names;
  }

  static async #exists(named: string) {
    if (generated.test(named)) return true;
    return await Bun.file(path.join(repoRoot, named)).exists();
  }
}

if (import.meta.main) await CheckDocsQuotes.run();
