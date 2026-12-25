import { getModifiers, parseSource, ts } from "../util/typescript";
import { type ImportedName, ModuleNames } from "./moduleNames";
import { ObjectModule } from "./objectModule";
import { StartReader, type StartRun, type StartUse } from "./startReader";

/** A declared name: what it does once drawn or called, the members it holds and the name it only stands for. */
interface StartUnit {
  run: StartRun;
  members: Map<string, StartUnit>;
  alias: StartUse | null;
}

export type StartReached =
  | { kind: "run"; run: StartRun }
  | { kind: "import"; from: ImportedName; path: string[] }
  /** The file does not name it: one of its `export *` targets may. */
  | { kind: "stars"; specifiers: readonly string[]; name: string; path: string[] };

const nothing: StartRun = { uses: [], opens: [] };
//? What `lazy` and `LazyCode` give a page to fetch a part's code with, ahead of drawing it.
const fetchesItself = new Set(["preload", "read"]);

/** What each name of a module does as it starts, with what is under a condition left out (`StartReader`). */
export class StartReach {
  readonly #names = new ModuleNames();
  readonly #units = new Map<string, StartUnit>();
  /** What the module does as it is evaluated. */
  readonly evaluated: StartRun = { uses: [], opens: [] };

  static read(source: string, file: string): StartReach {
    const reach = new StartReach();
    for (const statement of parseSource(file, source, ObjectModule.scriptKindOf(file)).statements)
      reach.#collect(statement);
    return reach;
  }

  get exports(): string[] {
    return [...this.#names.exported.keys(), ...this.#names.reexports.keys()];
  }

  /** What an importer comes to that draws or calls this export. */
  exported(name: string, path: string[]): StartReached {
    const reexport = this.#names.reexports.get(name);
    if (reexport) return { kind: "import", from: reexport, path };
    const local = this.#names.exported.get(name);
    if (local === undefined) return { kind: "stars", specifiers: this.#names.stars, name, path };
    return this.named({ name: local, path });
  }

  /** What a name in the file comes to. */
  named({ name, path }: StartUse, seen = new Set<string>()): StartReached {
    const from = this.#names.imports.get(name);
    if (from) return { kind: "import", from, path };
    let unit = this.#units.get(name);
    for (const [depth, member] of path.entries()) {
      if (!unit || unit.alias) break;
      const held = unit.members.get(member);
      if (!held) return { kind: "run", run: fetchesItself.has(member) ? unit.run : nothing };
      if (held.alias) return this.#alias(held.alias, path.slice(depth + 1), seen);
      unit = held;
    }
    if (!unit) return { kind: "run", run: nothing };
    return unit.alias ? this.#alias(unit.alias, path, seen) : { kind: "run", run: unit.run };
  }

  #alias({ name, path }: StartUse, rest: string[], seen: Set<string>): StartReached {
    const key = [name, ...path, ...rest].join(".");
    if (seen.has(key)) return { kind: "run", run: nothing };
    return this.named({ name, path: [...path, ...rest] }, seen.add(key));
  }

  #collect(statement: ts.Statement): void {
    if (ts.isImportDeclaration(statement)) this.#names.readImport(statement);
    else if (ts.isExportDeclaration(statement)) this.#names.readExportList(statement);
    else if (ts.isExportAssignment(statement)) this.#declare("default", StartReach.#unitOf(statement.expression), true);
    else if (ts.isVariableStatement(statement)) this.#collectVariables(statement);
    else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      const isDefault = StartReach.#has(statement, ts.SyntaxKind.DefaultKeyword);
      const name = statement.name?.text ?? "default";
      const unit = ts.isClassDeclaration(statement)
        ? StartReach.#classUnit(statement)
        : StartReach.#unit(StartReader.body(statement));
      this.#declare(name, unit, !isDefault && StartReach.#has(statement, ts.SyntaxKind.ExportKeyword));
      if (isDefault) this.#names.exported.set("default", name);
    } else if (ts.isExpressionStatement(statement)) this.#collectExpression(statement.expression);
  }

  #declare(name: string, unit: StartUnit, isExported: boolean): void {
    this.#units.set(name, unit);
    if (isExported) this.#names.exported.set(name, name);
  }

  #collectVariables(statement: ts.VariableStatement): void {
    const isExported = StartReach.#has(statement, ts.SyntaxKind.ExportKeyword);
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (!initializer) continue;
      if (!StartReader.isFunction(StartReader.bare(initializer))) this.#evaluate(initializer);
      if (ts.isIdentifier(name)) this.#declare(name.text, StartReach.#unitOf(initializer), isExported);
      else {
        const from = StartReader.nameOf(StartReader.bare(initializer));
        for (const element of ts.isObjectBindingPattern(name) ? name.elements : [])
          if (from && ts.isIdentifier(element.name)) {
            const member = (element.propertyName ?? element.name).getText();
            const alias = { name: from.name, path: [...from.path, member] };
            this.#declare(element.name.text, { ...StartReach.#unit(nothing), alias }, isExported);
          }
      }
    }
  }

  //? `Card.Header = Header` gives `Card` a member; any other statement runs as the module is evaluated.
  #collectExpression(expression: ts.Expression): void {
    if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const target = StartReader.nameOf(expression.left);
      const [member, ...deeper] = target?.path ?? [];
      const owner = target && this.#units.get(target.name);
      if (owner && member && deeper.length === 0) owner.members.set(member, StartReach.#unitOf(expression.right));
      return;
    }
    this.#evaluate(expression);
  }

  #evaluate(expression: ts.Expression): void {
    const { uses, opens } = StartReader.body(expression);
    this.evaluated.uses.push(...uses);
    this.evaluated.opens.push(...opens);
  }

  static #unit(run: StartRun): StartUnit {
    return { run, members: new Map(), alias: null };
  }

  static #unitOf(expression: ts.Expression): StartUnit {
    const value = StartReader.bare(expression);
    const alias = StartReader.nameOf(value);
    if (alias) return { ...StartReach.#unit(nothing), alias };
    if (ts.isObjectLiteralExpression(value))
      return { ...StartReach.#unit(nothing), members: StartReach.#membersOf(value) };
    if (ts.isClassExpression(value)) return StartReach.#classUnit(value);
    const unit = StartReach.#unit(StartReader.value(value));
    if (ts.isCallExpression(value))
      for (const argument of value.arguments)
        if (ts.isObjectLiteralExpression(argument) && StartReader.nameOf(value.expression)?.path.at(-1) === "assign")
          for (const [name, member] of StartReach.#membersOf(argument)) unit.members.set(name, member);
    return unit;
  }

  static #membersOf(object: ts.ObjectLiteralExpression): Map<string, StartUnit> {
    const members = new Map<string, StartUnit>();
    for (const property of object.properties) {
      if (ts.isShorthandPropertyAssignment(property)) {
        const alias = { name: property.name.text, path: [] };
        members.set(property.name.text, { ...StartReach.#unit(nothing), alias });
      } else if (ts.isPropertyAssignment(property))
        members.set(property.name.getText(), StartReach.#unitOf(property.initializer));
      else if (ts.isMethodDeclaration(property))
        members.set(property.name.getText(), StartReach.#unit(StartReader.body(property)));
    }
    return members;
  }

  static #classUnit(node: ts.ClassLikeDeclaration): StartUnit {
    const unit = StartReach.#unit(StartReader.classBody(node));
    for (const member of node.members) {
      if (!StartReach.#has(member, ts.SyntaxKind.StaticKeyword) || !member.name) continue;
      if (ts.isPropertyDeclaration(member) && member.initializer)
        unit.members.set(member.name.getText(), StartReach.#unitOf(member.initializer));
      else if (ts.isMethodDeclaration(member))
        unit.members.set(member.name.getText(), StartReach.#unit(StartReader.body(member)));
    }
    return unit;
  }

  static #has(node: ts.Node, kind: ts.SyntaxKind) {
    return ts.canHaveModifiers(node) && (getModifiers(node) ?? []).some((modifier) => modifier.kind === kind);
  }
}
