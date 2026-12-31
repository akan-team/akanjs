import fs from "node:fs";
import path from "node:path";

//* `lib/cnst.ts`, `lib/dict.ts` and the rest of an app's or a lib's lists are written by a sync and ignored by git, so a
//* checkout leaves them naming a module it took away: every build fails on a file nobody wrote.
/** @internal */
export class StaleModuleLists {
  static readonly #lists = ["cnst", "dict", "db", "srv", "st", "sig"];
  static readonly #generatedFile =
    /\b(apps|libs)[\\/]([^\\/\s]+)[\\/]lib[\\/](?:cnst|dict|db|srv|st|sig|usePage|useClient|useServer|__client[\\/][\w.-]+)\.ts\b/;
  static readonly #listed = /\bfrom "(\.\/[^"]+)"/g;

  /** The error, with what to run where it names a generated file of a scope whose lists name a module that is gone. */
  static explained(message: string, workspaceRoot: string): string {
    const hint = StaleModuleLists.#hintFor(message, workspaceRoot);
    return hint ? `${message}\n${hint}` : message;
  }

  static #hintFor(message: string, workspaceRoot: string): string | null {
    const [, container, name] = StaleModuleLists.#generatedFile.exec(message) ?? [];
    if (!container || !name) return null;
    const scope = path.join(workspaceRoot, container, name);
    const libDir = path.join(scope, "lib");
    const isLibGone = container === "libs" && !fs.existsSync(path.join(scope, "akan.config.ts"));
    for (const list of StaleModuleLists.#lists) {
      const file = path.join(libDir, `${list}.ts`);
      const source = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      for (const [, specifier = ""] of source.matchAll(StaleModuleLists.#listed))
        if (!StaleModuleLists.#exists(path.join(libDir, specifier)))
          return isLibGone
            ? `libs/${name} is gone but for its generated files: run \`akan sync ${StaleModuleLists.#appOf(workspaceRoot)}\`.`
            : `${container}/${name}/lib/${list}.ts is generated and still names ${specifier}, which is gone: run \`akan sync ${name}\`.`;
    }
    return null;
  }

  //? A sync of the lib itself is refused, as it is no lib any more; one of an app drops what the app's lists name of it.
  static #appOf(workspaceRoot: string): string {
    const appsDir = path.join(workspaceRoot, "apps");
    const entries = fs.existsSync(appsDir) ? fs.readdirSync(appsDir) : [];
    const [app, ...others] = entries.filter((name) => fs.existsSync(path.join(appsDir, name, "akan.config.ts")));
    return app && !others.length ? app : "<app>";
  }

  static #exists(target: string): boolean {
    return ["", ".ts", ".tsx", `${path.sep}index.ts`].some((suffix) => fs.existsSync(`${target}${suffix}`));
  }
}
