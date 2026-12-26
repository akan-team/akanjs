import { capitalize, modelNames } from "akanjs/common";
import { forEachChild, ts } from "../util/typescript";
import { DocumentChanges } from "./documentChanges";
import { type DocumentModel, DocumentModels } from "./documentModels";
import { type LoadedDocument, LoadedDocuments, type PropertyCall } from "./loadedDocuments";
import type { QualityWarning, SourceFileInfo } from "./qualityScanner";
import { getLine } from "./sourceDeclarations";

interface MethodLines {
  file: string;
  line: number;
  lastLine: number;
}

export interface LostWrite {
  warning: QualityWarning;
  /** The methods that lose the write together: the one that saves, and the document's own. */
  methods: MethodLines[];
}

type Method = ts.MethodDeclaration | (ts.PropertyDeclaration & { initializer: ts.ArrowFunction });

interface Step {
  document: LoadedDocument;
  node: ts.Node;
  /** The method it calls; `null` for a change in place, such as `product.stock += 3`. */
  name: string | null;
  text: string;
}

interface Loss {
  message: string;
  method?: string;
  checked?: string;
}

interface SavingClass {
  file: string;
  sourceFile: ts.SourceFile;
  module: string;
  model: string | null;
  isService: boolean;
  isOnPostgres: boolean;
  methods: Method[];
  documents: LoadedDocuments;
}

interface CallSite {
  at: SavingClass;
  method: Method;
  call: ts.CallExpression;
}

interface Save extends CallSite {
  call: PropertyCall;
  document: LoadedDocument;
  steps: Step[];
}

/**
 * Names a plain `save()` that can replace what another request saved since its document was read: one after a check of
 * a field, or of a value made from the field's old one.
 */
export class LostWriteScanner {
  static readonly rule = "akan.save.lost-write";
  static readonly #configFile = /^apps\/[^/]+\/akan\.config\.ts$/;
  static readonly #lock = /^(?:lock|hold|lease|claim|acquire)|(?:Lock|Hold|Lease|Claim|Mutex)(?![a-z])/;
  static readonly #rowWrite = /^(?:change|update)/;
  static readonly #argumentsMax = 48;
  readonly #files: ReadonlyMap<string, SourceFileInfo>;
  readonly #models: DocumentModels;
  readonly #postgresApps: ReadonlySet<string>;
  readonly #classes = new Map<string, SavingClass | null>();
  /** The calls each file makes, by `<module>.<Service|Model>.<method>`. */
  readonly #calls = new Map<string, Map<string, CallSite[]>>();

  /** `files` hold the documents the scanned ones may load, and the `akan.config.ts` of each app. */
  constructor(files: SourceFileInfo[]) {
    this.#files = new Map(files.map((file) => [file.file, file]));
    this.#models = new DocumentModels(files);
    this.#postgresApps = new Set(
      files.filter((file) => LostWriteScanner.#runsOnPostgres(file)).map(({ file }) => file.replace(/\/[^/]+$/, "")),
    );
  }

  static reads(file: string) {
    return LostWriteScanner.#configFile.test(file) || !!DocumentModels.moduleOf(file);
  }

  scan(files: SourceFileInfo[]): LostWrite[] {
    return files
      .filter(({ content }) => content.includes("save("))
      .flatMap(({ file }) => this.#classAt(file) ?? [])
      .flatMap((at) => at.methods.flatMap((method) => this.#lostIn(at, method)));
  }

  #classAt(file: string) {
    const known = this.#classes.get(file);
    if (known !== undefined) return known;
    const source = this.#files.get(file);
    const found = source ? LostWriteScanner.#classOf(source, this.#models, this.#postgresApps) : null;
    this.#classes.set(file, found);
    return found;
  }

  static #classOf(
    { file, sourceFile }: SourceFileInfo,
    models: DocumentModels,
    postgresApps: ReadonlySet<string>,
  ): SavingClass | null {
    const module = DocumentModels.moduleOf(file);
    if (!module) return null;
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
      model,
      isService,
      isOnPostgres: postgresApps.has(module.owner),
      methods: cls.members.filter((member) => LostWriteScanner.#isMethod(member)),
      documents: new LoadedDocuments(models, module.owner, model, cls),
    };
  }

  static #runsOnPostgres(source: SourceFileInfo) {
    if (!LostWriteScanner.#configFile.test(source.file) || !source.content.includes("cluster")) return false;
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

  #callsOf(at: SavingClass, method: string) {
    const callee = LostWriteScanner.#fieldOf(at);
    return [...this.#files.values()]
      .filter(({ file, content }) => {
        if (!content.includes(`.${method}`)) return false;
        return content.includes(callee) || DocumentModels.moduleOf(file)?.name === at.module;
      })
      .flatMap(({ file }) => this.#callsIn(file).get(`${callee}.${method}`) ?? []);
  }

  #callsIn(file: string) {
    const known = this.#calls.get(file);
    if (known) return known;
    const calls = new Map<string, CallSite[]>();
    this.#calls.set(file, calls);
    const at = this.#classAt(file);
    for (const method of at?.methods ?? []) {
      const visit = (node: ts.Node) => {
        if (at && LoadedDocuments.isPropertyCall(node)) {
          const { expression: receiver, name } = node.expression;
          const field = ts.isPropertyAccessExpression(receiver) ? receiver.name.text : null;
          const key = `${receiver.kind === ts.SyntaxKind.ThisKeyword ? LostWriteScanner.#fieldOf(at) : field}.${name.text}`;
          calls.set(key, [...(calls.get(key) ?? []), { at, method, call: node }]);
        }
        forEachChild(node, visit);
      };
      visit(method);
    }
    return calls;
  }

  static #fieldOf({ module, isService }: SavingClass) {
    return `${module}${isService ? "Service" : "Model"}`;
  }

  #lostIn(at: SavingClass, method: Method): LostWrite[] {
    const unsaved = new Map<ts.CallExpression, Step[]>();
    return LostWriteScanner.#stepsOf(method, at.documents).flatMap((step) => {
      const { document, node } = step;
      const steps = unsaved.get(document.load) ?? [];
      if (step.name !== "save" || !LoadedDocuments.isPropertyCall(node)) {
        unsaved.set(document.load, [...steps, step]);
        return [];
      }
      unsaved.delete(document.load);
      const save = { at, method, document, steps, call: node };
      const loss = LostWriteScanner.#isPlain(node) ? LostWriteScanner.#lossOf(save) : null;
      return loss && !this.#isHeld({ at, method, call: document.load }) ? [LostWriteScanner.#told(save, loss)] : [];
    });
  }

  /** In the order they run: a call comes after the ones its receiver makes. */
  static #stepsOf(method: Method, documents: LoadedDocuments) {
    const steps: Step[] = [];
    const changeInPlace = (node: ts.Node, target: ts.Expression) => {
      let field = "";
      for (let part = DocumentChanges.unwrap(target); ; part = DocumentChanges.unwrap(part.expression)) {
        const document = field ? documents.of(part) : null;
        if (document && !document.isList) {
          steps.push({ document, node, name: null, text: `set({ ${field}: … })` });
          return;
        }
        if (ts.isPropertyAccessExpression(part)) field = part.name.text;
        else if (!ts.isElementAccessExpression(part)) return;
      }
    };
    const visit = (node: ts.Node) => {
      forEachChild(node, visit);
      if (LoadedDocuments.isPropertyCall(node)) {
        const { expression: receiver, name } = node.expression;
        const document = documents.of(receiver);
        if (document && !document.isList && LostWriteScanner.#isStep(node, name.text, documents.modelOf(document)))
          steps.push({ document, node, name: name.text, text: LostWriteScanner.#callText(node) });
        else if (DocumentChanges.isInPlace(name.text)) changeInPlace(node, receiver);
      } else if (DocumentChanges.isAssignment(node)) changeInPlace(node, node.left);
      else if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) changeInPlace(node, node.operand);
    };
    visit(method);
    return steps;
  }

  //* `order.canPay()` in a condition changes nothing; one a call follows is kept, as the fix repeats the chain.
  static #isStep(call: PropertyCall, name: string, model: DocumentModel | null) {
    if (name === "set" || name === "save") return true;
    if (!model?.method(name)) return false;
    return model.changesOf(name).writes.size > 0 || ts.isPropertyAccessExpression(call.parent);
  }

  static #callText({ expression, arguments: given }: PropertyCall) {
    const text = given
      .map((one) => one.getText())
      .join(", ")
      .replace(/\s+/g, " ");
    const isLeftOut = text.length > LostWriteScanner.#argumentsMax || /\bawait\b/.test(text);
    return `${expression.name.text}(${isLeftOut ? "…" : text})`;
  }

  //* `refuseOverwrite` in any form says the save was thought about, and options this cannot read may hold it.
  static #isPlain({ arguments: [options] }: PropertyCall) {
    if (!options) return true;
    return (
      ts.isObjectLiteralExpression(options) &&
      options.properties.every(
        (property) => ts.isPropertyAssignment(property) && property.name.getText() !== "refuseOverwrite",
      )
    );
  }

  static #lossOf({ at, method, document, steps }: Save): Loss | null {
    const model = at.documents.modelOf(document);
    if (!model || !steps.length) return null;
    const label = LostWriteScanner.#labelOf(document, steps);
    const here = new DocumentChanges(method, (node) => at.documents.of(node)?.load === document.load);
    const written = new Set<string>();
    let relied: Loss | null = null;
    for (const { node, name } of steps) {
      const own = name && name !== "set" ? name : undefined;
      const { checks, writes, remakes } = model.wholeOf(here.at(node));
      for (const field of writes) written.add(field);
      const change = `${label}.${own ?? "set"}()`;
      const checked = checks.find(({ field, writtenAfter }) => writes.has(field) && writtenAfter.has(field));
      if (checked)
        return {
          message: `${change} checks ${checked.field} before it writes it, so of two at once one is lost`,
          method: own,
        };
      const [remade] = remakes;
      if (remade)
        return {
          message: `${name ? `${change} makes ${remade}` : `${label}.${remade} is made`} from its old value, so of two at once one is lost`,
          method: own,
        };
      const reliedOn = checks.find(({ field }) => !writes.has(field) && model.writtenFields.has(field));
      if (reliedOn && writes.size)
        relied ??= {
          message: `${change} relies on ${reliedOn.field}, which another save can change before this one`,
          method: own,
        };
    }
    const checked = model
      .wholeOf(here.all())
      .checks.find(({ field, writtenAfter, isCalled }) => !isCalled && written.has(field) && writtenAfter.has(field));
    if (!checked) return relied;
    const caller = method.name.getText(at.sourceFile);
    return {
      message: `${caller}() checks ${label}.${checked.field} before it writes it, so of two at once one is lost`,
      checked: checked.field,
    };
  }

  /** The name the code gives the document where it first changes it, or its model's where it has none. */
  static #labelOf({ model }: LoadedDocument, [first]: Step[]) {
    let node = first?.node;
    while (node && !ts.isIdentifier(node)) {
      if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) node = node.operand;
      else if (ts.isBinaryExpression(node)) node = node.left;
      else if (ts.isExpression(node) && DocumentChanges.unwrap(node) !== node) node = DocumentChanges.unwrap(node);
      else if (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
        node = node.expression;
      else return model;
    }
    return node?.text ?? model;
  }

  //* Read inside a callback that something else runs, the row may be locked there; read outside one, no lock helps.
  #isHeld({ at, method, call }: CallSite, seen: Method[] = []): boolean {
    if (LostWriteScanner.#isCalledBefore(call, method, LostWriteScanner.#lock)) return true;
    const isLock = (holder: ts.ArrowFunction | ts.FunctionExpression) =>
      !at.isOnPostgres ||
      !LostWriteScanner.#isTransaction(holder) ||
      LostWriteScanner.#isCalledBefore(call, holder, LostWriteScanner.#rowWrite);
    if (LoadedDocuments.holdersOf(call, method).some(isLock)) return true;
    const path = [...seen, method];
    const calls = this.#callsOf(at, method.name.getText(at.sourceFile));
    return calls.length > 0 && calls.every((site) => !path.includes(site.method) && this.#isHeld(site, path));
  }

  //? SQLite runs one transaction at a time. On Postgres one shares the rows it only read, unless it wrote them before.
  static #isTransaction({ parent }: ts.ArrowFunction | ts.FunctionExpression) {
    return LoadedDocuments.isPropertyCall(parent) && parent.expression.name.text === "transaction";
  }

  static #isCalledBefore(call: ts.CallExpression, within: ts.Node, name: RegExp) {
    let isCalled = false;
    const visit = (node: ts.Node) => {
      if (node.end <= call.pos && LoadedDocuments.isPropertyCall(node))
        isCalled ||= name.test(node.expression.name.text);
      forEachChild(node, visit);
    };
    visit(within);
    return isCalled;
  }

  static #told(save: Save, { message, method: name, checked }: Loss): LostWrite {
    const { at, method, document, call, steps } = save;
    const { file, sourceFile } = at;
    const model = at.documents.modelOf(document);
    const own = name ? model?.method(name) : null;
    const [options] = call.arguments;
    const isRefused =
      !!options || !at.isService || steps.some((step) => step.name && model?.method(step.name)?.isAsync);
    return {
      warning: {
        rule: LostWriteScanner.rule,
        scope: "save",
        severity: "warning",
        file,
        line: getLine(sourceFile, call.expression.name),
        message,
        ...(own ? { locations: [{ file: own.file, line: own.line }] } : {}),
        fix: isRefused
          ? LostWriteScanner.#refusingSave(options)
          : `${LostWriteScanner.#changeCall(save)}${checked ? `, with ${checked} checked in that function` : ""}`,
      },
      methods: [
        {
          file,
          line: getLine(sourceFile, method),
          lastLine: sourceFile.getLineAndCharacterOfPosition(method.getEnd()).line + 1,
        },
        ...(own ? [own] : []),
      ],
    };
  }

  static #refusingSave(options: ts.Expression | undefined) {
    const given = options?.getText().replace(/^\{\s*|,?\s*\}$/g, "");
    return `save({ ${given ? `${given}, ` : ""}refuseOverwrite: true })`;
  }

  static #changeCall({ at, document, steps, call }: Save) {
    const { changeModel, getModel, loadModel } = modelNames(document.model);
    const label = LostWriteScanner.#labelOf(document, steps);
    const service = document.model === at.model ? "this" : `this.${document.model}Service`;
    const [id] = document.load.arguments;
    const isById =
      LoadedDocuments.isPropertyCall(document.load) &&
      [getModel, loadModel].includes(document.load.expression.name.text);
    const idText = isById && id && /^[\w$.]+$/.test(id.getText()) ? id.getText() : `${label}.id`;
    const isAlways = steps.every(({ node }) => !LostWriteScanner.#isOnOneBranch(node, call));
    const change = isAlways ? `${label}.${steps.map(({ text }) => text).join(".")}` : "…";
    return `${service}.${changeModel}(${idText}, (${label}) => ${change})`;
  }

  static #isOnOneBranch(step: ts.Node, save: PropertyCall) {
    for (let node = step; node.parent && !(node.pos <= save.pos && node.end >= save.end); node = node.parent)
      if (ts.isIfStatement(node) || ts.isConditionalExpression(node) || ts.isCaseBlock(node)) return true;
    return false;
  }
}
