import { lowerlize } from "akanjs/common";
import { forEachChild, ts } from "../util/typescript";
import { DocumentModels } from "./documentModels";
import { Expressions } from "./expressions";
import { ListFields } from "./listFields";
import type { QualityWarning, SourceFileInfo } from "./qualityScanner";
import { SingleValues } from "./singleValues";
import { getLine } from "./sourceDeclarations";

export interface ListEqual {
  warning: QualityWarning & { file: string };
  model: string;
}

interface Comparison {
  field: ts.PropertyAssignment;
  op: "eq" | "ne";
  /** What the file calls `q`. */
  helper: string;
  value: ts.Expression;
}

/** Names a filter that compares a whole list with one value: `q.eq()` then finds no row, and `q.ne()` every one. */
export class ListEqualScanner {
  static readonly rule = "akan.query.list-equal";
  readonly #lists: ListFields;

  /** `files` hold the constants of the models that the scanned ones ask. */
  constructor(files: SourceFileInfo[]) {
    this.#lists = new ListFields(files);
  }

  static reads(file: string) {
    return !!DocumentModels.moduleOf(file);
  }

  scan(files: SourceFileInfo[]): ListEqual[] {
    return files.filter(({ content }) => /\b(?:eq|ne)\b/.test(content)).flatMap((source) => this.#scanFile(source));
  }

  #scanFile({ file, sourceFile }: SourceFileInfo): ListEqual[] {
    const module = DocumentModels.moduleOf(file);
    if (!module || module.role === "constant") return [];
    const own = module.role === "document" ? module.name : null;
    return ListEqualScanner.#comparisonsIn(sourceFile).flatMap(({ field, op, helper, value }) => {
      const model = ListEqualScanner.#modelAsked(field) ?? own;
      const { name } = field;
      const path = ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : null;
      if (!model || !path || !this.#lists.isList(model, module.owner, path) || !SingleValues.isOne(value)) return [];
      const [key, given] = [name.getText(sourceFile), value.getText(sourceFile)];
      const held = `{ ${key}: ${helper}.has(${given}) }`;
      const isAlone = ts.isObjectLiteralExpression(field.parent) && field.parent.properties.length === 1;
      const kept = `${helper}.not(${held})`;
      const warning = {
        rule: ListEqualScanner.rule,
        scope: "query" as const,
        severity: "warning" as const,
        file,
        line: getLine(sourceFile, field),
        message: `${path} is a list, and ${helper}.${op}(${given}) compares the whole of it with one value, which matches ${op === "eq" ? "no row" : "every row"}`,
        fix: op === "eq" ? held : isAlone ? kept : `${helper}.all({ … }, ${kept})`,
      };
      return [{ warning, model }];
    });
  }

  /** Each comparison of a field, by `q` or with the operator as a key: `{ tags: { ne: "x" } }`. */
  static #comparisonsIn(sourceFile: ts.SourceFile) {
    const found: Comparison[] = [];
    const add = (field: ts.PropertyAssignment, op: string, helper: string, value?: ts.Expression) => {
      if (value && (op === "eq" || op === "ne")) found.push({ field, op, helper, value });
    };
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node)) {
        const given = Expressions.unwrap(node.initializer);
        if (ts.isObjectLiteralExpression(given))
          for (const one of given.properties)
            if (ts.isPropertyAssignment(one)) add(node, one.name.getText(sourceFile), "q", one.initializer);
        if (ts.isCallExpression(given) && ts.isPropertyAccessExpression(given.expression)) {
          const { name, expression } = given.expression;
          if (ts.isIdentifier(expression)) add(node, name.text, expression.text, given.arguments[0]);
        }
      }
      forEachChild(node, visit);
    };
    visit(sourceFile);
    return found;
  }

  /** The model whose facade the filter is given to, as in `this.Order.updateMany({ … })`. */
  static #modelAsked(field: ts.Node): string | null {
    for (let at = field.parent; !ts.isSourceFile(at) && !ts.isFunctionLike(at); at = at.parent) {
      if (!ts.isCallExpression(at) || !ts.isPropertyAccessExpression(at.expression)) continue;
      const asked = at.expression.expression;
      if (ts.isPropertyAccessExpression(asked) && /^[A-Z]/.test(asked.name.text)) return lowerlize(asked.name.text);
    }
    return null;
  }
}
