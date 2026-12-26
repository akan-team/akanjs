import { readFileSync } from "node:fs";
import path from "node:path";
import { readConfigFile } from "../util/typescript";
import type { TypecheckRecord } from "./typeChecker";

interface DeclaredOption {
  file: string;
  line: number;
  col: number;
  value: unknown;
}

//? `bun check` blames the tsconfig it was handed for an option one above it sets, and words the `paths` that replace
//? `baseUrl` from there: for an app that is a generated file nobody edits.
export class RemovedOptions {
  static readonly #removed = /^Option '(\w+)(?:=[^']*)?' has been removed/;
  static readonly #pathsHint = /("paths": \{"\*": \[")([^"]*)\/\*("\]\})/;
  static readonly #barePath = "TS5090";

  static placed(record: TypecheckRecord, root: string): TypecheckRecord[] {
    if (!record.file) return [record];
    const blamed = path.join(root, record.file);
    if (record.code === RemovedOptions.#barePath) return RemovedOptions.#barePathsOf(record, blamed, root);
    const [, option] = record.message.match(RemovedOptions.#removed) ?? [];
    const declared = option ? RemovedOptions.#declaredIn(blamed, option) : null;
    if (!declared) return [record];
    const message = record.message.replace(
      RemovedOptions.#pathsHint,
      (_, before: string, from: string, after: string) =>
        `${before}${RemovedOptions.#relative(declared.file, path.resolve(path.dirname(blamed), from))}/*${after}`,
    );
    const { line, col } = declared;
    return [{ ...record, file: RemovedOptions.#nameOf(root, declared.file), line, col, message }];
  }

  //? Each path is resolved from `baseUrl` as long as one is set, and from the tsconfig itself once it is gone.
  static #barePathsOf(record: TypecheckRecord, blamed: string, root: string): TypecheckRecord[] {
    const declared = RemovedOptions.#declaredIn(blamed, "paths");
    if (!declared || declared.file === blamed) return [record];
    const base = RemovedOptions.#declaredIn(blamed, "baseUrl");
    const from = base ? path.resolve(path.dirname(base.file), String(base.value)) : path.dirname(declared.file);
    const bare = Object.values(declared.value as Record<string, unknown>)
      .flat()
      .filter((target) => typeof target === "string")
      .filter((target) => !path.isAbsolute(target) && !/^\.\.?(?:[\\/]|$)/.test(target));
    const text = readFileSync(declared.file, "utf8");
    const start = text.search(/"paths"\s*:/);
    const places = [...new Set(bare)].map((target) => {
      const { line, col } = RemovedOptions.#placeOf(text, text.indexOf(JSON.stringify(target), start));
      const written = RemovedOptions.#relative(declared.file, path.resolve(from, target));
      const message = `Non-relative paths are not allowed. Write ${JSON.stringify(written)}.`;
      return { ...record, file: RemovedOptions.#nameOf(root, declared.file), line, col, message };
    });
    return places.length ? places : [record];
  }

  static #nameOf(root: string, file: string) {
    return path.relative(root, file).split(path.sep).join("/");
  }

  static #placeOf(text: string, idx: number) {
    const before = text.slice(0, Math.max(idx, 0)).split("\n");
    return { line: before.length, col: (before.at(-1) ?? "").length + 1 };
  }

  static #declaredIn(file: string, option: string, seen = new Set<string>()): DeclaredOption | null {
    if (seen.has(file)) return null;
    seen.add(file);
    const { config } = readConfigFile(file) as {
      config?: { extends?: string | string[]; compilerOptions?: { [option: string]: unknown } };
    };
    if (!config) return null;
    if (config.compilerOptions?.[option] !== undefined) {
      const text = readFileSync(file, "utf8");
      const place = RemovedOptions.#placeOf(text, text.search(new RegExp(`"${option}"\\s*:`)));
      return { file, ...place, value: config.compilerOptions[option] };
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
