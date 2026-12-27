import path from "node:path";
import { parseSource, ts } from "../../../pkgs/@akanjs/devkit/util/typescript";

const docsRoot = path.resolve(import.meta.dir, "../page/(docs)");

export interface NativeSlide {
  href: string;
  id: string;
  calls: string[];
  /** The slide's source, its prose among it. */
  text: string;
}

export interface NativeTableRows {
  href: string;
  ids: string[];
}

export class NativePages {
  readonly slides: NativeSlide[] = [];
  readonly tables: NativeTableRows[] = [];
  readonly texts: string[] = [];

  static async read(): Promise<NativePages> {
    const pages = new NativePages();
    const files = [...new Bun.Glob("**/*.tsx").scanSync({ cwd: docsRoot })].sort();
    for (const file of files) pages.add(file, await Bun.file(path.join(docsRoot, file)).text());
    return pages;
  }

  add(file: string, text: string) {
    this.texts.push(text);
    if (!text.includes("NativeFeature") && !text.includes("NativeTable")) return;
    const sourceFile = parseSource(file, text, ts.ScriptKind.TSX);
    const { slides, tables } = NativePages.in(sourceFile);
    const href = `/${file.replaceAll("\\", "/").replace(/\.tsx$/, "")}`;
    this.slides.push(...slides.map((slide) => ({ ...slide, href })));
    this.tables.push(...tables);
  }

  static in(sourceFile: ts.SourceFile): { slides: Omit<NativeSlide, "href">[]; tables: NativeTableRows[] } {
    const slides: Omit<NativeSlide, "href">[] = [];
    const tables: NativeTableRows[] = [];
    const visit = (node: ts.Node) => {
      node.forEachChild(visit);
      if (!ts.isJsxSelfClosingElement(node)) return;
      const tag = node.tagName.getText(sourceFile);
      const attr = (name: string) => NativePages.#attribute(node, name, sourceFile);
      if (tag === "NativeFeature")
        slides.push({
          id: NativePages.#stringOf(attr("id")) ?? "",
          calls: NativePages.#fieldOfRows(attr("calls"), "key", sourceFile),
          text: node.getText(sourceFile),
        });
      if (tag === "NativeTable")
        tables.push({
          href: NativePages.#stringOf(attr("href")) ?? "",
          ids: NativePages.#fieldOfRows(attr("items"), "id", sourceFile),
        });
    };
    visit(sourceFile);
    return { slides, tables };
  }

  static #attribute(node: ts.JsxSelfClosingElement, name: string, sourceFile: ts.SourceFile) {
    const found = node.attributes.properties.find(
      (prop): prop is ts.JsxAttribute => ts.isJsxAttribute(prop) && prop.name.getText(sourceFile) === name,
    );
    const value = found?.initializer;
    return value && ts.isJsxExpression(value) ? value.expression : value;
  }

  static #stringOf(node: ts.Node | undefined) {
    return node && ts.isStringLiteralLike(node) ? node.text : null;
  }

  static #fieldOfRows(node: ts.Node | undefined, field: string, sourceFile: ts.SourceFile) {
    if (!node || !ts.isArrayLiteralExpression(node)) return [];
    return node.elements.filter(ts.isObjectLiteralExpression).flatMap((row) => {
      const prop = row.properties.find((entry) => entry.name?.getText(sourceFile) === field);
      const text = prop && ts.isPropertyAssignment(prop) ? NativePages.#stringOf(prop.initializer) : null;
      return text ? [text] : [];
    });
  }
}
