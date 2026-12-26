import { readFileSync } from "node:fs";
import path from "node:path";
import { readConfigFile } from "../util/typescript";
import type { TypecheckRecord } from "./typeChecker";

interface DeclaredOption {
  file: string;
  line: number;
  col: number;
}

//? `bun check` blames the tsconfig it was handed for an option one above it sets, and words the `paths` that replace
//? `baseUrl` from there: for an app that is a generated file nobody edits.
export class RemovedOptions {
  static readonly #removed = /^Option '(\w+)(?:=[^']*)?' has been removed/;
  static readonly #pathsHint = /("paths": \{"\*": \[")([^"]*)\/\*("\]\})/;

  static placed(record: TypecheckRecord, root: string): TypecheckRecord {
    const [, option] = record.message.match(RemovedOptions.#removed) ?? [];
    if (!record.file || !option) return record;
    const blamed = path.join(root, record.file);
    const declared = RemovedOptions.#declaredIn(blamed, option);
    if (!declared) return record;
    const message = record.message.replace(
      RemovedOptions.#pathsHint,
      (_, before: string, from: string, after: string) =>
        `${before}${RemovedOptions.#relative(declared.file, path.resolve(path.dirname(blamed), from))}/*${after}`,
    );
    const file = path.relative(root, declared.file).split(path.sep).join("/");
    return { ...record, file, line: declared.line, col: declared.col, message };
  }

  static #declaredIn(file: string, option: string, seen = new Set<string>()): DeclaredOption | null {
    if (seen.has(file)) return null;
    seen.add(file);
    const { config } = readConfigFile(file) as {
      config?: { extends?: string | string[]; compilerOptions?: { [option: string]: unknown } };
    };
    if (!config) return null;
    if (config.compilerOptions?.[option] !== undefined) {
      const before = (readFileSync(file, "utf8").split(new RegExp(`"${option}"\\s*:`))[0] ?? "").split("\n");
      return { file, line: before.length, col: (before.at(-1) ?? "").length + 1 };
    }
    for (const parent of [config.extends ?? []].flat().toReversed()) {
      if (!parent.startsWith(".")) continue;
      const parentFile = path.resolve(path.dirname(file), parent.endsWith(".json") ? parent : `${parent}.json`);
      const declared = RemovedOptions.#declaredIn(parentFile, option, seen);
      if (declared) return declared;
    }
    return null;
  }

  static #relative(tsconfig: string, dir: string) {
    const relative = path.relative(path.dirname(tsconfig), dir).split(path.sep).join("/");
    return relative.startsWith("..") ? relative : [".", relative].filter(Boolean).join("/");
  }
}
