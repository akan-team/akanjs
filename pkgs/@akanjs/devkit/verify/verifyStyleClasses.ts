import { existsSync } from "node:fs";
import path from "node:path";
import type { LintDiagnostic } from "../lint/linter";
import { daisyuiComponentClass } from "../lint/plugin/rules/noDaisyuiLegacyClass";

export class VerifyStyleClasses {
  static readonly #rule = "akan/no-daisyui-legacy-class";
  static readonly #comment = /\/\*[\s\S]*?\*\//g;
  static readonly #classSelector = /\.((?:\\.|[\w-])+)/g;
  static readonly #utility = /@utility\s+([\w-]+)/g;
  static readonly #tokenSeparator = /[\s"'`{}()[\],]+/;

  static classesDefinedIn(css: string): Set<string> {
    const text = css.replace(VerifyStyleClasses.#comment, "");
    const names = new Set<string>();
    for (const [, name] of text.matchAll(VerifyStyleClasses.#classSelector))
      if (name) names.add(name.replaceAll("\\", ""));
    for (const [, name] of text.matchAll(VerifyStyleClasses.#utility)) if (name) names.add(name);
    return names;
  }

  //? A warning only: the colour-slot error stays, as the commit hook's lint run reports it whatever the CSS says.
  static async dropDefined(root: string, diagnostics: LintDiagnostic[], cssDirs: string[]) {
    const flagged = diagnostics.filter(
      (diagnostic) => diagnostic.severity === "warning" && diagnostic.category === VerifyStyleClasses.#rule,
    );
    if (!flagged.length) return diagnostics;
    const defined = await VerifyStyleClasses.#definedClasses(root, cssDirs);
    if (!defined.size) return diagnostics;
    const sources = new Map<string, Buffer | null>();
    const dropped = new Set<LintDiagnostic>();
    for (const diagnostic of flagged) {
      const { path: file, bytes } = diagnostic.location ?? {};
      if (!file || !bytes) continue;
      const absolute = path.resolve(root, file);
      if (!sources.has(absolute))
        sources.set(absolute, existsSync(absolute) ? Buffer.from(await Bun.file(absolute).arrayBuffer()) : null);
      const span =
        sources
          .get(absolute)
          ?.subarray(bytes.offset, bytes.offset + bytes.length)
          .toString("utf8") ?? "";
      const legacy = span
        .split(VerifyStyleClasses.#tokenSeparator)
        .filter((token) => token && daisyuiComponentClass.test(token));
      if (legacy.length && legacy.every((token) => defined.has(VerifyStyleClasses.#classNameOf(token))))
        dropped.add(diagnostic);
    }
    return dropped.size ? diagnostics.filter((diagnostic) => !dropped.has(diagnostic)) : diagnostics;
  }

  static #classNameOf(token: string) {
    return token.replace(/^.*:/, "").replace(/^!|!$/g, "").replace(/\/.*$/, "");
  }

  static async #definedClasses(root: string, dirs: string[]): Promise<Set<string>> {
    const names = new Set<string>();
    for (const dir of new Set(dirs)) {
      const cwd = path.join(root, dir);
      if (!existsSync(cwd)) continue;
      for await (const file of new Bun.Glob("**/*.css").scan({ cwd })) {
        if (file.split(/[\\/]/).includes("node_modules")) continue;
        for (const name of VerifyStyleClasses.classesDefinedIn(await Bun.file(path.join(cwd, file)).text()))
          names.add(name);
      }
    }
    return names;
  }
}
