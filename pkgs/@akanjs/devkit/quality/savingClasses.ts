import { capitalize } from "akanjs/common";
import { forEachChild, ts } from "../util/typescript";
import { DocumentModels } from "./documentModels";
import { LoadedDocuments, type PropertyCall } from "./loadedDocuments";
import type { SourceFileInfo } from "./qualityScanner";

export type Method = ts.MethodDeclaration | (ts.PropertyDeclaration & { initializer: ts.ArrowFunction });

export interface SavingClass {
  file: string;
  sourceFile: ts.SourceFile;
  module: string;
  owner: string;
  model: string | null;
  isService: boolean;
  isOnPostgres: boolean;
  methods: Method[];
  documents: LoadedDocuments;
}

export interface MethodSite {
  at: SavingClass;
  method: Method;
}

export interface CallSite extends MethodSite {
  call: ts.CallExpression;
}

export class SavingClasses {
  static readonly #configFile = /^apps\/[^/]+\/akan\.config\.ts$/;
  static readonly #adaptorFile = /^(?:apps|libs)\/[^/]+\/srvkit\/(?!.*\.(?:test|fixture)\.ts$).+\.ts$/;
  readonly models: DocumentModels;
  readonly #files: ReadonlyMap<string, SourceFileInfo>;
  /** The files of each class, by `<module>.<service|document>`. */
  readonly #ofModule = new Map<string, string[]>();
  readonly #postgresApps: ReadonlySet<string>;
  readonly #classes = new Map<string, SavingClass | null>();
  /** The calls each file makes, by `<module>.<Service|Model>.<method>`. */
  readonly #calls = new Map<string, Map<string, CallSite[]>>();
  readonly #injected = new Map<string, Map<string, string>>();

  constructor(files: SourceFileInfo[]) {
    this.#files = new Map(files.map((file) => [file.file, file]));
    this.models = new DocumentModels(files);
    this.#postgresApps = new Set(
      files.filter((file) => SavingClasses.#runsOnPostgres(file)).map(({ file }) => file.replace(/\/[^/]+$/, "")),
    );
    for (const { file } of files) {
      const module = DocumentModels.moduleOf(file);
      const key = module && `${module.name}.${module.role}`;
      if (key) this.#ofModule.set(key, [...(this.#ofModule.get(key) ?? []), file]);
    }
  }

  static reads(file: string) {
    return SavingClasses.#configFile.test(file) || SavingClasses.isOfAdaptor(file) || !!DocumentModels.moduleOf(file);
  }

  static isOfAdaptor(file: string) {
    return SavingClasses.#adaptorFile.test(file);
  }

  static isAsync(this: void, code: ts.Node): boolean {
    if (ts.isPropertyDeclaration(code)) return !!code.initializer && SavingClasses.isAsync(code.initializer);
    if (!ts.isFunctionLike(code)) return false;
    const isMarked =
      ts.canHaveModifiers(code) && !!code.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword);
    return isMarked || !!code.type?.getText().startsWith("Promise<");
  }

  static fieldOf({ module, isService }: SavingClass) {
    return `${module}${isService ? "Service" : "Model"}`;
  }

  static nameOf({ method }: MethodSite) {
    return method.name.getText();
  }

  at(file: string) {
    const known = this.#classes.get(file);
    if (known !== undefined) return known;
    const source = this.#files.get(file);
    const found = source ? this.#classOf(source) : null;
    this.#classes.set(file, found);
    return found;
  }

  #classOf({ file, sourceFile }: SourceFileInfo): SavingClass | null {
    const module = DocumentModels.moduleOf(file);
    if (!module || module.role === "constant") return null;
    const isService = module.role === "service";
    const name = `${capitalize(module.name)}${isService ? "Service" : "Model"}`;
    const cls = sourceFile.statements.find(
      (statement): statement is ts.ClassDeclaration =>
        ts.isClassDeclaration(statement) && statement.name?.text === name,
    );
    if (!cls) return null;
    const model = module.kind === "database" ? module.name : null;
    return {
      file,
      sourceFile,
      module: module.name,
      owner: module.owner,
      model,
      isService,
      isOnPostgres: this.#postgresApps.has(module.owner),
      methods: cls.members.filter((member) => SavingClasses.#isMethod(member)),
      documents: new LoadedDocuments(this.models, module.owner, model, cls),
    };
  }

  static #runsOnPostgres(source: SourceFileInfo) {
    if (!SavingClasses.#configFile.test(source.file) || !source.content.includes("cluster")) return false;
    const { sourceFile } = source;
    let isFound = false;
    const visit = (node: ts.Node, isInDatabase: boolean) => {
      const name = ts.isPropertyAssignment(node) ? node.name.getText(sourceFile) : null;
      if (isInDatabase && name === "modes" && /["'`]cluster["'`]/.test(node.getText(sourceFile))) isFound = true;
      forEachChild(node, (child) => visit(child, isInDatabase || name === "database"));
    };
    visit(sourceFile, false);
    return isFound;
  }

  static #isMethod(member: ts.ClassElement): member is Method {
    if (ts.isMethodDeclaration(member)) return !!member.body;
    return ts.isPropertyDeclaration(member) && !!member.initializer && ts.isArrowFunction(member.initializer);
  }

  callsOf({ at, method }: MethodSite) {
    const callee = SavingClasses.fieldOf(at);
    const name = SavingClasses.nameOf({ at, method });
    return [...this.#files.values()]
      .filter(({ file, content }) => {
        if (!content.includes(`.${name}`)) return false;
        return content.includes(callee) || DocumentModels.moduleOf(file)?.name === at.module;
      })
      .flatMap(({ file }) => this.#callsIn(file).get(`${callee}.${name}`) ?? []);
  }

  #callsIn(file: string) {
    const known = this.#calls.get(file);
    if (known) return known;
    const calls = new Map<string, CallSite[]>();
    this.#calls.set(file, calls);
    const at = this.at(file);
    for (const method of at?.methods ?? []) {
      const visit = (node: ts.Node) => {
        if (at && LoadedDocuments.isPropertyCall(node)) {
          const { expression: receiver, name } = node.expression;
          const field = ts.isPropertyAccessExpression(receiver) ? receiver.name.text : null;
          const key = `${receiver.kind === ts.SyntaxKind.ThisKeyword ? SavingClasses.fieldOf(at) : field}.${name.text}`;
          calls.set(key, [...(calls.get(key) ?? []), { at, method, call: node }]);
        }
        forEachChild(node, visit);
      };
      visit(method);
    }
    return calls;
  }

  /** The method a call of a service or a model runs, a library's where the app's class does not write it itself. */
  calledBy(at: SavingClass, { expression: { expression: receiver, name } }: PropertyCall): MethodSite | null {
    for (const one of this.#classesBehind(at, receiver)) {
      const method = one.methods.find((each) => each.name.getText() === name.text);
      if (method) return { at: one, method };
    }
    return null;
  }

  #classesBehind(at: SavingClass, receiver: ts.Expression) {
    if (receiver.kind === ts.SyntaxKind.ThisKeyword) return this.#ofLibs(at.module, at.isService, at);
    if (!ts.isPropertyAccessExpression(receiver) || receiver.expression.kind !== ts.SyntaxKind.ThisKeyword) return [];
    const [, module, role] = /^(\w+?)(Service|Model)$/.exec(receiver.name.text) ?? [];
    return module ? this.#ofLibs(module, role === "Service", at) : [];
  }

  #ofLibs(module: string, isService: boolean, { owner }: SavingClass) {
    const files = this.#ofModule.get(`${module}.${isService ? "service" : "document"}`) ?? [];
    const ofOwner = (file: string) => file.startsWith(`${owner}/`);
    return [...files.filter(ofOwner), ...files.filter((file) => !ofOwner(file) && file.startsWith("libs/"))].flatMap(
      (file) => this.at(file) ?? [],
    );
  }

  /** The adapter `plug()` puts into a field, or `use` for a value of `use()`. */
  injectedInto(at: SavingClass, field: string) {
    return this.#ofLibs(at.module, at.isService, at)
      .flatMap((one) => this.#injectedBy(one).get(field) ?? [])
      .at(0);
  }

  /** Whether the source of the adaptor is there and shows that the called method answers with a promise. */
  isAsyncOf(adaptor: string, call: ts.CallExpression) {
    const name = ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : "";
    return [...this.#files.values()]
      .filter(({ file, content }) => SavingClasses.isOfAdaptor(file) && content.includes(`class ${adaptor} `))
      .flatMap(({ sourceFile }) => sourceFile.statements.filter((one) => ts.isClassDeclaration(one)))
      .filter((cls) => cls.name?.text === adaptor)
      .some((cls) => cls.members.some((one) => one.name?.getText() === name && SavingClasses.isAsync(one)));
  }

  #injectedBy({ file, sourceFile, methods }: SavingClass) {
    const known = this.#injected.get(file);
    if (known) return known;
    const injected = new Map<string, string>();
    this.#injected.set(file, injected);
    const visit = (node: ts.Node) => {
      const value = ts.isPropertyAssignment(node) ? node.initializer : null;
      if (ts.isPropertyAssignment(node) && value && ts.isCallExpression(value) && ts.isIdentifier(value.expression)) {
        const { text } = value.expression;
        if (text === "plug") injected.set(node.name.getText(sourceFile), value.arguments[0]?.getText(sourceFile) ?? "");
        else if (text === "use") injected.set(node.name.getText(sourceFile), text);
      } else forEachChild(node, visit);
    };
    const cls = methods[0]?.parent;
    if (cls && ts.isClassLike(cls)) for (const clause of cls.heritageClauses ?? []) visit(clause);
    return injected;
  }
}
