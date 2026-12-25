import path from "node:path";
import { forEachChild, parseSourceWithoutParents, ts } from "../util/typescript";
import { GitRevision } from "../workspace/gitRevision";

export type ApiNameUser = "import" | "template" | "page";

/** Which names of a package an app author can meet: in an app or a library, in a scaffold, on a page or in a guide. */
export class ApiNameUse {
  static readonly #importer = /^(?:apps|libs)\/.+\.tsx?$/;
  static readonly #generator = /^pkgs\/(?:@akanjs\/(?:cli|devkit)|create-akan-workspace)\/(?!.*\.test\.tsx?$).+\.tsx?$/;
  static readonly #scaffold = /^pkgs\/@akanjs\/devkit\/(?:templates\/|workflow\/|frontendBuild\/autoImport)/;
  static readonly #page =
    /^apps\/akan\/(?:page\/.+\.tsx|common\/errorCodes\.ts)$|^pkgs\/@akanjs\/devkit\/(?:guidelines|codeAgent\/skills)\/|^\.agents\/skills\/|^pkgs\/.+\.md$|(?:^|\/)README(?:\.ko)?\.md$/;
  //? Read by whoever changes the framework: `api.md` is the contract of the native build with the devkit, and the plugin
  //? survey quotes other frameworks' names.
  static readonly #record =
    /(?:^|\/)(?:ARCHITECTURE|CHANGELOG|CODE_OF_CONDUCT|CONTRIBUTING)\.md$|^pkgs\/@akanjs\/native\/docs\/(?:(?:api|architecture|plugins|requirements)\.md$|research\/)/;
  static readonly #plainWord = /^[A-Z]?[a-z]+$/;
  static readonly #word = /[A-Za-z_$][\w$]*/g;
  static readonly #code = /```[\s\S]*?```|`[^`]*`|<code>[\s\S]*?<\/code>|["'][A-Za-z_$][\w$]*(?=["'(.<])/g;
  readonly #packageName: string;
  readonly #users = new Map<string, ApiNameUser>();

  static async read(root: string, packageName: string) {
    const listed = (await new GitRevision(root).run(["ls-files", "--cached", "--others", "--exclude-standard"])) ?? "";
    const files = listed.split("\n").filter(Boolean);
    const textOf = async (file: string) => {
      const source = Bun.file(path.join(root, file));
      return (await source.exists()) ? await source.text() : "";
    };
    const use = new ApiNameUse(packageName);
    for (const file of files.filter((name) => ApiNameUse.#importer.test(name)))
      use.addImports(file, await textOf(file));
    for (const file of files.filter((name) => ApiNameUse.#generator.test(name)))
      use.addTemplates(file, await textOf(file), ApiNameUse.#scaffold.test(file));
    for (const file of files.filter((name) => ApiNameUse.#page.test(name) && !ApiNameUse.#record.test(name)))
      use.addPage(await textOf(file));
    return use;
  }

  constructor(packageName: string) {
    this.#packageName = packageName;
  }

  of(name: string) {
    return this.#users.get(name) ?? null;
  }

  addImports(file: string, text: string) {
    if (!text.includes(this.#packageName)) return;
    const namespaces: string[] = [];
    let isLazy = false;
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
        isLazy ||= !!node.arguments[0] && this.#isOwn(node.arguments[0]);
      if (ts.isImportDeclaration(node) && this.#isOwn(node.moduleSpecifier)) {
        const bindings = node.importClause?.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) namespaces.push(bindings.name.text);
        if (bindings && ts.isNamedImports(bindings)) this.#addSpecifiers(bindings.elements);
      }
      if (ts.isExportDeclaration(node) && node.moduleSpecifier && this.#isOwn(node.moduleSpecifier))
        if (node.exportClause && ts.isNamedExports(node.exportClause)) this.#addSpecifiers(node.exportClause.elements);
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && this.#isOwn(node.argument.literal))
        if (node.qualifier && ts.isIdentifier(node.qualifier)) this.#add(node.qualifier.text, "import");
      forEachChild(node, visit);
    };
    visit(parseSourceWithoutParents(file, text));
    if (isLazy) for (const [word] of text.matchAll(ApiNameUse.#word)) this.#add(word, "import");
    for (const namespace of namespaces)
      for (const [, member = ""] of text.matchAll(new RegExp(`(?<![\\w$.])${namespace}\\.([A-Za-z_$][\\w$]*)`, "g")))
        this.#add(member, "import");
  }

  addTemplates(file: string, text: string, isScaffold: boolean) {
    if (!text.includes(this.#packageName)) return;
    const literals: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node)) return;
      if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) literals.push(node.text);
      forEachChild(node, visit);
    };
    visit(parseSourceWithoutParents(file, text));
    const written = literals.join("\n");
    const statement = new RegExp(`\\{([^{}]*)\\}\\s*from\\s*["']${this.#packageName}(?:/[^"']*)?["']`, "g");
    const named = isScaffold ? [written] : [...written.matchAll(statement)].map(([, names = ""]) => names);
    for (const names of named) for (const [word] of names.matchAll(ApiNameUse.#word)) this.#add(word, "template");
  }

  //? A name that is also an English word, such as `Position`, counts only where the page writes it as code or in a table.
  addPage(text: string) {
    for (const [word] of text.matchAll(ApiNameUse.#word))
      if (!ApiNameUse.#plainWord.test(word)) this.#add(word, "page");
    for (const [code] of text.replaceAll("\\`", "").matchAll(ApiNameUse.#code))
      for (const [word] of code.matchAll(ApiNameUse.#word)) this.#add(word, "page");
  }

  #addSpecifiers(elements: ts.NodeArray<ts.ImportSpecifier> | ts.NodeArray<ts.ExportSpecifier>) {
    for (const element of elements) this.#add((element.propertyName ?? element.name).text, "import");
  }

  #add(name: string, user: ApiNameUser) {
    if (!this.#users.has(name)) this.#users.set(name, user);
  }

  #isOwn(specifier: ts.Node) {
    return (
      ts.isStringLiteral(specifier) &&
      (specifier.text === this.#packageName || specifier.text.startsWith(`${this.#packageName}/`))
    );
  }
}
