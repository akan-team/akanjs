import path from "node:path";
import { CliError } from "@akanjs/devkit/command";
import type { GitChange } from "@akanjs/devkit/workspace/gitStatus";

export type VerifyTargetType = "app" | "lib" | "pkg";

export interface VerifyTarget {
  type: VerifyTargetType;
  name: string;
  dir: string;
  /** Changed files under `dir`, relative to the workspace root; empty means the whole target. */
  files: string[];
  /** Unchanged, but uses a changed lib: typechecked, not linted or built. */
  dependent?: boolean;
}

export interface VerifyNames {
  apps: string[];
  libs: string[];
  pkgs: string[];
}

export class VerifyScope {
  constructor(readonly targets: VerifyTarget[]) {}

  get touchesTsx() {
    return this.targets.some((target) => target.files.some((file) => file.endsWith(".tsx")));
  }

  get changedFiles() {
    return new Set(this.targets.flatMap((target) => target.files));
  }

  get changedLibs() {
    return this.targets.filter((target) => target.type === "lib" && target.files.length).map((target) => target.name);
  }

  withDependents(names: VerifyNames, libDeps: Map<string, string[]>): VerifyScope {
    const affected = new Set(this.changedLibs);
    if (!affected.size) return this;
    const known = VerifyScope.#knownTargets(names).filter((target) => target.type !== "pkg");
    const pulled = new Set<VerifyTarget>();
    for (let grew = true; grew;) {
      grew = false;
      for (const target of known) {
        if (pulled.has(target) || !(libDeps.get(target.dir) ?? []).some((lib) => affected.has(lib))) continue;
        pulled.add(target);
        if (target.type === "lib") affected.add(target.name);
        grew = true;
      }
    }
    const inScope = new Set(this.targets.map((target) => target.dir));
    const dependents = known
      .filter((target) => pulled.has(target) && !inScope.has(target.dir))
      .map((target) => ({ ...target, dependent: true }));
    return new VerifyScope([...this.targets, ...dependents]);
  }

  //? Read from the sources, not the git-ignored synced manifest: a pull can add an import no sync has recorded yet,
  //? and a type-only import, which the manifest leaves out, still breaks the typecheck.
  static async libDepsIn(workspaceRoot: string, { apps, libs }: VerifyNames): Promise<Map<string, string[]>> {
    const dirs = [...apps.map((name) => `apps/${name}`), ...libs.map((name) => `libs/${name}`)];
    return new Map(
      await Promise.all(dirs.map(async (dir) => [dir, await VerifyScope.#libImportsIn(workspaceRoot, dir)] as const)),
    );
  }

  static async #libImportsIn(workspaceRoot: string, dir: string) {
    const libs = new Set<string>();
    const cwd = path.join(workspaceRoot, dir);
    //? Asked for here: a command that takes a name alone must not wait for the compiler.
    const { importedFilesOf } = await import("@akanjs/devkit/util/typescript");
    for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan({ cwd })) {
      if (/(^|[\\/])(node_modules|dist)[\\/]/.test(file)) continue;
      const text = await Bun.file(path.join(cwd, file)).text();
      if (!text.includes("@libs/")) continue;
      for (const fileName of importedFilesOf(text)) {
        const lib = fileName.startsWith("@libs/") ? fileName.split("/")[1] : undefined;
        if (lib && `libs/${lib}` !== dir) libs.add(lib);
      }
    }
    return [...libs];
  }

  static resolve(changes: GitChange[], names: VerifyNames, requested: string[] = []): VerifyScope {
    const known = VerifyScope.#knownTargets(names);
    const changedFilesOf = (dir: string) =>
      changes.filter((change) => change.file.startsWith(`${dir}/`)).map((change) => change.file);
    if (requested.length) {
      const targets = requested.map((name) => {
        const target = known.find((candidate) => candidate.name === name);
        if (!target) throw new CliError("unknownTarget", `${name} is not an app, library or package of this workspace`);
        return { ...target, files: changedFilesOf(target.dir) };
      });
      return new VerifyScope(targets);
    }
    const targets = known
      .map((target) => ({ ...target, files: changedFilesOf(target.dir) }))
      .filter((target) => target.files.length > 0);
    return new VerifyScope(targets);
  }

  //? What the typecheck of every app and lib reads from the workspace root.
  static readonly #rootInputs = new Set(["package.json", "bun.lock", "tsconfig.json", "bunfig.toml"]);

  /** Of a change to such a root file alone, which is in no target: every app and lib, typechecked as a dependent is. */
  orReadersOf(changes: GitChange[], names: VerifyNames): VerifyScope {
    if (this.targets.length || !changes.some(({ file }) => VerifyScope.#rootInputs.has(file))) return this;
    const readers = VerifyScope.#knownTargets(names).filter((target) => target.type !== "pkg");
    return new VerifyScope(readers.map((target) => ({ ...target, dependent: true })));
  }

  static #knownTargets({ apps, libs, pkgs }: VerifyNames): VerifyTarget[] {
    return [
      ...apps.map((name) => ({ type: "app" as const, name, dir: `apps/${name}`, files: [] })),
      ...libs.map((name) => ({ type: "lib" as const, name, dir: `libs/${name}`, files: [] })),
      ...pkgs.map((name) => ({ type: "pkg" as const, name, dir: `pkgs/${name}`, files: [] })),
    ];
  }
}
