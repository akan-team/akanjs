import { ts } from "../util/typescript";

interface DevOnlyReading {
  /** Absent when the config does not name the key. */
  devOnly?: boolean;
  /** Source of the part that may name the key and is known only once the module runs. */
  unread?: string;
}

const unwrap = (expression: ts.Expression): ts.Expression =>
  ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression) || ts.isParenthesizedExpression(expression)
    ? unwrap(expression.expression)
    : expression;

/** Reads `devOnly` off a route's source, through the consts of the same file: the build evaluates no route module. */
export class DevOnlyConfig {
  readonly #sourceFile: ts.SourceFile;
  readonly #filePath: string;

  constructor(sourceFile: ts.SourceFile, filePath: string) {
    this.#sourceFile = sourceFile;
    this.#filePath = filePath;
  }

  isDevOnly(config: ts.Expression | undefined): boolean {
    const { devOnly = false, unread }: DevOnlyReading = config ? this.#read(config, []) : {};
    if (unread === undefined) return devOnly;
    throw new Error(
      `[route-convention] the build cannot tell whether ${this.#filePath} is dev-only: \`${unread.replace(/\s+/g, " ").slice(0, 80)}\` in its .config() may set devOnly, and the build reads it without evaluating the module — say it after that part, as in .config({ ...shared, devOnly: false })`,
    );
  }

  #read(expression: ts.Expression, within: string[]): DevOnlyReading {
    const config = unwrap(expression);
    if (ts.isObjectLiteralExpression(config)) return this.#readObject(config, within);
    const unread: DevOnlyReading = { unread: config.getText(this.#sourceFile) };
    if (ts.isIdentifier(config)) {
      const declared = within.includes(config.text) ? undefined : this.#constOf(config.text);
      return declared ? this.#read(declared, [...within, config.text]) : unread;
    }
    if (ts.isConditionalExpression(config)) {
      const [first = unread, ...others] = [config.whenTrue, config.whenFalse].map((each) => this.#read(each, within));
      return first.unread === undefined && others.every((other) => !other.unread && other.devOnly === first.devOnly)
        ? first
        : unread;
    }
    //? `...(flag && { cache: true })`, where either side names nothing the build looks for.
    if (ts.isBinaryExpression(config) && config.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const { devOnly, unread: part } = this.#read(config.right, within);
      if (devOnly === undefined && part === undefined) return {};
    }
    return unread;
  }

  #readObject(config: ts.ObjectLiteralExpression, within: string[]): DevOnlyReading {
    let reading: DevOnlyReading = {};
    for (const property of config.properties) {
      if (ts.isSpreadAssignment(property)) {
        const spread = this.#read(property.expression, within);
        if (spread.devOnly !== undefined || spread.unread !== undefined) reading = spread;
        continue;
      }
      const key = ts.isComputedPropertyName(property.name) ? property.name.expression : property.name;
      if (ts.isComputedPropertyName(property.name) && !ts.isStringLiteralLike(key))
        reading = { unread: property.name.getText(this.#sourceFile) };
      else if ((ts.isIdentifier(key) || ts.isStringLiteralLike(key)) && key.text === "devOnly")
        reading = { devOnly: this.#literalOf(property) };
    }
    return reading;
  }

  #literalOf(property: ts.ObjectLiteralElementLike): boolean {
    const value = ts.isPropertyAssignment(property) ? unwrap(property.initializer).kind : undefined;
    if (value === ts.SyntaxKind.TrueKeyword) return true;
    if (value === ts.SyntaxKind.FalseKeyword) return false;
    throw new Error(
      `[route-convention] devOnly must be a literal true or false in ${this.#filePath} — the build reads it without evaluating the module`,
    );
  }

  #constOf(name: string): ts.Expression | undefined {
    return this.#sourceFile.statements
      .filter(ts.isVariableStatement)
      .filter(({ declarationList }) => declarationList.flags & ts.NodeFlags.Const)
      .flatMap(({ declarationList }) => [...declarationList.declarations])
      .find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name)?.initializer;
  }
}
