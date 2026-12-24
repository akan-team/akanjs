import path from "node:path";
import { capitalize, lowerlize } from "akanjs/common";
import type { Sys } from "../command";
import { devkitAssetDir } from "../util/devkitAssets";
import { ModuleLayout } from "../workspace/moduleLayout";

export type NewModuleKind = "module" | "service" | "scalar";

//? Of strict code, which every generated file is.
const reservedWords = new Set(
  (
    "arguments await break case catch class const continue debugger default delete do else enum eval export extends " +
    "false finally for function if implements import in instanceof interface let new null package private protected " +
    "public return static super switch this throw true try typeof undefined var void while with yield"
  ).split(" "),
);

//? What the generated files declare or read under a name of their own; `newName.test.ts` reads both lists off the templates.
const generatedNames = new Set(
  (
    "base baseFetch by cnst databaseRegistry db dictionary err fetch fetchClient fetchClientType fetchSignals " +
    "getAllDictionary getDictionary getSerializedSignal getSerializedSignalOf makeDictionary makeTrans msg object " +
    "registerModelTrans registerScalarTrans registerServiceTrans root rootStore serverSignal signalRegistry st string " +
    "translate"
  ).split(" "),
);
const generatedLibNames = new Set("env lib migrations option server sig srv".split(" "));

export class NewName {
  static readonly #modulePattern = /^[a-z][a-zA-Z0-9]+$/;
  static readonly #appPattern = /^[a-z][a-z0-9]+(?:-[a-z0-9]+)*$/;

  //? `my-app` → `myApp`: a hyphen fits the app's folder and host name, but no identifier.
  static ownModuleOf(sysName: string) {
    const words = sysName
      .replace(/^[^a-zA-Z]+/, "")
      .split(/[^a-zA-Z0-9]+/)
      .filter(Boolean);
    return words.map((word, idx) => (idx ? capitalize(word) : lowerlize(word))).join("");
  }

  static moduleProblem(kind: NewModuleKind, name: string, taken: ReadonlyMap<string, string> = new Map()) {
    if (NewName.#modulePattern.test(name)) return NewName.#refusal(kind, name, NewName.#moduleClash(name, taken));
    const form = NewName.ownModuleOf(name);
    return NewName.#refusal(
      kind,
      name,
      "it becomes part of file, class and variable names, so it takes two or more letters and digits, starting with a lowercase letter",
      NewName.#modulePattern.test(form) && !NewName.#moduleClash(form, taken) ? form : null,
    );
  }

  static appProblem(name: string, taken: ReadonlyMap<string, string> = new Map()) {
    const clashOf = (appName: string) => {
      const module = NewName.ownModuleOf(appName);
      const clash = NewName.#moduleClash(module, taken);
      return clash && `its own module would be lib/_${module}, and ${clash}`;
    };
    if (NewName.#appPattern.test(name)) return NewName.#refusal("app", name, clashOf(name));
    const form = name
      .toLowerCase()
      .replace(/^[^a-z]+|[^a-z0-9]+$/g, "")
      .replace(/[^a-z0-9]+/g, "-");
    return NewName.#refusal(
      "app",
      name,
      "it becomes a folder and part of a host name, so it takes lowercase letters, digits and single hyphens, starting with a letter",
      NewName.#appPattern.test(form) && !clashOf(form) ? form : null,
    );
  }

  static libProblem(name: string, taken: ReadonlyMap<string, string> = new Map()) {
    const clashOf = (libName: string) =>
      generatedLibNames.has(libName) ? NewName.#generatedClash(libName) : NewName.#moduleClash(libName, taken);
    if (NewName.#modulePattern.test(name)) return NewName.#refusal("lib", name, clashOf(name));
    const form = name.toLowerCase().replace(/^[^a-z]+|[^a-z0-9]/g, "");
    return NewName.#refusal(
      "lib",
      name,
      "each app that uses it declares a variable of that name, so it takes two or more letters and digits, starting with a lowercase letter",
      NewName.#modulePattern.test(form) && !clashOf(form) ? form : null,
    );
  }

  static assert(problem: string | null) {
    if (problem) throw new Error(problem);
  }

  static sysNames(type: "app" | "lib", names: readonly string[]) {
    return new Map(names.map((name) => [name.toLowerCase(), `${type}s/${name}`]));
  }

  //? The module already of this kind and name is left out: creating it again writes over it, as the CLI reference says.
  static async takenIn(sys: Sys, kind: NewModuleKind, name: string): Promise<Map<string, string>> {
    const root = `${sys.type}s/${sys.name}`;
    const manifest = `akan.${sys.type}.json`;
    const { libDeps = [] } = (await sys.exists(manifest))
      ? ((await sys.readJson(manifest)) as { libDeps?: string[] })
      : {};
    const others = (await ModuleLayout.modulesOf(sys.cwdPath)).filter(
      (module) => module.name !== name || module.kind !== (kind === "module" ? "database" : kind),
    );
    return new Map([
      ...NewName.sysNames("lib", libDeps),
      ...others.map((module): [string, string] => [module.name.toLowerCase(), `${root}/lib/${module.folder}`]),
    ]);
  }

  static async sampleModules(): Promise<Map<string, string>> {
    const sample = await ModuleLayout.foldersOf(path.join(devkitAssetDir("templates"), "appSample"));
    return new Map(
      sample.map(({ name, folder }) => [
        name.toLowerCase(),
        `the sample's lib/${folder} (--sample false leaves it out)`,
      ]),
    );
  }

  static #moduleClash(name: string, taken: ReadonlyMap<string, string>) {
    if (reservedWords.has(name)) return `"${name}" is a reserved word of JavaScript`;
    if (generatedNames.has(name)) return NewName.#generatedClash(name);
    //? Without case: two folders that differ only in it are one on macOS and Windows.
    const holder = taken.get(name.toLowerCase());
    return holder ? `"${name}" is the name of ${holder}` : null;
  }

  static #generatedClash(name: string) {
    return `the generated files already use "${name}"`;
  }

  static #refusal(kind: NewModuleKind | "app" | "lib", name: string, reason: string | null, form?: string | null) {
    return reason && `${JSON.stringify(name)} is no ${kind} name: ${reason}${form ? `. Use ${form}` : ""}`;
  }
}
