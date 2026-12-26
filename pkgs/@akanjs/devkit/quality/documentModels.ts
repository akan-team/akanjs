import { capitalize } from "akanjs/common";
import { modulePathOf, moduleRoleFileOf } from "akanjs/common/moduleConvention.ts";
import { forEachChild, ts } from "../util/typescript";
import { DocumentChanges, type FieldChanges } from "./documentChanges";
import type { SourceFileInfo } from "./qualityScanner";
import { getLine } from "./sourceDeclarations";

export interface DocumentMethod extends FieldChanges {
  file: string;
  line: number;
  lastLine: number;
  /** What it answers: `this`, or the method of the document whose answer it passes on. */
  answers: string | null;
  isAsync: boolean;
}

interface ModelClass {
  model: string;
  owner: string;
  methods: Map<string, DocumentMethod>;
  filterKeys: string[];
  extendsLibs: boolean;
}

/** One stored model as its document files write it, a library's class and the app's that extends it together. */
export class DocumentModel {
  readonly #classes: ModelClass[];
  readonly #changes = new Map<string, FieldChanges>();

  constructor(classes: ModelClass[]) {
    this.#classes = classes;
  }

  get filterKeys() {
    return this.#classes.flatMap(({ filterKeys }) => filterKeys);
  }

  /** The fields one of its methods writes, so a value read before may be gone by now. */
  get writtenFields() {
    return new Set(this.#classes.flatMap(({ methods }) => [...methods.values()].flatMap(({ writes }) => [...writes])));
  }

  method(name: string) {
    return this.#classes.flatMap(({ methods }) => methods.get(name) ?? []).at(0) ?? null;
  }

  /** Whether the method answers the document, so that a call can follow on it. */
  isChained(name: string, seen = new Set<string>()): boolean {
    if (name === "set" || name === "save") return true;
    const answers = seen.has(name) ? null : this.method(name)?.answers;
    return answers === "this" || (!!answers && this.isChained(answers, seen.add(name)));
  }

  changesOf(name: string, seen = new Set<string>()): FieldChanges {
    const known = this.#changes.get(name);
    if (known) return known;
    const method = this.method(name);
    const changes: FieldChanges = {
      reads: new Set(method?.reads),
      checks: this.fieldsOf(method?.checks ?? []),
      writes: new Set(method?.writes),
      remakes: new Set(method?.remakes),
      calls: new Set(method?.calls),
    };
    seen.add(name);
    for (const called of method?.calls ?? []) {
      if (seen.has(called) || !this.method(called)) continue;
      const inner = this.changesOf(called, seen);
      for (const kind of ["reads", "checks", "writes", "remakes"] as const)
        for (const field of inner[kind]) changes[kind].add(field);
    }
    if (seen.size === 1) this.#changes.set(name, changes);
    return changes;
  }

  /** A condition may ask a method of the document (`isPaid()`), which reads the fields for it. */
  fieldsOf(names: Iterable<string>) {
    return new Set([...names].flatMap((name) => (this.method(name) ? [...this.#readsOf(name)] : [name])));
  }

  #readsOf(name: string, seen = new Set<string>()): Set<string> {
    seen.add(name);
    const reads = [...(this.method(name)?.reads ?? [])];
    return new Set(
      reads.flatMap((read) => (this.method(read) ? (seen.has(read) ? [] : [...this.#readsOf(read, seen)]) : [read])),
    );
  }
}

/** The stored models whose documents are among the files, as an app or a lib sees them. */
export class DocumentModels {
  readonly #classes: ModelClass[];
  readonly #models = new Map<string, DocumentModel | null>();

  constructor(files: SourceFileInfo[]) {
    this.#classes = files.flatMap((file) => DocumentModels.#classOf(file) ?? []);
  }

  static moduleOf(file: string) {
    const module = modulePathOf(file);
    if (!module) return null;
    const role = (["document", "service"] as const).find((one) => module.file === moduleRoleFileOf(module.name, one));
    return role ? { ...module, role } : null;
  }

  named(model: string, owner: string): DocumentModel | null {
    const key = `${owner}\n${model}`;
    const known = this.#models.get(key);
    if (known !== undefined) return known;
    const named = this.#classes.filter((one) => one.model === model);
    const own = named.find((one) => one.owner === owner);
    const ofLibs = named.filter((one) => one !== own && one.owner.startsWith("libs/"));
    const classes = own ? [own, ...(own.extendsLibs ? ofLibs : [])] : ofLibs;
    const found = classes.length ? new DocumentModel(classes) : null;
    this.#models.set(key, found);
    return found;
  }

  static #classOf({ file, sourceFile }: SourceFileInfo): ModelClass | null {
    const module = DocumentModels.moduleOf(file);
    if (module?.kind !== "database" || module.role !== "document") return null;
    const name = capitalize(module.name);
    const classNamed = (className: string) =>
      sourceFile.statements.find(
        (statement): statement is ts.ClassDeclaration =>
          ts.isClassDeclaration(statement) && statement.name?.text === className,
      );
    const document = classNamed(name);
    if (!document) return null;
    const filter = classNamed(`${name}Filter`);
    return {
      model: module.name,
      owner: module.owner,
      methods: DocumentModels.#methodsOf(document, file, sourceFile),
      filterKeys: filter ? DocumentModels.#filterKeysOf(filter) : [],
      extendsLibs: DocumentModels.#baseOf(document)?.arguments.some((given) => ts.isSpreadElement(given)) ?? false,
    };
  }

  static #baseOf(cls: ts.ClassDeclaration) {
    const extended = cls.heritageClauses?.find(({ token }) => token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    return extended && ts.isCallExpression(extended.expression) ? extended.expression : null;
  }

  static #methodsOf(cls: ts.ClassDeclaration, file: string, sourceFile: ts.SourceFile) {
    const methods = new Map<string, DocumentMethod>();
    for (const member of cls.members) {
      if (!(ts.isMethodDeclaration(member) || ts.isGetAccessorDeclaration(member)) || !member.body) continue;
      if (member.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.StaticKeyword)) continue;
      const changes = new DocumentChanges(member.body, (node) => node.kind === ts.SyntaxKind.ThisKeyword);
      methods.set(member.name.getText(sourceFile), {
        ...changes.in(member.body),
        file,
        line: getLine(sourceFile, member),
        lastLine: sourceFile.getLineAndCharacterOfPosition(member.getEnd()).line + 1,
        answers: DocumentModels.#answerOf(member.body),
        isAsync: !!member.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword),
      });
    }
    return methods;
  }

  static #answerOf(body: ts.Block) {
    let answer: string | null = null;
    const visit = (node: ts.Node) => {
      if (ts.isFunctionLike(node)) return;
      if (ts.isReturnStatement(node) && node.expression) {
        const answered = DocumentChanges.unwrap(node.expression);
        if (answered.kind === ts.SyntaxKind.ThisKeyword) answer = "this";
        else if (ts.isCallExpression(answered) && ts.isPropertyAccessExpression(answered.expression)) {
          let receiver = answered.expression.expression;
          while (ts.isCallExpression(receiver) && ts.isPropertyAccessExpression(receiver.expression))
            receiver = receiver.expression.expression;
          if (receiver.kind === ts.SyntaxKind.ThisKeyword) answer ??= answered.expression.name.text;
        }
      }
      forEachChild(node, visit);
    };
    visit(body);
    return answer;
  }

  static #filterKeysOf(cls: ts.ClassDeclaration) {
    const keys: string[] = [];
    const visit = (node: ts.Node) => {
      if (
        ts.isPropertyAssignment(node) &&
        node.name.getText() === "query" &&
        ts.isObjectLiteralExpression(node.initializer)
      ) {
        for (const { name } of node.initializer.properties) if (name && ts.isIdentifier(name)) keys.push(name.text);
      } else forEachChild(node, visit);
    };
    const base = DocumentModels.#baseOf(cls);
    if (base) visit(base);
    return keys;
  }
}
