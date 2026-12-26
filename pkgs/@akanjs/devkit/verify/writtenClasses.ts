import { forEachChild, parseSourceWithoutParents, ts } from "../util/typescript";

export interface WrittenClass {
  name: string;
  line: number;
  col: number;
}

const classAttribute = /^(?:class|className|\w+ClassName)$/;
const classHelper = /^(?:cn|clsx|twMerge|\w+Recipe)$/;

/** The class names a component file writes out in full where a class goes: an attribute, or an argument of `cn`. */
export class WrittenClasses {
  readonly #source: ts.SourceFile;
  readonly #found: WrittenClass[] = [];

  static of(file: string, text: string): WrittenClass[] {
    return new WrittenClasses(file, text).#read();
  }

  private constructor(file: string, text: string) {
    this.#source = parseSourceWithoutParents(file, text, ts.ScriptKind.TSX);
  }

  #read(): WrittenClass[] {
    const visit = (node: ts.Node) => {
      if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && classAttribute.test(node.name.text)) {
        if (node.initializer) this.#take(node.initializer);
      } else if (WrittenClasses.#isHelperCall(node)) this.#take(node);
      else forEachChild(node, visit);
    };
    visit(this.#source);
    return this.#found;
  }

  static #isHelperCall(node: ts.Node): node is ts.CallExpression {
    return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && classHelper.test(node.expression.text);
  }

  //? Only what evaluates to a class: a condition, another call's argument or a lookup key is some other string.
  #take(node: ts.Node) {
    if (ts.isStringLiteralLike(node)) return this.#add(node, node.text);
    if (ts.isTemplateExpression(node)) {
      this.#add(node, node.head.text.replace(/\S+$/, ""));
      node.templateSpans.forEach(({ expression, literal }, index) => {
        this.#take(expression);
        const text = literal.text.replace(/^\S+/, "");
        this.#add(literal, index === node.templateSpans.length - 1 ? text : text.replace(/\S+$/, ""));
      });
      return;
    }
    if (ts.isJsxExpression(node)) {
      if (node.expression) this.#take(node.expression);
    } else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node))
      this.#take(node.expression);
    else if (ts.isConditionalExpression(node)) {
      this.#take(node.whenTrue);
      this.#take(node.whenFalse);
    } else if (ts.isBinaryExpression(node)) this.#takeOperands(node);
    else if (ts.isArrayLiteralExpression(node)) for (const element of node.elements) this.#take(element);
    else if (WrittenClasses.#isHelperCall(node))
      for (const argument of node.arguments)
        if (ts.isObjectLiteralExpression(argument)) this.#takeKeys(argument);
        else this.#take(argument);
  }

  #takeOperands({ left, operatorToken, right }: ts.BinaryExpression) {
    const either =
      operatorToken.kind === ts.SyntaxKind.BarBarToken || operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken;
    if (either) this.#take(left);
    if (either || operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) this.#take(right);
  }

  #takeKeys(node: ts.ObjectLiteralExpression) {
    for (const { name } of node.properties) if (name && ts.isStringLiteralLike(name)) this.#add(name, name.text);
  }

  #add(node: ts.Node, text: string) {
    const { line, character } = this.#source.getLineAndCharacterOfPosition(node.getStart(this.#source));
    for (const name of text.split(/\s+/)) if (name) this.#found.push({ name, line: line + 1, col: character + 1 });
  }
}
