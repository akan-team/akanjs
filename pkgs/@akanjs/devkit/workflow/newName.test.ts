import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import path from "node:path";
import { capitalize, lowerlize } from "akanjs/common";
import ts from "typescript";
import { NewName } from "./newName";

const templates = path.join(import.meta.dir, "../templates");
type Kind = "database" | "service" | "scalar" | "libs";
type Names = Record<Kind, string[]>;
type Template = (scanInfo: unknown, dict: object, options?: object) => string | { content: string } | null;
interface Rendered {
  locals: string[];
  exported: string[];
  read: Set<string>;
}

const templateOf = async (file: string) =>
  ((await import(path.join(templates, file))) as { default: Template }).default;
const generated = [
  "client.ts",
  "server.ts",
  ...readdirSync(path.join(templates, "lib")).filter((file) => file !== "__lib"),
].map((file) => (file === "client.ts" || file === "server.ts" ? file : `lib/${file}`));
const scaffolded = ["module/__model__.constant.ts", "__scalar/__model__/__model__.constant.ts"];
const roles = "constant dictionary document service signal store template unit util view zone".split(" ");

const boundNamesOf = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) => (ts.isBindingElement(element) ? boundNamesOf(element.name) : []));

const readFileText = (text: string): Rendered => {
  const locals: string[] = [];
  const exported: string[] = [];
  const read = new Set<string>();
  const source = ts.createSourceFile("a.ts", text, ts.ScriptTarget.Latest, true);
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) locals.push(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings)) locals.push(...bindings.elements.map(({ name }) => name.text));
    } else if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      if (clause)
        exported.push(...(ts.isNamedExports(clause) ? clause.elements : [clause]).map(({ name }) => name.text));
    } else {
      const names = ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.flatMap(({ name }) => boundNamesOf(name))
        : (ts.isClassDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) && statement.name
          ? [statement.name.text]
          : [];
      locals.push(...names);
      if (statement.getText(source).startsWith("export ")) exported.push(...names);
    }
  }
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node))
      read.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { locals, exported, read };
};

const render = (template: Template, type: string, names: Names, model: string) => {
  const modulesOf = (list: string[]) => new Map(list.map((name) => [name, new Set(roles)]));
  const scanInfo = {
    type,
    name: "zzapp",
    migrations: [],
    localeTexts: {},
    database: modulesOf(names.database),
    service: modulesOf(names.service),
    scalar: modulesOf(names.scalar),
    getDatabaseModules: () => names.database,
    getServiceModules: () => names.service,
    getScalarModules: () => names.scalar,
    getLibs: () => names.libs,
  };
  const content = template(scanInfo, { model, Model: capitalize(model), sysName: "zzapp", sysType: type });
  return readFileText(typeof content === "string" ? content : (content?.content ?? ""));
};

const repeated = (names: string[]) => names.some((name, idx) => names.indexOf(name) !== idx);
//* A global the file reads (`Object`, `String`) is hidden by a class of that name; an inner `name` or `refName` is not.
const clashes = (file: Rendered, before: Rendered) =>
  repeated(file.locals) ||
  repeated(file.exported) ||
  file.locals.some((name) => /^[A-Z]/.test(name) && !before.locals.includes(name) && before.read.has(name));

const suffixes = "Cnst Db Doc Sig Input Insight Service Store Object".split(" ");
const moduleNamesBehind = (name: string) =>
  [
    name,
    ...suffixes
      .filter((suffix) => name.endsWith(suffix) && name !== suffix)
      .map((suffix) => name.slice(0, -suffix.length)),
  ]
    .map(lowerlize)
    .filter((form) => /^[a-z][a-zA-Z0-9]+$/.test(form) && !form.startsWith("zz"));

describe("NewName", () => {
  test("refuses exactly the names the generated files already use", async () => {
    const files = await Promise.all(
      [...generated, ...scaffolded].map(async (file) => ({ file, template: await templateOf(file) })),
    );
    const bases = ["app", "lib"].flatMap((type) =>
      [[], ["zzlib"]].map((libs) => ({
        type,
        names: { database: ["zzdb"], service: ["zzsv"], scalar: ["zzsc"], libs },
      })),
    );
    const renderings = files.flatMap(({ file, template }) =>
      bases.map(({ type, names }) => ({ file, template, type, names, before: render(template, type, names, "zzdb") })),
    );
    const candidates = [
      ...new Set(
        renderings
          .flatMap(({ before }) => [...before.locals, ...before.exported, ...before.read])
          .flatMap(moduleNamesBehind),
      ),
    ].filter((name) => !NewName.moduleProblem("module", name)?.includes("reserved word"));
    const clashingAs = (kinds: Kind[]) =>
      candidates
        .filter((name) =>
          renderings.some(({ file, template, type, names, before }) => {
            if (scaffolded.includes(file))
              return kinds[0] !== "libs" && clashes(render(template, type, names, name), before);
            return kinds
              .filter((kind) => kind !== "libs" || names.libs.length)
              .some((kind) =>
                clashes(render(template, type, { ...names, [kind]: [...names[kind], name] }, name), before),
              );
          }),
        )
        .sort();

    const asModule = clashingAs(["database", "service", "scalar"]);
    expect(
      candidates.filter((name) => NewName.moduleProblem("module", name)?.includes("generated files")).sort(),
    ).toEqual(asModule);
    expect(candidates.filter((name) => NewName.libProblem(name)?.includes("generated files")).sort()).toEqual(
      [...new Set([...asModule, ...clashingAs(["libs"])])].sort(),
    );
    expect(asModule).toEqual(expect.arrayContaining(["base", "err", "fetch", "object", "root", "st", "string"]));
    expect(asModule).not.toContain("store");
  });

  test("offers the form a module name takes, when that one can be created", () => {
    const taken = new Map([["userprofile", "apps/demo/lib/userProfile"]]);
    const problem = (name: string) => NewName.moduleProblem("module", name);
    expect(problem("userProfile")).toBeNull();
    for (const name of ["user-profile", "user_profile", "UserProfile", "_userProfile", "2userProfile"])
      expect([name, problem(name)]).toEqual([name, expect.stringMatching(/letter\. Use userProfile$/)]);
    expect(NewName.moduleProblem("module", "user-profile", taken)).toEndWith("starting with a lowercase letter");
    for (const name of ["", "..", "a", "2048", "사용자", "a/b", "class_"])
      expect([name, problem(name)]).toEqual([name, expect.not.stringMatching(/Use (class|a|)$/)]);
  });

  test("refuses a reserved word and a name another module holds, whatever its case", () => {
    const taken = new Map([["demo", "apps/demo/lib/_demo"]]);
    for (const word of ["class", "new", "default", "package", "await"])
      expect(NewName.moduleProblem("service", word)).toBe(
        `"${word}" is no service name: "${word}" is a reserved word of JavaScript`,
      );
    expect(NewName.moduleProblem("module", "demo", taken)).toBe(
      `"demo" is no module name: "demo" is the name of apps/demo/lib/_demo`,
    );
    expect(NewName.moduleProblem("scalar", "deMo", taken)).toContain("is the name of apps/demo/lib/_demo");
  });

  test("refuses a module name that a file of the target or a part of the module itself has", () => {
    for (const [name, reason] of [
      ["dict", "lib/dict.ts is a file of the app or library"],
      ["option", "lib/option.ts is a file of the app or library"],
      ["useClient", "lib/useClient.ts is a file of the app or library"],
      ["view", "calls its own components Template, Unit, Util, View, Zone"],
      ["unit", "calls its own components Template, Unit, Util, View, Zone"],
      ["slice", 'already take a prop "slice"'],
      ["className", 'already take a prop "className"'],
    ] as const) {
      expect(NewName.moduleProblem("module", name)).toContain(reason);
      expect(NewName.moduleProblem("service", name)).toBeNull();
      expect(NewName.moduleProblem("scalar", name)).toBeNull();
    }
    for (const kind of ["module", "service", "scalar"] as const)
      expect(NewName.moduleProblem(kind, "constructor")).toContain('every object already has a member "constructor"');
  });

  test("refuses an app or library named like a folder inside one, or like one that is never searched", () => {
    for (const name of ["lib", "page", "env", "ui", "common", "srvkit", "webkit", "plugin", "native", "script"]) {
      expect(NewName.appProblem(name)).toContain(`an app has a folder "${name}" inside`);
      expect(NewName.libProblem(name)).not.toBeNull();
    }
    for (const name of ["dist", "local"])
      for (const problem of [NewName.appProblem(name), NewName.libProblem(name)])
        expect(problem).toContain("is never searched for apps and libraries");
    expect(NewName.appProblem("page-2")).toBeNull();
  });

  test("an app keeps a hyphen, which its own module drops", () => {
    expect(
      ["myapp", "my-app", "app-2-go"].map((name) => [NewName.appProblem(name), NewName.ownModuleOf(name)]),
    ).toEqual([
      [null, "myapp"],
      [null, "myApp"],
      [null, "app2Go"],
    ]);
    expect(NewName.appProblem("my_app")).toEndWith("starting with a letter. Use my-app");
    expect(NewName.appProblem("-My App-")).toEndWith("Use my-app");
    expect(NewName.appProblem("2048")).toEndWith("starting with a letter");
    expect(NewName.appProblem("class")).toBe(
      `"class" is no app name: its own module would be lib/_class, and "class" is a reserved word of JavaScript`,
    );
    expect(NewName.appProblem("fetch-client")).toContain(`the generated files already use "fetchClient"`);
    expect(NewName.appProblem("util", NewName.sysNames("lib", ["util"]))).toEndWith(`"util" is the name of libs/util`);
  });

  test("a lib is a variable in each app that uses it, so it takes no hyphen", () => {
    expect(NewName.libProblem("payment")).toBeNull();
    expect(NewName.libProblem("my-lib")).toEndWith("starting with a lowercase letter. Use mylib");
    expect(NewName.libProblem("option")).toBe(`"option" is no lib name: the generated files already use "option"`);
    expect(NewName.libProblem("demo", NewName.sysNames("app", ["demo"]))).toEndWith(`"demo" is the name of apps/demo`);
    for (const name of ["", "..", "2"]) expect(NewName.libProblem(name)).toEndWith("starting with a lowercase letter");
  });

  test("the sample's modules are read off its template", async () => {
    expect([...(await NewName.sampleModules()).keys()].sort()).toEqual(["noti", "task", "workhistory"]);
  });
});
