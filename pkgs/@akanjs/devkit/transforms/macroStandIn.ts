import path from "node:path";
import { FileSys } from "../util/fileSys";

const macroImport = /(\bfrom )"([^"]+)"(?= with \{ type: "macro" \})/g;
const standInImport = /(\bfrom )"[^"]*\/\.akan\/macros\/[^"/]+\/([^"/]+)"(?= with \{ type: "macro" \})/g;
const posix = (file: string) => file.replaceAll("\\", "/");

//* Bun hands a macro's module to itself as `import('<path>')` with nothing escaped, so under a folder with an
//* apostrophe none loads, whether its import is relative, absolute or a file address. There a generated file takes its
//* macro from a file under the home folder that exports the module again.
export class MacroStandIn {
  static #home() {
    return Bun.env.HOME ?? Bun.env.USERPROFILE ?? "";
  }

  /** What to import `modulePath` by as a macro: `specifier` itself wherever Bun can load it. */
  static async specifierOf(modulePath: string, specifier: string): Promise<string> {
    if (!modulePath.includes("'") || MacroStandIn.refusalOf(modulePath)) return specifier;
    const folder = Bun.hash(path.dirname(modulePath)).toString(36);
    const file = path.join(MacroStandIn.#home(), ".akan", "macros", folder, path.basename(modulePath));
    await FileSys.writeTextAtomic(`${file}.ts`, `export * from ${JSON.stringify(posix(modulePath))};\n`);
    return posix(file);
  }

  static async rename(source: string, absPath: string): Promise<string> {
    if (!absPath.includes("'")) return source;
    const renamed = new Map<string, string>();
    for (const [, , specifier] of source.matchAll(macroImport))
      renamed.set(specifier, await MacroStandIn.specifierOf(path.resolve(path.dirname(absPath), specifier), specifier));
    return source.replace(macroImport, (_, from, specifier) => `${from}"${renamed.get(specifier)}"`);
  }

  /** `source` with its macro imports as the template wrote them, for a reader that knows them by their text. */
  static undone(source: string, absPath: string): string {
    const up = path.basename(path.dirname(absPath)) === "__client" ? ".." : ".";
    return source.replace(standInImport, (_, from, name) => `${from}"${up}/${name}"`);
  }

  static refusalOf(folder: string): string | null {
    const home = MacroStandIn.#home();
    if (!folder.includes("'") || (home && !home.includes("'"))) return null;
    return `The path of this workspace has an apostrophe, and Bun cannot load a macro from such a path. Akan's generated files use macros, so nothing builds here. Move the workspace to a folder without one: ${folder}`;
  }
}
