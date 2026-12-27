import path from "node:path";
import { parseSource, ts } from "../../../pkgs/@akanjs/devkit/util/typescript";

export { ts };

export const appRoot = path.resolve(import.meta.dir, "..");
export const repoRoot = path.resolve(appRoot, "../..");

export interface DocsSample {
  file: string;
  line: number;
  title: string;
  language: string;
  code: string;
  isCell?: boolean;
}

const markdownGlobs = [
  "README.md",
  "README.ko.md",
  "pkgs/akanjs/README.md",
  "pkgs/@akanjs/*/README.md",
  "pkgs/@akanjs/devkit/guidelines/**/*.md",
  "pkgs/@akanjs/devkit/codeAgent/skills/**/*.md",
];
const signatureLists = new Set(["pkgs/@akanjs/devkit/guidelines/akanApi/akanApi.instruction.md"]);
const sampleTags = new Set(["Code.Snippet", "NativeFeature"]);
const scriptLanguages = new Set(["", "ts", "tsx", "typescript"]);
const otherFile = /\.(css|ya?ml|json|md|sh|toml|html|swift|kt|xml|conf|env|txt)$/;
const shellLine = /^\s*(akan |bunx? |npm |curl |git |\$ |docker |kubectl |brew )/;

export class DocsSamples {
  static async read(): Promise<DocsSample[]> {
    const [pages, markdown] = await Promise.all([DocsSamples.readPages(), DocsSamples.readMarkdown()]);
    return [...pages, ...markdown];
  }

  static async readPages(): Promise<DocsSample[]> {
    const samples: DocsSample[] = [];
    for await (const file of new Bun.Glob("page/(docs)/**/*.tsx").scan({ cwd: appRoot }))
      samples.push(...DocsSamples.inPage(file, await Bun.file(path.join(appRoot, file)).text()));
    return samples.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  }

  static async readMarkdown(): Promise<DocsSample[]> {
    const files = new Set<string>();
    for (const glob of markdownGlobs)
      for await (const file of new Bun.Glob(glob).scan({ cwd: repoRoot }))
        if (!file.includes("node_modules") && !signatureLists.has(file)) files.add(file);
    const samples = await Promise.all(
      [...files]
        .sort()
        .map(async (file) => DocsSamples.inMarkdown(file, await Bun.file(path.join(repoRoot, file)).text())),
    );
    return samples.flat();
  }

  static inPage(file: string, text: string): DocsSample[] {
    const sourceFile = parseSource(file, text, ts.ScriptKind.TSX);
    const consts = new Map<string, ts.Expression>();
    const collect = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer)
        if (!consts.has(node.name.text)) consts.set(node.name.text, node.initializer);
      node.forEachChild(collect);
    };
    collect(sourceFile);

    const samples: DocsSample[] = [];
    const lineOf = (node: ts.Node) => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    const visit = (node: ts.Node) => {
      node.forEachChild(visit);
      if (ts.isJsxSelfClosingElement(node) && sampleTags.has(node.tagName.getText(sourceFile))) {
        const attr = (name: string) => {
          const found = node.attributes.properties.find(
            (prop): prop is ts.JsxAttribute => ts.isJsxAttribute(prop) && prop.name.getText(sourceFile) === name,
          );
          return DocsSamples.#textOf(found?.initializer, consts);
        };
        const code = attr("code");
        if (code)
          samples.push({
            file,
            line: lineOf(node),
            title: attr("title") ?? "",
            language: attr("language") ?? "",
            code,
          });
        return;
      }
      if (!ts.isPropertyAssignment(node) || !["code", "example"].includes(node.name.getText(sourceFile))) return;
      const row = node.parent;
      const title = ["codeTitle", "name", "title"]
        .map((key) => row.properties.find((prop) => prop.name?.getText(sourceFile) === key))
        .find((prop): prop is ts.PropertyAssignment => !!prop && ts.isPropertyAssignment(prop));
      const code = DocsSamples.#textOf(node.initializer, consts);
      const name = DocsSamples.#textOf(title?.initializer, consts) ?? "";
      if (code) samples.push({ file, line: lineOf(node), title: name, language: "", code, isCell: true });
    };
    visit(sourceFile);
    return samples;
  }

  static inMarkdown(file: string, text: string): DocsSample[] {
    const samples: DocsSample[] = [];
    let open: { line: number; language: string; code: string[] } | null = null;
    text.split("\n").forEach((line, idx) => {
      const fence = line.match(/^\s*```(\w*)/);
      if (!fence) open?.code.push(line);
      else if (open) {
        for (const part of DocsSamples.#filesIn(open.code))
          samples.push({
            file,
            line: open.line + part.start + 1,
            title: part.title,
            language: open.language || "text",
            code: part.code.join("\n"),
          });
        open = null;
      } else open = { line: idx + 1, language: fence[1], code: [] };
    });
    return samples;
  }

  static isTypeScript(sample: DocsSample) {
    return scriptLanguages.has(sample.language) && !otherFile.test(sample.title) && !shellLine.test(sample.code);
  }

  //? `[!code --]` marks a line the sample takes away, `[!code --:3]` three of them; the other marks only colour a line.
  static shownCode(code: string) {
    const lines: string[] = [];
    let dropped = 0;
    for (const line of code.split("\n")) {
      const removal = line.match(/\[!code --(?::(\d+))?\]/);
      if (removal) dropped = Math.max(dropped, Number(removal[1] || 1));
      if (dropped > 0) {
        dropped--;
        lines.push("");
        continue;
      }
      lines.push(line.replace(/ *(\{\/\*|\/\*|\/\/)\s*\[!code [^\]]*\]\s*(\*\/\}|\*\/)?/g, ""));
    }
    return lines.join("\n");
  }

  //? A recipe shows the files of one change in a single block, each under a comment such as `// 2. <model>.service.ts`.
  static #filesIn(lines: string[]) {
    const parts: { title: string; start: number; code: string[] }[] = [{ title: "", start: 0, code: [] }];
    lines.forEach((line, idx) => {
      const heading = line.match(/^\/\/ \d+\. (.*)$/);
      if (heading) parts.push({ title: heading[1]?.match(/\S+\.tsx?\b/)?.[0] ?? "", start: idx, code: [] });
      parts.at(-1)?.code.push(line);
    });
    return parts.filter(({ code }) => code.some((line) => line.trim()));
  }

  static #textOf(node: ts.Node | undefined, consts: Map<string, ts.Expression>): string | null {
    if (!node) return null;
    const read = (child: ts.Node | undefined) => DocsSamples.#textOf(child, consts);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isJsxExpression(node))
      return read(node.expression);
    if (ts.isIdentifier(node)) {
      const value = consts.get(node.text);
      return value && !ts.isIdentifier(value) ? read(value) : null;
    }
    if (ts.isTemplateExpression(node))
      return node.templateSpans.reduce(
        (text, span) => `${text}${read(span.expression) ?? "X"}${span.literal.text}`,
        node.head.text,
      );
    if (ts.isCallExpression(node) && node.expression.getText().endsWith(".trans")) {
      const texts = node.arguments.find(ts.isObjectLiteralExpression);
      if (!texts) return null;
      const en = texts.properties.find((prop) => prop.name?.getText() === "en");
      return en && ts.isPropertyAssignment(en) ? read(en.initializer) : null;
    }
    return null;
  }
}
