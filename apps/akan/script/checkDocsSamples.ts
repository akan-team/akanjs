import path from "node:path";
import { DocsSampleLayout } from "./docsSampleLayout";
import { type DocsSample, DocsSamples, repoRoot, ts } from "./docsSamples";

interface FacetExport {
  facet: string;
  isType: boolean;
}

interface Finding {
  where: string;
  message: string;
}

const facets = [
  "ui",
  "client",
  "base",
  "common",
  "constant",
  "signal",
  "service",
  "document",
  "dictionary",
  "store",
  "server",
  "webkit",
  "test",
  "fetch",
];
const appNames = ["l", "cnst", "db", "srv", "sig", "st", "fetch", "usePage", "Err", "msg", "File", "name"];
const configTypes = ["AppConfig", "LibConfig", "WorkspaceConfig"];
const sampleDir = path.join(repoRoot, "__docsSamples__");

//? With an app's own modules read as `any`, most codes only say what a sample left out. These still mean a mistake.
const telling = new Set([
  2305, 2307, 2322, 2345, 2353, 2554, 2555, 2561, 2613, 2614, 2724, 2739, 2740, 2741, 2820, 17001,
]);

//? What the checker says of a class built on such an `any`, whatever the sample wrote.
const appNoise = [/BuildEndpoint<any>/, /to (parameter of )?type 'never'/, /^Argument of type 'unknown'/];

const wrappers: ((code: string) => string)[] = [
  //? Each puts the sample's first line on line 2 of its file, so a finding names the sample's own line.
  (code) => `\n${code}`,
  (code) => `const __sample = (null as any)\n${code}`,
  (code) => `const __sample = {\n${code}\n};`,
  (code) => `export async function __sample(this: any) {\n${code}\n}`,
  (code) => `class __Sample {\n${code}\n}`,
  (code) => `const __sample = (\n${code.replace(/;\s*$/, "")}\n);`,
  (code) => `const __sample = <>\n${code}\n</>;`,
  (code) => `const __sample = <div\n${code}\n/>;`,
];

//? A piece of a config is held to the config's type: as a plain object it could name a setting that does not exist.
const configPiece = (code: string) =>
  `const __sample: import("akanjs").AppConfig = {\n${code.replace(/([^,\s])\s*$/, "$1,")}\n};`;

export class CheckDocsSamples {
  readonly #options: ts.CompilerOptions;
  readonly #host: ts.CompilerHost;
  readonly #files = new Map<string, DocsSample>();
  readonly #virtual = new Map<string, string>();
  readonly #facetExports: Map<string, FacetExport>;
  readonly #publicPaths: Set<string>;
  readonly #findings: Finding[] = [];

  constructor() {
    const configPath = path.join(repoRoot, "tsconfig.json");
    const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
    const { options } = ts.parseJsonConfigFileContent({ ...config, files: [] }, ts.sys, repoRoot);
    const { "@apps/*": _, ...paths } = options.paths ?? {};
    this.#options = { ...options, paths, noImplicitOverride: false, noImplicitAny: false };
    this.#host = ts.createCompilerHost(this.#options);
    const { fileExists, readFile, getSourceFile } = this.#host;
    const parsed = new Map<string, ts.SourceFile | undefined>();
    this.#host.fileExists = (file) => this.#virtual.has(file) || fileExists(file);
    this.#host.readFile = (file) => this.#virtual.get(file) ?? readFile(file);
    this.#host.getSourceFile = (file, target, ...rest) => {
      if (parsed.has(file)) return parsed.get(file);
      const text = this.#virtual.get(file);
      const source =
        text === undefined ? getSourceFile(file, target, ...rest) : ts.createSourceFile(file, text, target, true);
      parsed.set(file, source);
      return source;
    };
    this.#facetExports = this.#readFacetExports();
    const manifest = JSON.parse(ts.sys.readFile(path.join(repoRoot, "pkgs/akanjs/package.json")) ?? "{}");
    this.#publicPaths = new Set(Object.keys(manifest.exports ?? {}));
  }

  check(samples: DocsSample[]) {
    this.#virtual.set(path.join(sampleDir, "ambient.d.ts"), 'declare module "*";\n');
    for (const sample of samples) this.#place(sample);
    const program = ts.createProgram([...this.#virtual.keys()], this.#options, this.#host);
    for (const [file, sample] of this.#files) {
      const sourceFile = program.getSourceFile(file);
      if (!sourceFile) continue;
      for (const { code, start, messageText } of program.getSemanticDiagnostics(sourceFile)) {
        if (!telling.has(code)) continue;
        const { line } = sourceFile.getLineAndCharacterOfPosition(start ?? 0);
        const message = ts.flattenDiagnosticMessageText(messageText, " ").replace(/\s+/g, " ");
        if (appNoise.some((pattern) => pattern.test(message))) continue;
        this.#report(sample, line, `TS${code} ${message.slice(0, 240)}`);
      }
    }
    return { checked: this.#files.size, findings: this.#findings };
  }

  #place(sample: DocsSample) {
    const code = DocsSamples.shownCode(sample.code);
    if (!code.trim()) return;
    this.#checkImports(sample, code);
    const { imports, body } = CheckDocsSamples.#splitImports(code);
    const isPlainTs = sample.title.endsWith(".ts");
    //? A class body takes `export const name() {}` without a syntax error, so what exports is read as a whole file only.
    const isConfigPiece = /(^|\/)akan\.config\.ts$/.test(sample.title) && /^\w+:/.test(body.trim());
    const fitting = isConfigPiece ? [configPiece] : /^export /m.test(body) ? wrappers.slice(0, 1) : wrappers;
    for (const kind of isPlainTs ? [ts.ScriptKind.TS, ts.ScriptKind.TSX] : [ts.ScriptKind.TSX, ts.ScriptKind.TS])
      for (const wrap of fitting) {
        const text = `${imports}${wrap(body)}`;
        const sourceFile = ts.createSourceFile("sample.tsx", text, ts.ScriptTarget.Latest, true, kind);
        if ((sourceFile as ts.SourceFile & { parseDiagnostics: unknown[] }).parseDiagnostics.length > 0) continue;
        const name = `${this.#files.size}.${kind === ts.ScriptKind.TSX ? "tsx" : "ts"}`;
        const file = path.join(sampleDir, name);
        this.#virtual.set(file, `${this.#headOf(sourceFile)} ${text}\nexport {};\n`);
        this.#files.set(file, sample);
        return;
      }
    //? A short cell of a table is as often a path, a message or a list of names as it is code.
    if (sample.isCell && code.trim().split("\n").length < 3) return;
    this.#report(sample, 1, `does not parse: ${code.trim().split("\n")[0]?.slice(0, 90)}`);
  }

  //? A fragment often shows its imports above an indented method or a chain, which no wrapper can hold with them.
  static #splitImports(code: string) {
    const lines = code.split("\n");
    const isKept = lines.map(() => true);
    let isOpen = false;
    lines.forEach((line, idx) => {
      if (isOpen || /^import\b(?!\()/.test(line)) {
        isKept[idx] = false;
        isOpen = !/from "[^"]+";?|^import "[^"]+";?/.test(line);
      }
    });
    return {
      imports: lines.filter((_, idx) => !isKept[idx]).join(" "),
      body: lines.map((line, idx) => (isKept[idx] ? line : "")).join("\n"),
    };
  }

  #checkImports(sample: DocsSample, code: string) {
    for (const [, specifier = ""] of code.matchAll(
      /(?:from|import\() ?"((?:akanjs|@libs\/(?:shared|util))(?:\/[^"]+)?)"/g,
    )) {
      const isPublic = specifier.startsWith("akanjs")
        ? this.#publicPaths.has(specifier.replace(/^akanjs/, "."))
        : !!ts.resolveModuleName(specifier, path.join(sampleDir, "x.ts"), this.#options, this.#host).resolvedModule;
      if (!isPublic) this.#report(sample, 1, `no module "${specifier}"`);
    }
  }

  #headOf(sourceFile: ts.SourceFile) {
    const declared = new Set<string>();
    const used = new Set<string>();
    const visit = (node: ts.Node) => {
      node.forEachChild(visit);
      if (!ts.isIdentifier(node)) return;
      const parent = node.parent as ts.Node & { name?: ts.Node; right?: ts.Node };
      if (ts.isQualifiedName(parent) ? parent.right !== node : parent.name !== node) used.add(node.text);
      else if (ts.isShorthandPropertyAssignment(parent)) used.add(node.text);
      else if (
        !ts.isPropertyAccessExpression(parent) &&
        !ts.isPropertyAssignment(parent) &&
        !ts.isJsxAttribute(parent) &&
        !ts.isQualifiedName(parent) &&
        !ts.isMethodDeclaration(parent) &&
        !ts.isPropertyDeclaration(parent) &&
        !ts.isPropertySignature(parent)
      )
        declared.add(node.text);
    };
    visit(sourceFile);
    const missing = [...used].filter((name) => !declared.has(name));
    const head: string[] = [];
    if (missing.includes("field")) head.push('declare const field: import("akanjs/constant").FieldBuilder;');
    for (const name of missing) {
      const found = this.#facetExports.get(name);
      if (configTypes.includes(name)) head.push(`import type { ${name} } from "akanjs";`);
      else if (appNames.includes(name)) head.push(`declare const ${name}: any;`);
      else if (found) head.push(`import { ${found.isType ? "type " : ""}${name} } from "akanjs/${found.facet}";`);
    }
    return head.join(" ");
  }

  #readFacetExports() {
    const files = facets.map((facet) => path.join(repoRoot, "pkgs/akanjs", facet, "index.ts"));
    const program = ts.createProgram(files, this.#options, this.#host);
    const checker = program.getTypeChecker();
    const found = new Map<string, FacetExport>();
    files.forEach((file, idx) => {
      const sourceFile = program.getSourceFile(file);
      const symbol = sourceFile && checker.getSymbolAtLocation(sourceFile);
      for (const exported of symbol ? checker.getExportsOfModule(symbol) : []) {
        const target = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
        if (!found.has(exported.name))
          found.set(exported.name, { facet: facets[idx] ?? "", isType: !(target.flags & ts.SymbolFlags.Value) });
      }
    });
    return found;
  }

  #report(sample: DocsSample, line: number, message: string) {
    const title = sample.title ? ` [${sample.title}]` : "";
    this.#findings.push({ where: `${sample.file}:${sample.line}${title} line ${line}`, message });
  }

  static async run() {
    const all = await DocsSamples.read();
    const samples = all.filter(DocsSamples.isTypeScript);
    const { checked, findings } = new CheckDocsSamples().check(samples);
    for (const { sample, message } of await DocsSampleLayout.check(all))
      findings.push({
        where: sample ? `${sample.file}:${sample.line} [${sample.title}]` : "a sample's title",
        message,
      });
    for (const { where, message } of findings) console.info(`${where}\n    ${message}`);
    console.info(`\n${samples.length} samples · ${checked} typechecked · ${findings.length} finding(s)`);
    if (findings.length > 0) process.exit(1);
  }
}

if (import.meta.main) await CheckDocsSamples.run();
