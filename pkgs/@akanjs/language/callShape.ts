import type { AkanAst } from "./ast";
import type { TS, Ts } from "./typescript";

const argKinds = ["param", "body", "search", "room", "msg"] as const;

export interface ArgFact {
  kind: (typeof argKinds)[number];
  name: string;
  /** As declared, `[ID]` for a list; null for a type the declaration does not name. */
  type: string | null;
  optional: boolean;
}

/** The options that give a call its address. */
export interface RouteFact {
  options: Readonly<Record<string, string | false>>;
  /** Some options cannot be read here: a spread, a constant, or an object kept elsewhere. */
  partial: boolean;
}

/** What a caller has to know of an endpoint or a slice to call it. */
export interface CallShapeFact {
  args: ArgFact[];
  /** Null for a slice, which answers its own model. */
  returns: string | null;
  route: RouteFact;
  deprecated: boolean;
}

interface ShapeReaderBase {
  unwrap: (expression: TS.Expression) => TS.Expression;
}

const isArgKind = (method: string): method is ArgFact["kind"] => (argKinds as readonly string[]).includes(method);
const routeOptions = new Set(["name", "path", "prefix", "globalPrefix", "method"]);

export const createCallShapeReader = (ts: Ts, ast: AkanAst, { unwrap }: ShapeReaderBase) => {
  const typeOf = (expression: TS.Expression | undefined): string | null => {
    const value = expression && unwrap(expression);
    if (!value) return null;
    if (!ts.isArrayLiteralExpression(value)) return ast.expressionName(value);
    const item = typeOf(value.elements[0]);
    return item && `[${item}]`;
  };

  //? Options kept elsewhere or spread in may hold `nullable`, and one worked out may be true: such an argument is not
  //? said to be required.
  const isNullable = (option: TS.Expression | undefined) => {
    const object = option && unwrap(option);
    if (!object) return false;
    if (!ts.isObjectLiteralExpression(object)) return true;
    return object.properties.some(
      (property) =>
        ts.isSpreadAssignment(property) ||
        (ast.propertyName(property) === "nullable" &&
          !(ts.isPropertyAssignment(property) && property.initializer.kind === ts.SyntaxKind.FalseKeyword)),
    );
  };

  const argOf = (call: TS.CallExpression): ArgFact[] => {
    const kind = ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : "";
    const [name, type, option] = call.arguments;
    if (!isArgKind(kind) || !name || !ts.isStringLiteralLike(name)) return [];
    return [{ kind, name: name.text, type: typeOf(type), optional: kind === "search" || isNullable(option) }];
  };

  const routeOf = (root: TS.CallExpression | null): RouteFact => {
    const options: Record<string, string | false> = {};
    const [first, second] = (root?.arguments ?? []).map(unwrap);
    const object = [first, second].find((arg) => arg && ts.isObjectLiteralExpression(arg)) ?? second;
    if (!object || !ts.isObjectLiteralExpression(object)) return { options, partial: !!object };
    let partial = false;
    for (const property of object.properties) {
      const name = ast.propertyName(property);
      if (name && !routeOptions.has(name)) continue;
      const value = ts.isPropertyAssignment(property) ? unwrap(property.initializer) : null;
      if (name && value && ts.isStringLiteralLike(value)) options[name] = value.text;
      else if (name && value?.kind === ts.SyntaxKind.FalseKeyword) options[name] = false;
      else partial = true;
    }
    return { options, partial };
  };

  return (source: TS.SourceFile, property: TS.PropertyAssignment, root: TS.CallExpression | null): CallShapeFact => {
    const args: ArgFact[] = [];
    let call = unwrap(property.initializer);
    while (call !== root && ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression)) {
      args.unshift(...argOf(call));
      call = unwrap(call.expression.expression);
    }
    return {
      args,
      returns: typeOf(root?.arguments[0]),
      route: routeOf(root),
      deprecated: source.text.slice(property.getFullStart(), property.getStart(source)).includes("@deprecated"),
    };
  };
};
