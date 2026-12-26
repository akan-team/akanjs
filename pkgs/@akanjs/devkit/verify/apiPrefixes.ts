import { createAst, createFactReader } from "@akanjs/language";
import { normalizeRoutePrefix } from "akanjs/base";
import { parseSource, ts } from "../util/typescript";

const ast = createAst(ts);
const { unwrap } = createFactReader(ts, ast);

/** The prefixes an `akan.config.ts` writes down, which each build of the app takes along; null for one it works out. */
export class ApiPrefixes {
  readonly prefix: string | null;
  readonly websocketPrefix: string | null;
  readonly line: number;

  constructor(text: string) {
    const source = parseSource("akan.config.ts", text);
    const config = ApiPrefixes.#configIn(source);
    const written = config && ApiPrefixes.#propertyOf(config, "api");
    const isHidden = !config || (!written && config.properties.some(ts.isSpreadAssignment));
    const api = written && ts.isPropertyAssignment(written) ? unwrap(written.initializer) : null;
    const literalOf = (name: string, fallback: string) => {
      if (!written) return isHidden ? null : fallback;
      return api && ts.isObjectLiteralExpression(api) ? ApiPrefixes.#literalOf(api, name, fallback) : null;
    };
    this.prefix = literalOf("prefix", "/api");
    this.websocketPrefix = literalOf("websocketPrefix", "/ws");
    this.line = written ? source.getLineAndCharacterOfPosition(written.getStart(source)).line + 1 : 1;
  }

  /** What an older build meets; null where every address stayed. A new API prefix takes the sockets along. */
  problemSince(was: ApiPrefixes): { problem: string; option: string } | null {
    if (was.prefix === null || this.prefix === null) return null;
    if (was.prefix !== this.prefix)
      return { problem: `call the server under ${was.prefix}, which is ${this.prefix} now`, option: "api.prefix" };
    if (was.websocketPrefix === null || this.websocketPrefix === null || was.websocketPrefix === this.websocketPrefix)
      return null;
    const [before, now] = [was, this].map(({ prefix, websocketPrefix }) => `${prefix}${websocketPrefix}`);
    return { problem: `open their socket at ${before}, which is ${now} now`, option: "api.websocketPrefix" };
  }

  static #propertyOf(object: ts.ObjectLiteralExpression, name: string) {
    return object.properties.find((property) => ast.propertyName(property) === name);
  }

  static #literalOf(api: ts.ObjectLiteralExpression, name: string, fallback: string): string | null {
    const property = ApiPrefixes.#propertyOf(api, name);
    if (!property) return api.properties.some(ts.isSpreadAssignment) ? null : fallback;
    const value = ts.isPropertyAssignment(property) ? unwrap(property.initializer) : null;
    return value && ts.isStringLiteralLike(value) ? (normalizeRoutePrefix(value.text) ?? fallback) : null;
  }

  static #configIn(source: ts.SourceFile): ts.ObjectLiteralExpression | null {
    const exported = source.statements.find(ts.isExportAssignment)?.expression;
    const value = exported && unwrap(exported);
    const declared =
      value && ts.isIdentifier(value)
        ? source.statements
            .filter(ts.isVariableStatement)
            .flatMap(({ declarationList }) => [...declarationList.declarations])
            .find(({ name }) => ts.isIdentifier(name) && name.text === value.text)?.initializer
        : value;
    const config = declared && unwrap(declared);
    if (!config) return null;
    return ts.isObjectLiteralExpression(config) ? config : ast.firstObjectReturnedByArrow(config);
  }
}
