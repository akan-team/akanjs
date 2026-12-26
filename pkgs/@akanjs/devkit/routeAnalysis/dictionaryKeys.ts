import type { DictionaryTextKind } from "akanjs/client/dictionaryTextGroup";
import { type ModuleStatement, statementsIn } from "../transforms/moduleRecord";
import { forEachChild, parseSource, ts } from "../util/typescript";
import type { DictionaryStaticKeys } from "./dictionaryConstantKeys";
import { DictionaryKeyKinds } from "./dictionaryKeyKinds";
import { DictionaryKeyValues } from "./dictionaryKeyValues";
import { RuntimeLexicalScope } from "./runtimeLexicalScope";
import { climbCasts, uncast } from "./runtimeSyntax";
import { TranslatorBindings } from "./translatorBindings";
import { type TranslatorPass, TranslatorPasses, type TranslatorTakers } from "./translatorPasses";

export type { DictionaryStaticKeys } from "./dictionaryConstantKeys";

export interface DictionaryKeyUnread {
  line: number;
  why: string;
}

export interface DictionaryKeyRead {
  //? The first segment of every string the file holds, and every string that is one name: a superset of its groups.
  names: string[];
  //? PascalCase names, which a constant table turns into the groups of the enums, scalars and models they name.
  classNames: string[];
  //? One-name strings handed to a component as a prop (`modelName="memo"`): what a server module tells client UI.
  propNames: string[];
  api: boolean;
  //? The kinds of text (errors, descriptions) it can show of whichever module, on top of those in `names`.
  anyKinds: DictionaryTextKind[];
  propKinds: DictionaryTextKind[];
  unread: DictionaryKeyUnread[];
  //? The functions of other files it hands its translator to, whose keys are read there if they take it as one.
  passed: TranslatorPass[];
  takers: TranslatorTakers;
  //? Whether anything in the file can put a text on the screen: a translator, a component, a message, an error. Without
  //? one its `names` are strings that happen to be spelled as a module, such as a route's or a storage key's.
  shows: boolean;
  //? A framework surface that shows the texts of whichever module its data names, not of the modules a page loads.
  anyModule: string | null;
}

const leadName = /^([A-Za-z_$][\w$]*)(?:\.|$)/;
const className = /^[A-Z][A-Za-z0-9]*$/;
const apiKey = /\.signal\.[^.\s]*\.(?:desc|arg)\b/;
const anyModuleSurface = /\b(?:Signal|Constant)\b/;
const frameworkUi = /^akanjs\/ui(?:\/(Signal|Constant)(?:\/|$)|$)/;
const oneName = /^[A-Za-z_$][\w$]*$/;
const errorKey = /^[A-Za-z_$][\w$]*\.error\./;
const tellers = new Set(["msg", "Err", "createElement"]);
//? `Data.Dashboard` labels its columns `summary.<column>` unless it is handed another `summaryRefName`.
const impliedNames = new Map([["Dashboard", "summary"]]);
const memberCalls = new Set(["field", "enum", "trans"]);
const translatorChain = new Set(["_", "rich"]);

//* Which dictionary groups a client file can show: the keys it hands `l`, `l._`, `l.rich` or `translate` must come from
//* strings the file writes (a literal, a template with a literal group, a table, a typed union) or a constant's static.
export class DictionaryKeys {
  readonly #sourceFile: ts.SourceFile;
  readonly #scope = new RuntimeLexicalScope();
  readonly #translators = new Set(["l"]);
  readonly #bindings: TranslatorBindings;
  readonly #passes: TranslatorPasses;
  readonly #values: DictionaryKeyValues;
  readonly #names = new Set<string>();
  readonly #classNames = new Set<string>();
  readonly #propNames = new Set<string>();
  readonly #kinds = new DictionaryKeyKinds((node) => this.#isTranslator(uncast(node)));
  readonly #unread: DictionaryKeyUnread[] = [];
  #isKept = false;
  #shows = false;
  #api = false;
  #anyModule: string | null = null;

  private constructor(sourceFile: ts.SourceFile, staticKeys: DictionaryStaticKeys | undefined) {
    this.#sourceFile = sourceFile;
    this.#bindings = new TranslatorBindings(sourceFile, this.#scope, this.#translators);
    this.#passes = new TranslatorPasses(sourceFile, this.#scope, (name) => this.#isTranslator(name));
    const reader = {
      addText: (written: string) => this.#addText(written, written),
      addHead: (start: string) => this.#addHead(start),
      isTranslated: (call: ts.CallExpression) => this.#isTranslated(call),
    };
    this.#values = new DictionaryKeyValues(sourceFile, this.#scope, reader, staticKeys);
  }

  static read(text: string, fileName: string, staticKeys?: DictionaryStaticKeys): DictionaryKeyRead {
    const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sourceFile = parseSource(fileName, text, kind);
    return new DictionaryKeys(sourceFile, staticKeys).#read();
  }

  #read(): DictionaryKeyRead {
    this.#collectAliases(this.#sourceFile);
    this.#isKept = TranslatorPasses.isKeptIn(this.#sourceFile, (node) => this.#isTranslator(node));
    for (const statement of statementsIn(this.#sourceFile)) this.#readStatement(statement);
    this.#visit(this.#sourceFile);
    const kinds = this.#kinds.read();
    const handed = this.#kinds.readHanded();
    return {
      names: [...this.#names, ...kinds.groups].sort(),
      classNames: [...this.#classNames].sort(),
      propNames: [...this.#propNames, ...handed.groups].sort(),
      api: this.#api,
      anyKinds: kinds.ofAnyModule,
      propKinds: handed.ofAnyModule,
      unread: this.#unread,
      passed: this.#passes.passed,
      takers: this.#passes.takers(),
      shows: this.#shows || this.#unread.length > 0,
      anyModule: this.#anyModule,
    };
  }

  #collectAliases(node: ts.Node) {
    if (ts.isBindingElement(node) && node.propertyName && ts.isIdentifier(node.name)) {
      const property = node.propertyName;
      if (ts.isIdentifier(property) && property.text === "l") this.#translators.add(node.name.text);
    }
    forEachChild(node, (child) => this.#collectAliases(child));
  }

  #visit(node: ts.Node) {
    if (ts.isExpression(node) && this.#isTranslator(node) && this.#isReference(node)) {
      this.#shows = true;
      this.#checkTranslatorUse(node);
    }
    if (DictionaryKeys.#canShow(node)) this.#shows = true;
    if (ts.isStringLiteralLike(node)) this.#addText(node.text, node.text, node);
    else if (ts.isTemplateExpression(node))
      this.#addText(
        node.head.text,
        [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join("*"),
        node,
      );
    else if (ts.isTemplateLiteralTypeNode(node))
      this.#addText(node.head.text, [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join("*"));
    else if (ts.isIdentifier(node) && className.test(node.text)) this.#classNames.add(node.text);
    else if (ts.isCallExpression(node)) this.#readCall(node);
    else if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer)) {
      if (oneName.test(node.initializer.text)) this.#propNames.add(node.initializer.text);
    }
    const implied = ts.isPropertyAccessExpression(node) ? impliedNames.get(node.name.text) : undefined;
    if (implied) {
      this.#names.add(implied);
      this.#propNames.add(implied);
    }
    forEachChild(node, (child) => this.#visit(child));
  }

  //? A component of another file may show the texts of whatever module a prop names.
  static #canShow(node: ts.Node): boolean {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
      return !ts.isIdentifier(node.tagName) || className.test(node.tagName.text);
    if (!ts.isIdentifier(node) || !tellers.has(node.text)) return false;
    const { parent } = node;
    return !ts.isPropertyAccessExpression(parent) || parent.expression.getText() !== "document";
  }

  #addText(lead: string, pattern: string, node?: ts.Node) {
    const name = lead.match(leadName)?.[1];
    if (errorKey.test(pattern)) this.#shows = true;
    if (name) this.#names.add(name);
    this.#kinds.add(pattern, node);
    if (apiKey.test(pattern)) this.#api = true;
  }

  #addHead(head: string) {
    const [module = "", ...rest] = head.split(".");
    this.#names.add(module);
    if (rest.join(".") === "") this.#kinds.addAnyKeyOf(module);
    else this.#kinds.add(`${head}*`);
  }

  #readStatement({ kind, isType, specifier, names, namespace }: ModuleStatement) {
    if (isType) return;
    if (kind === "import" && frameworkUi.test(specifier)) this.#shows = true;
    const named = names?.filter((name) => !name.isType).map(({ imported }) => imported);
    this.#readFramework(specifier, named ?? (namespace ? [this.#sourceFile.text] : []));
  }

  #readFramework(specifier: string, mentions: readonly string[]) {
    const [matched, surface] = specifier.match(frameworkUi) ?? [];
    const shown = surface ?? mentions.flatMap((mention) => mention.match(anyModuleSurface) ?? [])[0];
    if (!matched || !shown) return;
    this.#shows = true;
    this.#anyModule ??= `${shown} from ${specifier} shows the texts of any module its data names`;
  }

  #readCall(call: ts.CallExpression) {
    const [first] = call.arguments;
    if (call.expression.kind === ts.SyntaxKind.ImportKeyword && first && ts.isStringLiteralLike(first))
      this.#readFramework(first.text, [this.#sourceFile.text]);
    const key = this.#keyOf(call);
    if (key) this.#shows = true;
    if (!key || this.#values.isWritten(key)) return;
    this.#fail(key, this.#whyOf(uncast(key)));
  }

  #isReference(node: ts.Expression): boolean {
    const { parent } = node;
    if (ts.isShorthandPropertyAssignment(parent)) return true;
    if ((parent as { name?: ts.Node }).name === node) return false;
    if (ts.isBindingElement(parent) || ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent))
      return parent.propertyName !== node;
    return !ts.isTypeQueryNode(parent) && !ts.isQualifiedName(parent);
  }

  #checkTranslatorUse(node: ts.Expression) {
    const { current, parent } = climbCasts(node);
    if (ts.isCallExpression(parent) && parent.expression === current) return;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === current) {
      //? `l.trans` picks among the texts it is given and reads no key, called here or handed on.
      if (translatorChain.has(parent.name.text) || parent.name.text === "trans") return;
      const access = climbCasts(parent);
      if (
        memberCalls.has(parent.name.text) &&
        ts.isCallExpression(access.parent) &&
        access.parent.expression === access.current
      )
        return;
    }
    if (this.#passes.follows(node)) return;
    this.#fail(
      node,
      ts.isCallExpression(parent)
        ? "passes the translator on to a function not seen to take it as `l`"
        : "is used other than as a call, which no key can be read from",
    );
  }

  #isTranslator(node: ts.Expression): boolean {
    if (ts.isIdentifier(node)) return this.#translators.has(node.text) && !this.#bindings.isOther(node);
    if (!ts.isPropertyAccessExpression(node)) return false;
    const name = node.name.text;
    if (name === "l" || (this.#isKept && name === TranslatorPasses.kept)) return true;
    return (name === "_" || name === "rich") && this.#isTranslator(uncast(node.expression));
  }

  #isTranslated(call: ts.CallExpression): boolean {
    const callee = uncast(call.expression);
    if (this.#isTranslator(callee)) return true;
    if (!ts.isPropertyAccessExpression(callee) || !memberCalls.has(callee.name.text)) return false;
    return this.#isTranslator(uncast(callee.expression));
  }

  #keyOf(call: ts.CallExpression): ts.Expression | undefined {
    const callee = uncast(call.expression);
    if (this.#isTranslator(callee)) return call.arguments[0];
    const name = ts.isIdentifier(callee)
      ? callee.text
      : ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : null;
    if (name === "translate" || name === "translateByLocale")
      return call.arguments.length > 1 ? call.arguments[1] : undefined;
    return undefined;
  }

  #fail(node: ts.Node, why: string) {
    const { line } = this.#sourceFile.getLineAndCharacterOfPosition(node.getStart(this.#sourceFile));
    const text = node.getText(this.#sourceFile).replace(/\s+/g, " ");
    this.#unread.push({ line: line + 1, why: `${text.length > 60 ? `${text.slice(0, 57)}...` : text} ${why}` });
  }

  #whyOf(node: ts.Expression): string {
    if (ts.isCallExpression(node)) return "is a call's result";
    if (ts.isIdentifier(node)) {
      const declared = this.#scope.resolve(node)?.parent;
      if (!declared) return "is not declared in this file";
      if (ts.isImportSpecifier(declared) || ts.isImportClause(declared) || ts.isNamespaceImport(declared))
        return "is imported from another file";
      if (ts.isParameter(DictionaryKeyValues.rootOf(declared))) return "is a parameter or prop whose type names no key";
      return "is a variable this file does not hold as a written key";
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      return "is read from data at run time";
    return "is built from data at run time";
  }
}
