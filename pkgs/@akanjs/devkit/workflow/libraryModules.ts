import { capitalize, moduleFolderOf, type ModuleKind } from "akanjs/common";
import type { Sys } from "../command";
import { ModuleLayout } from "../workspace/moduleLayout";
import type { LibInfo } from "../workspace/scanInfo";
import type { NewModuleKind } from "./newName";

interface LibraryModule {
  lib: string;
  kind: ModuleKind;
  name: string;
}

export class LibraryModules {
  readonly libs: readonly string[];
  readonly #infos: readonly LibInfo[];
  readonly #modules: readonly LibraryModule[];

  constructor(infos: readonly LibInfo[]) {
    this.#infos = infos;
    this.libs = infos.map(({ name }) => name);
    this.#modules = infos.flatMap((info) => [
      ...info.getScalarModules().map((name) => ({ lib: info.name, kind: "scalar" as const, name })),
      ...info.getServiceModules().map((name) => ({ lib: info.name, kind: "service" as const, name })),
      ...info.getDatabaseModules().map((name) => ({ lib: info.name, kind: "database" as const, name })),
    ]);
  }

  //? Scanned afresh: `akan.app.json` is missing from a fresh clone and does not know an import written since the last sync.
  static async of(sys: Sys) {
    const scanInfo = await sys.scan({ write: false, refresh: true });
    return new LibraryModules([...scanInfo.getLibInfos().values()]);
  }

  /** The libraries whose model of this name a new module extends, in the order the generated `lib.*.ts` spread them. */
  extendedBy(name: string): string[] {
    return this.#infos.filter(({ file }) => file.constant.databases.has(name)).map((info) => info.name);
  }

  takenBy(kind: NewModuleKind, name: string): Map<string, string> {
    const isExtended = (module: LibraryModule) =>
      kind === "module" && module.kind === "database" && module.name === name;
    const unrelated = kind === "module" ? this.#unrelatedHoldersOf(name) : null;
    return new Map([
      ...this.#modules
        .filter((module) => !isExtended(module))
        .map((module): [string, string] => [module.name.toLowerCase(), LibraryModules.#holderOf(module, kind)]),
      ...(unrelated ? ([[name.toLowerCase(), unrelated]] as const) : []),
    ]);
  }

  //? A model extends the first library's in place, so each later library has to build on that one; a server refuses the rest.
  #unrelatedHoldersOf(name: string) {
    const [first, ...later] = this.extendedBy(name);
    const other = this.#infos.find((info) => later.includes(info.name) && !info.getLibs().includes(first ?? ""));
    if (!first || !other) return null;
    return `both libs/${first}/lib/${name} and libs/${other.name}/lib/${name}, and no app can use two models of one name unless one extends the other. Have one of them extend the other, or rename it in its library`;
  }

  //? An app that uses nothing of a library gets none of its modules, so a module of that name is the app's alone.
  static async unusedHolderOf(sys: Sys, name: string, used: readonly string[]) {
    const others = (await sys.workspace.getLibs()).filter((lib) => lib !== sys.name && !used.includes(lib));
    for (const lib of others) {
      const modules = await ModuleLayout.modulesOf(`${sys.workspace.workspaceRoot}/libs/${lib}`, "database");
      if (modules.some((module) => module.name === name)) return lib;
    }
    return null;
  }

  static #holderOf({ lib, kind, name }: LibraryModule, newKind: NewModuleKind) {
    const folder = `libs/${lib}/lib/${moduleFolderOf(kind, name)}`;
    if (kind === "service") return `${folder}. Use it as srv.${lib}.${capitalize(name)}Service, or choose another name`;
    if (kind === "scalar") return `${folder}. Use it as cnst.${lib}.${capitalize(name)}, or choose another name`;
    return newKind === "module"
      ? `${folder}, in other letters. Use ${name} to extend it, or choose another name`
      : `${folder}. Extend that model with create-module ${name}, or choose another name`;
  }
}
