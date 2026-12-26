import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Glob } from "bun";
import ts from "typescript";

export interface StaleSave {
  place: string;
  at: string;
  field: string;
  isReadOutside: boolean;
}

//* `override setPhone = async () => {}` is how a composed service replaces a library's method.
type Method = ts.MethodDeclaration | (ts.PropertyDeclaration & { initializer: ts.ArrowFunction });

interface Change {
  base: ts.Expression;
  calls: ts.CallExpression[];
}

//* A field made from its own old value (a list with one more, a count, a list with one less) is lost when somebody else
//* saved the row between the read and the save: another server of a deploy, or this one while it awaited something.
export class StaleSaves {
  static readonly #sources = "{lib,srvkit}/**/*.ts";
  static readonly #holders =
    /^(?:transaction|holdRoles|transit|inAppWrite|takeReport|inTicketTurn|inRosterTurn|withLease)$/;
  static readonly #changers = /^(?:push|pop|shift|unshift|splice|sort|reverse|fill)$/;
  static readonly #skipped = /\.(?:test|spec|store|signal|dictionary|constant)\.ts$|\/index\.ts$/;
  readonly #documents = new Map<string, Map<string, Set<string>>>();
  readonly #files: ts.SourceFile[];

  private constructor(files: ts.SourceFile[]) {
    this.#files = files;
    for (const file of files) if (file.fileName.endsWith(".document.ts")) this.#readDocument(file);
  }

  static of(texts: { [file: string]: string }) {
    return new StaleSaves(
      Object.entries(texts).map(([file, text]) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)),
    );
  }

  static read(...roots: string[]) {
    return StaleSaves.of(
      Object.fromEntries(
        roots.flatMap((root) =>
          [...new Glob(StaleSaves.#sources).scanSync(root)]
            .filter((file) => !StaleSaves.#skipped.test(file))
            .sort()
            .map((file) => [path.join(path.basename(root), file), readFileSync(path.join(root, file), "utf8")]),
        ),
      ),
    );
  }

  //* An app's service changes rows that a library's document defines, so the libraries are read along with it.
  static toldIn(app: string, kept: { [place: string]: string } = {}) {
    const libs = path.resolve(app, "../../libs");
    const readList = StaleSaves.read(app, ...readdirSync(libs).map((library) => path.join(libs, library))).list();
    const ownList = readList.filter(({ at }) => at.startsWith(`${path.basename(app)}/`));
    const goneList = Object.keys(kept).filter((place) => !ownList.some((one) => one.place === place));
    return [
      ...ownList.filter(({ place }) => !kept[place]).map((one) => StaleSaves.tell(one)),
      ...goneList.map((place) => `${place} is exempt, and no save of it is made from an old row now: drop the line`),
    ];
  }

  static tell({ at, field, isReadOutside }: StaleSave) {
    return `${at} makes "${field}" from the row it read before, so what another request or server saved meanwhile is lost: ${
      isReadOutside ? "read the row inside its" : "read and save it in one"
    } this.transaction(async () => { const row = await this.getX(id); return await row.change().save(); }), with no model, network or computer awaited in it`;
  }

  list(): StaleSave[] {
    return this.#files.flatMap((file) => this.#staleIn(file));
  }

  #readDocument(file: ts.SourceFile) {
    const folder = path.dirname(file.fileName);
    const methods = this.#documents.get(folder) ?? new Map<string, Set<string>>();
    this.#documents.set(folder, methods);
    const helpersOf = new Map<string, string[]>();
    StaleSaves.#eachNode(file, (node) => {
      if (!StaleSaves.#isMethod(node)) return;
      const fields = new Set<string>();
      const helpers: string[] = [];
      const checked = StaleSaves.#checkedIn(node);
      StaleSaves.#eachNode(node, (one) => {
        const changed = StaleSaves.#changedInPlace(one);
        if (changed) fields.add(changed);
        if (ts.isBinaryExpression(one) && StaleSaves.#fieldOf(one.left, "this")) {
          const field = StaleSaves.#fieldOf(one.left, "this") ?? "";
          const isPlain = one.operatorToken.kind === ts.SyntaxKind.EqualsToken;
          const isCounted =
            one.operatorToken.kind > ts.SyntaxKind.EqualsToken &&
            one.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
            one.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionEqualsToken;
          if (isCounted || (isPlain && (checked.has(field) || StaleSaves.#readsOwn(one.right, "this", field, node))))
            fields.add(field);
        }
        if (ts.isCallExpression(one)) helpers.push(StaleSaves.#fieldOf(one.expression, "this") ?? "");
        if (!StaleSaves.#isSetCall(one) || one.expression.expression.kind !== ts.SyntaxKind.ThisKeyword) return;
        for (const field of [...StaleSaves.#ownFieldsOf(one, "this", node), ...StaleSaves.#namedIn(one, checked)])
          fields.add(field);
      });
      methods.set(node.name.getText(), fields);
      helpersOf.set(node.name.getText(), helpers);
    });
    const withHelpers = (name: string, seen: Set<string>): string[] => {
      if (seen.has(name)) return [];
      seen.add(name);
      return [...(helpersOf.get(name) ?? []).flatMap((one) => withHelpers(one, seen)), ...(methods.get(name) ?? [])];
    };
    for (const name of helpersOf.keys()) methods.set(name, new Set(withHelpers(name, new Set())));
  }

  //* A module's own row first: another model may have a method of the same name that only sets.
  #fieldsOf(name: string, file: ts.SourceFile) {
    const own = this.#documents.get(path.dirname(file.fileName))?.get(name);
    return own ? [...own] : [...this.#documents.values()].flatMap((methods) => [...(methods.get(name) ?? [])]);
  }

  #staleIn(file: ts.SourceFile): StaleSave[] {
    const staleList: StaleSave[] = [];
    StaleSaves.#eachNode(file, (node) => {
      if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
      if (node.expression.name.text !== "save") return;
      const method = StaleSaves.#methodOf(node);
      if (!method) return;
      const changeList = StaleSaves.#changesOf(node.expression.expression, method);
      const [field] = changeList.flatMap(({ base, calls }) =>
        calls.flatMap((call) => {
          const name = (call.expression as ts.PropertyAccessExpression).name.text;
          return name === "set" ? StaleSaves.#ownFieldsOf(call, base.getText(), method) : this.#fieldsOf(name, file);
        }),
      );
      if (!field) return;
      const held = StaleSaves.#heldBy(node);
      if (held && !changeList.some(({ base }) => StaleSaves.#isReadOutside(base, held))) return;
      if (!held && StaleSaves.#isOnlyCalledHeld(method, new Set())) return;
      const { line } = file.getLineAndCharacterOfPosition(node.getStart());
      staleList.push({
        place: `${file.fileName} ${method.name?.getText() ?? ""}`,
        at: `${file.fileName}:${line + 1}`,
        field,
        isReadOutside: !!held,
      });
    });
    return staleList;
  }

  static #chainOf(start: ts.Expression) {
    const calls: ts.CallExpression[] = [];
    let base = start;
    for (;;) {
      if (ts.isParenthesizedExpression(base) || ts.isAwaitExpression(base)) base = base.expression;
      else if (
        ts.isCallExpression(base) &&
        ts.isPropertyAccessExpression(base.expression) &&
        base.expression.expression.kind !== ts.SyntaxKind.ThisKeyword &&
        !StaleSaves.#isService(base.expression.expression)
      ) {
        calls.unshift(base);
        base = base.expression.expression;
      } else return { base, calls };
    }
  }

  //* `const applied = user.apply()` and `isFirst ? user.apply() : user` change the row that is saved under another name.
  static #changesOf(start: ts.Expression, method: Method, seen = new Set<string>()): Change[] {
    const { base, calls } = StaleSaves.#chainOf(start);
    if (StaleSaves.#isMadeHere(base)) return [];
    const saved = calls.findLastIndex((call) => (call.expression as ts.PropertyAccessExpression).name.text === "save");
    if (saved >= 0) return [{ base, calls: calls.slice(saved + 1) }];
    if (ts.isConditionalExpression(base))
      return [
        { base, calls },
        ...[base.whenTrue, base.whenFalse].flatMap((one) => StaleSaves.#changesOf(one, method, seen)),
      ];
    if (!ts.isIdentifier(base) || seen.has(base.text)) return [{ base, calls }];
    seen.add(base.text);
    const madeList: ts.Expression[] = [];
    StaleSaves.#eachNode(method, (node) => {
      if (ts.isVariableDeclaration(node) && node.name.getText() === base.text && node.initializer)
        madeList.push(node.initializer);
    });
    if (madeList.length && madeList.every((made) => StaleSaves.#isMadeHere(StaleSaves.#chainOf(made).base))) return [];
    return [
      { base, calls: [...calls, ...StaleSaves.#callsOn(base.text, method)] },
      ...madeList.flatMap((made) => StaleSaves.#changesOf(made, method, seen)),
    ];
  }

  //* `(await this.createMemo(data)).close()`: a row nobody else has met yet.
  static #isMadeHere(base: ts.Expression) {
    const isMade = ts.isCallExpression(base) && ts.isPropertyAccessExpression(base.expression);
    return isMade && /^create[A-Z]/.test(base.expression.name.text);
  }

  static #callsOn(name: string, method: Method) {
    const callList: ts.CallExpression[] = [];
    StaleSaves.#eachNode(method, (node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression))
        if (node.expression.expression.getText() === name) callList.push(node);
    });
    return callList;
  }

  static #isService(node: ts.Expression) {
    return ts.isPropertyAccessExpression(node) && /(?:Service|Model)$/.test(node.name.text);
  }

  //* The callback handed to a transaction that this save runs in.
  static #heldBy(start: ts.Node) {
    for (let node = start; node.parent; node = node.parent) {
      const { parent } = node;
      if (
        ts.isCallExpression(parent) &&
        ts.isPropertyAccessExpression(parent.expression) &&
        StaleSaves.#holders.test(parent.expression.name.text) &&
        parent.arguments.some((given) => given === node)
      )
        return node;
      if (StaleSaves.#isMethod(node)) return null;
    }
    return null;
  }

  static #isReadOutside(base: ts.Expression, held: ts.Node, seen = new Set<string>()): boolean {
    if (!ts.isIdentifier(base) || seen.has(base.text)) return false;
    seen.add(base.text);
    const namedIn: (ts.VariableDeclaration | ts.ParameterDeclaration | ts.BindingElement)[] = [];
    StaleSaves.#eachNode(held, (node) => {
      const isNamed = ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node);
      if (isNamed && node.name.getText() === base.text) namedIn.push(node);
    });
    if (!namedIn.length) return true;
    return namedIn.some((node) => {
      const source = StaleSaves.#keptIn(node);
      return !!source && StaleSaves.#isReadOutside(source, held, seen);
    });
  }

  //* The list a loop walks, or the map a row is taken from: a row is as old as what it was kept in.
  static #keptIn(node: ts.Node) {
    if (!ts.isVariableDeclaration(node)) return null;
    const loop = node.parent.parent;
    if (ts.isForOfStatement(loop)) return ts.isIdentifier(loop.expression) ? loop.expression : null;
    const given = node.initializer;
    const isTaken =
      given &&
      ts.isCallExpression(given) &&
      ts.isPropertyAccessExpression(given.expression) &&
      given.expression.name.text === "get";
    return isTaken ? given.expression.expression : null;
  }

  static #isOnlyCalledHeld(method: Method, seen: Set<ts.Node>): boolean {
    if (seen.has(method)) return true;
    seen.add(method);
    const isPrivate = method.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.PrivateKeyword);
    if (!isPrivate) return false;
    const callList: ts.Node[] = [];
    StaleSaves.#eachNode(method.parent, (node) => {
      if (StaleSaves.#fieldOf(node, "this") === method.name.getText()) callList.push(node);
    });
    return (
      callList.length > 0 &&
      callList.every((call) => {
        if (StaleSaves.#heldBy(call)) return true;
        const caller = StaleSaves.#methodOf(call);
        return !!caller && StaleSaves.#isOnlyCalledHeld(caller, seen);
      })
    );
  }

  static #methodOf(start: ts.Node) {
    for (let node = start; node; node = node.parent) if (StaleSaves.#isMethod(node)) return node;
    return null;
  }

  static #isMethod(node: ts.Node): node is Method {
    if (ts.isMethodDeclaration(node)) return !!node.body;
    return ts.isPropertyDeclaration(node) && !!node.initializer && ts.isArrowFunction(node.initializer);
  }

  //* `this.words.push(word)`: the list is the row's own, so the save writes the old one with one more.
  static #changedInPlace(node: ts.Node) {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return null;
    return StaleSaves.#changers.test(node.expression.name.text)
      ? StaleSaves.#fieldOf(node.expression.expression, "this")
      : null;
  }

  static #isSetCall(node: ts.Node): node is ts.CallExpression & { expression: ts.PropertyAccessExpression } {
    return (
      ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "set"
    );
  }

  static #ownFieldsOf(call: ts.CallExpression, owner: string, method: Method) {
    const [given] = call.arguments;
    if (!given || !ts.isObjectLiteralExpression(given)) return [];
    return given.properties.flatMap((one) => {
      const field = one.name?.getText();
      if (!field) return [];
      const value = ts.isPropertyAssignment(one)
        ? one.initializer
        : ts.isShorthandPropertyAssignment(one)
          ? one.name
          : null;
      return value && StaleSaves.#readsOwn(value, owner, field, method) ? [field] : [];
    });
  }

  static #namedIn(call: ts.CallExpression, fields: Set<string>) {
    const [given] = call.arguments;
    if (!given || !ts.isObjectLiteralExpression(given)) return [];
    return given.properties.flatMap(({ name }) => (name && fields.has(name.getText()) ? [name.getText()] : []));
  }

  //* A step the row's own state allows once (`waiting -> placed`): both servers read `waiting`, so both take it.
  static #checkedIn(method: Method) {
    const checked = new Set<string>();
    StaleSaves.#eachNode(method, (node) => {
      if (!ts.isIfStatement(node)) return;
      let isRefusing = false;
      StaleSaves.#eachNode(node.thenStatement, (one) => {
        if (ts.isThrowStatement(one)) isRefusing = true;
      });
      if (isRefusing)
        StaleSaves.#eachNode(node.expression, (one) => {
          const field = StaleSaves.#fieldOf(one, "this");
          if (field) checked.add(field);
        });
    });
    return checked;
  }

  //* `this.x ?? now` keeps what is there and `cond ? this.x : y` leaves it: only a value built out of the old one counts.
  static #readsOwn(value: ts.Node, owner: string, field: string, method: Method): boolean {
    const isKept = (node: ts.Node): boolean => {
      const { parent } = node;
      if (!parent) return false;
      if (ts.isParenthesizedExpression(parent)) return isKept(parent);
      if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
        return parent.left === node && (parent === value || isKept(parent));
      if (ts.isConditionalExpression(parent)) return parent.condition === node || parent === value || isKept(parent);
      return parent === value.parent && node === value;
    };
    let isOwn = false;
    const names = new Set<string>();
    StaleSaves.#eachNode(value, (node) => {
      if (StaleSaves.#fieldOf(node, owner) === field && !isKept(node)) isOwn = true;
      if (ts.isIdentifier(node)) names.add(node.text);
    });
    if (isOwn) return true;
    StaleSaves.#eachNode(method, (node) => {
      if (!ts.isVariableDeclaration(node) || !node.initializer || !names.has(node.name.getText())) return;
      StaleSaves.#eachNode(node.initializer, (one) => {
        if (StaleSaves.#fieldOf(one, owner) === field) isOwn = true;
      });
    });
    return isOwn;
  }

  static #fieldOf(node: ts.Node, owner: string) {
    return ts.isPropertyAccessExpression(node) && node.expression.getText() === owner ? node.name.text : null;
  }

  static #eachNode(root: ts.Node, visit: (node: ts.Node) => void) {
    visit(root);
    root.forEachChild((child) => StaleSaves.#eachNode(child, visit));
  }
}
