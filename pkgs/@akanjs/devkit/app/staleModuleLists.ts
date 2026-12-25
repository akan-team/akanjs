import fs from "node:fs";
import path from "node:path";

//* `lib/cnst.ts`, `lib/dict.ts` and the rest of an app's or a lib's lists are written by a sync and ignored by git, so a
//* checkout leaves them naming a module it took away: every build fails on a file nobody wrote.
export class StaleModuleLists {
  static readonly #lists = ["cnst", "dict", "db", "srv", "st", "sig"];
  static readonly #generatedFile =
    /\b(apps|libs)[\\/]([^\\/\s]+)[\\/]lib[\\/](?:cnst|dict|db|srv|st|sig|usePage|useClient|useServer|__client[\\/][\w.-]+)\.ts\b/;
  static readonly #listed = /\bfrom "(\.\/[^"]+)"/g;

  /** What to run, for a build error that names a generated file of a scope whose lists name a module that is gone. */
  static hintFor(message: string, workspaceRoot: string): string | null {
    const [, container, name] = StaleModuleLists.#generatedFile.exec(message) ?? [];
    if (!container || !name) return null;
    const libDir = path.join(workspaceRoot, container, name, "lib");
    for (const list of StaleModuleLists.#lists) {
      const file = path.join(libDir, `${list}.ts`);
      const source = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      for (const [, specifier = ""] of source.matchAll(StaleModuleLists.#listed))
        if (!StaleModuleLists.#exists(path.join(libDir, specifier)))
          return `${container}/${name}/lib/${list}.ts is generated and still names ${specifier}, which is gone: run \`akan sync ${name}\`.`;
    }
    return null;
  }

  static #exists(target: string): boolean {
    return ["", ".ts", ".tsx", `${path.sep}index.ts`].some((suffix) => fs.existsSync(`${target}${suffix}`));
  }
}
