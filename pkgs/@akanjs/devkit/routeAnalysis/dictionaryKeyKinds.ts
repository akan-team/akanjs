import type { DictionaryTextKind } from "akanjs/client/dictionaryTextGroup";
import { ts } from "../util/typescript";
import { DictionaryTextKinds } from "./dictionaryTextKinds";

export interface DictionaryKeyKindsRead {
  //? `user#error`, `user#desc`: the error texts and descriptions of a module the file writes a key of.
  groups: string[];
  //? A key with such an end whose module the file does not write: it can be any module's.
  ofAnyModule: DictionaryTextKind[];
}

type TextUse = "shown" | "translated" | "awaited" | "tested";

const { named } = DictionaryTextKinds;
const equality = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);
const oneName = /^[A-Za-z_$][\w$]*$/;

//* Which of a file's strings can name an error text or a description, neither of which a route loads otherwise. A
//* string is a key, the start of one (`"user.error."`) or, `*` standing for what is computed, a template of one.
export class DictionaryKeyKinds {
  readonly #isTranslator: (node: ts.Expression) => boolean;
  readonly #groups = new Set<string>();
  readonly #handedGroups = new Set<string>();
  readonly #ofAny = new Set<DictionaryTextKind>();
  readonly #handedOfAny = new Set<DictionaryTextKind>();
  readonly #computed: string[][] = [];
  readonly #tails = new Set<string>();

  constructor(isTranslator: (node: ts.Expression) => boolean) {
    this.#isTranslator = isTranslator;
  }

  add(pattern: string, node?: ts.Node) {
    const use = node ? this.#useOf(node) : "shown";
    if (use === "awaited" || use === "tested" || /\s/.test(pattern)) return;
    const parts = pattern.split(".");
    const [module = "", section] = parts;
    this.#collectTail(parts);
    if (section === "signal") return;
    const kinds: DictionaryTextKind[] = [];
    if (section === "error") kinds.push("error");
    else if (parts.length > 1 && parts.at(-1) === "desc" && (parts.length > 2 || !oneName.test(module)))
      kinds.push("desc");
    if (!oneName.test(module) && parts.slice(2, -1).includes("error")) kinds.push("error");
    for (const kind of kinds) this.#addKind(module, kind, use === "shown");
    if (oneName.test(module) && pattern.includes("*")) this.#computed.push(parts);
  }

  //? A type such as `memo.${string}` lets any key of the module in, its errors and descriptions too.
  addAnyKeyOf(module: string) {
    for (const kind of DictionaryTextKinds.all) this.#addKind(module, kind, false);
  }

  #addKind(module: string, kind: DictionaryTextKind, isHanded: boolean) {
    if (oneName.test(module)) {
      this.#groups.add(named(module, kind));
      if (isHanded) this.#handedGroups.add(named(module, kind));
      return;
    }
    this.#ofAny.add(kind);
    if (isHanded) this.#handedOfAny.add(kind);
  }

  //? The end of a key written apart from its start: `"desc"`, `"title.desc"`, `"error.notFound"`.
  #collectTail(parts: string[]) {
    const [first] = parts;
    if (parts.at(-1) === "desc") this.#tails.add(parts.length > 1 ? "x.desc" : "desc");
    if (first === "error") this.#tails.add(parts.length > 1 ? "error.x" : "error");
  }

  read(): DictionaryKeyKindsRead {
    const groups = new Set(this.#groups);
    for (const [module = "", section = "", ...rest] of this.#computed) {
      const isLastComputed = (rest.at(-1) ?? section).endsWith("*");
      const canEndInDesc = this.#tails.has("x.desc") || (rest.length > 0 && this.#tails.has("desc"));
      if (isLastComputed && canEndInDesc) groups.add(named(module, "desc"));
      const canBeError = this.#tails.has("error.x") || (rest.length > 0 && this.#tails.has("error"));
      if (section.startsWith("*") && canBeError) groups.add(named(module, "error"));
    }
    return { groups: [...groups].sort(), ofAnyModule: [...this.#ofAny].sort() };
  }

  //? What a server module hands to client UI: the keys it translates itself reach the browser as text.
  readHanded(): DictionaryKeyKindsRead {
    return { groups: [...this.#handedGroups].sort(), ofAnyModule: [...this.#handedOfAny].sort() };
  }

  #useOf(node: ts.Node): TextUse {
    let inner = node;
    let { parent } = node;
    while (
      parent &&
      (ts.isParenthesizedExpression(parent) ||
        ts.isAsExpression(parent) ||
        ts.isSatisfiesExpression(parent) ||
        ts.isNonNullExpression(parent) ||
        (ts.isConditionalExpression(parent) && parent.condition !== inner))
    ) {
      inner = parent;
      parent = parent.parent;
    }
    if (parent && DictionaryKeyKinds.#isTested(parent, inner)) return "tested";
    if (!parent || !(ts.isCallExpression(parent) || ts.isNewExpression(parent)) || parent.arguments?.[0] !== inner)
      return "shown";
    const callee = parent.expression;
    if (ts.isCallExpression(parent) && this.#isTranslator(callee)) return "translated";
    return DictionaryKeyKinds.#isAwaited(callee) ? "awaited" : "shown";
  }

  //? Compared with a key held elsewhere, or a table's property name, which `Object.keys` adds where it is followed.
  static #isTested(parent: ts.Node, node: ts.Node): boolean {
    if (ts.isBinaryExpression(parent)) return equality.has(parent.operatorToken.kind);
    if (ts.isPropertyAssignment(parent)) return parent.name === node;
    if (ts.isElementAccessExpression(parent)) return parent.argumentExpression === node;
    return ts.isCaseClause(parent) && parent.expression === node;
  }

  //? A toast (`msg.error(key)`) and a thrown `Err` are shown once their text is in, wherever it is loaded from.
  static #isAwaited(callee: ts.Expression): boolean {
    if (ts.isIdentifier(callee)) return callee.text === "Err";
    if (!ts.isPropertyAccessExpression(callee)) return false;
    return callee.name.text === "Err" || (ts.isIdentifier(callee.expression) && callee.expression.text === "msg");
  }
}
