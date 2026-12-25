import path from "node:path";
import { repoRoot, ts } from "./docsSamples";

const locals =
  'import * as React from "react";\ndeclare const req: Request, res: Response, tag: React.AllHTMLAttributes<Element>;\n';
const uses: ((name: string) => string)[] = [
  (name) => `${name};`,
  (name) => `React.${name};`,
  (name) => `tag.${name};`,
  (name) => `null as unknown as ${name};`,
  (name) => `null as unknown as React.${name};`,
];
//? A type named without its type arguments is a type all the same.
const lacksTypeArguments = new Set([2314, 2707]);

export class ForeignNames {
  static in(names: string[]) {
    const declared = ForeignNames.#declaredByPlatform(names);
    return new Set(names.filter((name) => declared.has(name) || ForeignNames.#isOfWireOrDatabase(name)));
  }

  static #declaredByPlatform(names: string[]) {
    const configPath = path.join(repoRoot, "tsconfig.json");
    const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
    const { options } = ts.parseJsonConfigFileContent({ ...config, files: [] }, ts.sys, repoRoot, {}, configPath);
    const host = ts.createCompilerHost(options);
    const files = new Map(
      names.flatMap((name, idx) =>
        uses.map((use, at) => [path.join(repoRoot, `__docsNames__/${idx}.${at}.ts`), { name, code: use(name) }]),
      ),
    );
    const { getSourceFile } = host;
    host.getSourceFile = (file, target, ...rest) => {
      const code = files.get(file)?.code;
      return code ? ts.createSourceFile(file, `${locals}${code}`, target) : getSourceFile(file, target, ...rest);
    };
    const program = ts.createProgram([...files.keys()], options, host);
    const isValid = (file: string) => {
      const source = program.getSourceFile(file);
      return [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)].every(({ code }) =>
        lacksTypeArguments.has(code),
      );
    };
    return new Set([...files].flatMap(([file, { name }]) => (isValid(file) ? [name] : [])));
  }

  //? A setting of a database or a field of a protocol: of ours only a metric, `akan_…`, and a tool are written like_this.
  static #isOfWireOrDatabase(name: string) {
    if (!/^[a-z]+(_[a-z\d]+)+$/.test(name) || name.startsWith("akan_")) return false;
    const tool = ["git", "-C", repoRoot, "grep", "-qF", `name: "${name}"`, "--", "pkgs", "libs"];
    return Bun.spawnSync(tool).exitCode === 1;
  }
}
