import path from "node:path";
import type { BrowserVersions } from "@akanjs/devkit/frontendBuild/browserFloor";
import {
  createCompilerHost,
  createProgram,
  forEachChild,
  parseSource,
  ts,
} from "../../../pkgs/@akanjs/devkit/util/typescript";
import { type BuiltIn, iteratorHelpers, newerBuiltIns, newerSyntax } from "./newerBuiltIns";
import { TestedNames } from "./TestedNames";

export interface BuiltInUse {
  file: string;
  name: string;
  since: BrowserVersions;
  near: string;
  /** The text of the outermost function around it, for an allowlist entry to name it by what minifying keeps. */
  within: string;
}

const iteratorSource = /^(?:entries|keys|values|matchAll)$/;

/**
 * Unguarded uses, in built page files, of a built-in newer than the floor. TypeScript's inference tells what a value
 * is, so a `map` on an iterator is found and one on an array is not; on a value it cannot tell, only a name no other
 * object has counts. A use is guarded where a function around it tests the name first: `typeof x.any === "function"`,
 * `x.any?.()`, `"any" in x`, or an assignment that fills it in.
 */
export class BuiltInScan {
  static readonly #libs = ["lib.esnext.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts", "lib.dom.asynciterable.d.ts"];
  static readonly #near = 60;
  readonly #byName: ReadonlyMap<string, BuiltIn>;
  readonly #distinct: ReadonlyMap<string, BuiltIn>;
  readonly #members: ReadonlySet<string>;
  readonly #syntax: ReadonlyMap<string, BrowserVersions>;
  readonly #uses: BuiltInUse[] = [];
  readonly #tested = new TestedNames();
  readonly #checker: ts.TypeChecker;

  static isNewer(since: BrowserVersions, floor: BrowserVersions) {
    return since.chrome > floor.chrome || since.safari > floor.safari || since.firefox > floor.firefox;
  }

  static unguarded(texts: ReadonlyMap<string, string>, floor: BrowserVersions): BuiltInUse[] {
    return new BuiltInScan(texts, floor).#uses;
  }

  private constructor(texts: ReadonlyMap<string, string>, floor: BrowserVersions) {
    const rows = newerBuiltIns.filter(({ since }) => BuiltInScan.isNewer(since, floor));
    this.#byName = new Map(rows.map((row) => [row.name, row]));
    this.#distinct = new Map(rows.filter((row) => row.isDistinct).map((row) => [BuiltInScan.#memberOf(row.name), row]));
    this.#members = new Set(rows.map(({ name }) => BuiltInScan.#memberOf(name)));
    this.#syntax = new Map(Object.entries(newerSyntax).filter(([, since]) => BuiltInScan.isNewer(since, floor)));
    const program = BuiltInScan.#programOf(texts);
    this.#checker = program.getTypeChecker();
    for (const name of texts.keys()) {
      const source = program.getSourceFile(name);
      if (source) this.#visit(source);
    }
  }

  static #memberOf(name: string) {
    return name.slice(name.indexOf(".") + 1);
  }

  static #programOf(texts: ReadonlyMap<string, string>) {
    const options: ts.CompilerOptions = {
      allowJs: true,
      checkJs: false,
      noEmit: true,
      strict: false,
      skipLibCheck: true,
      types: [],
      lib: BuiltInScan.#libs,
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
    };
    const disk = createCompilerHost(options);
    const host: ts.CompilerHost = {
      ...disk,
      fileExists: (file) => texts.has(file) || disk.fileExists(file),
      readFile: (file) => texts.get(file) ?? disk.readFile(file),
      getSourceFile: (file, target) => {
        const text = texts.get(file);
        if (text === undefined) return disk.getSourceFile(file, target);
        return parseSource(file, text, ts.ScriptKind.JS);
      },
    };
    return createProgram([...texts.keys()], options, { host });
  }

  #visit(node: ts.Node) {
    if (ts.isPropertyAccessExpression(node)) this.#member(node);
    else if (ts.isIdentifier(node)) this.#global(node);
    else this.#syntaxOf(node);
    forEachChild(node, (child) => this.#visit(child));
  }

  #member(node: ts.PropertyAccessExpression) {
    const name = node.name.text;
    if (!this.#members.has(name)) return;
    const found = this.#builtInOf(node);
    if (!found) return;
    const { parent } = node;
    const isCalled =
      (ts.isCallExpression(parent) || ts.isNewExpression(parent)) &&
      parent.expression === node &&
      !(ts.isCallExpression(parent) && parent.questionDotToken);
    if (!isCalled && !(found.isRead && !TestedNames.isTest(node))) return;
    if (this.#tested.isTestedAround(node, name)) return;
    this.#report(node.name, found.name, found.since);
  }

  #builtInOf(node: ts.PropertyAccessExpression): BuiltIn | undefined {
    const name = node.name.text;
    const declarations = this.#checker.getSymbolAtLocation(node.name)?.declarations;
    if (declarations?.length) {
      const inLib = declarations.filter(BuiltInScan.#isLib);
      const found = inLib.map((at) => this.#byName.get(BuiltInScan.#nameOf(at, name))).find((builtIn) => !!builtIn);
      return found ?? (inLib.length ? this.#distinct.get(name) : undefined);
    }
    const { expression } = node;
    if (ts.isIdentifier(expression) && this.#byName.has(`${expression.text}.${name}`) && !this.#isLocal(expression))
      return this.#byName.get(`${expression.text}.${name}`);
    const isIterator =
      iteratorHelpers.includes(name) &&
      ts.isCallExpression(expression) &&
      ts.isPropertyAccessExpression(expression.expression) &&
      iteratorSource.test(expression.expression.name.text) &&
      this.#isUnknown(expression.expression) &&
      (!expression.arguments.length || expression.expression.name.text === "matchAll");
    return isIterator ? this.#byName.get(`Iterator.${name}`) : this.#distinct.get(name);
  }

  #isUnknown(node: ts.PropertyAccessExpression) {
    const declarations = this.#checker.getSymbolAtLocation(node.name)?.declarations;
    return !declarations?.length || declarations.some(BuiltInScan.#isLib);
  }

  #isLocal(node: ts.Identifier) {
    return !!this.#checker.getSymbolAtLocation(node)?.declarations?.some((at) => !BuiltInScan.#isLib(at));
  }

  static #isLib(declaration: ts.Declaration) {
    return /^lib\..+\.d\.ts$/.test(path.basename(declaration.getSourceFile().fileName));
  }

  //? A static member is declared on `XConstructor`, or in the type of the variable `X`; a global on the window as well.
  static #nameOf({ parent }: ts.Declaration, name: string) {
    const holder = ts.isVariableDeclarationList(parent) ? parent.parent.parent : parent;
    if (ts.isModuleBlock(holder)) return `${holder.parent.name.getText()}.${name}`;
    if (ts.isTypeLiteralNode(parent) && ts.isVariableDeclaration(parent.parent))
      return `${parent.parent.name.getText()}.${name}`;
    const owner = ts.isInterfaceDeclaration(parent) ? parent.name.text : "Window";
    if (/^Window(?:OrWorkerGlobalScope)?$/.test(owner)) return name;
    return `${owner.replace(/^Readonly(?=Map$|Set$)|Constructor$/g, "").replace("IteratorObject", "Iterator")}.${name}`;
  }

  #global(node: ts.Identifier) {
    const found = this.#byName.get(node.text);
    if (!found || !BuiltInScan.#isRead(node) || TestedNames.isTest(node) || this.#isLocal(node)) return;
    if (this.#tested.isTestedAround(node, node.text)) return;
    this.#report(node, found.name, found.since);
  }

  static #isRead(node: ts.Identifier) {
    const { parent } = node;
    if (ts.isPropertyAccessExpression(parent)) return parent.expression === node;
    if (ts.isPropertyAssignment(parent)) return parent.initializer === node;
    return !(
      ts.isMethodDeclaration(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isGetAccessor(parent) ||
      ts.isSetAccessor(parent) ||
      ts.isBindingElement(parent) ||
      ts.isImportSpecifier(parent) ||
      ts.isExportSpecifier(parent) ||
      ts.isLabeledStatement(parent) ||
      ts.isBreakOrContinueStatement(parent)
    );
  }

  #syntaxOf(node: ts.Node) {
    if (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.BlockScoped) >= ts.NodeFlags.Using)
      this.#reportSyntax(node, "using");
    else if (ts.isImportAttributes(node)) this.#reportSyntax(node, "import attributes");
    else if (ts.isRegularExpressionLiteral(node)) this.#pattern(node);
    else if (ts.isForOfStatement(node) && node.awaitModifier) {
      const type = this.#checker.typeToString(this.#checker.getTypeAtLocation(node.expression));
      if (type.startsWith("ReadableStream<")) this.#reportSyntax(node.expression, "for await over a ReadableStream");
    }
  }

  #pattern(node: ts.RegularExpressionLiteral) {
    const end = node.text.lastIndexOf("/");
    const body = node.text.slice(1, end);
    if (node.text.slice(end).includes("v")) this.#reportSyntax(node, "RegExp v flag");
    if (/(?<!\\)\(\?[ims]*(?:-[ims]+)?:/.test(body.replaceAll("(?:", ""))) this.#reportSyntax(node, "RegExp modifiers");
    const groups = [...body.matchAll(/\(\?<([^=!>][^>]*)>/g)].map(([, name]) => name);
    if (new Set(groups).size < groups.length) this.#reportSyntax(node, "RegExp duplicate named groups");
  }

  #reportSyntax(node: ts.Node, name: keyof typeof newerSyntax) {
    const since = this.#syntax.get(name);
    if (since) this.#report(node, name, since);
  }

  #report(node: ts.Node, name: string, since: BrowserVersions) {
    const source = node.getSourceFile();
    const { text, fileName } = source;
    const at = node.getStart(source);
    const near = text.slice(Math.max(0, at - BuiltInScan.#near), at + BuiltInScan.#near).replaceAll(/\s+/g, " ");
    this.#uses.push({ file: fileName, name, since, near, within: TestedNames.outermostOf(node).getText(source) });
  }
}
