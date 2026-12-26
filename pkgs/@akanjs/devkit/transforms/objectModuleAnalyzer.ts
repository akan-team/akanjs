import fs from "node:fs";
import { readModuleSource } from "../util/moduleSource";
import { type ModuleExports, ObjectModule, type ObjectModuleFacts } from "./objectModule";
import { ThisFreeExports } from "./thisFreeExports";

export class ObjectModuleAnalyzer {
  readonly #facts = new Map<string, Promise<ObjectModuleFacts | null>>();
  readonly #exports = new Map<string, Promise<ModuleExports | null>>();
  readonly #thisFree = new Map<string, Promise<Set<string>>>();

  facts(file: string): Promise<ObjectModuleFacts | null> {
    const key = ObjectModuleAnalyzer.#keyOf(file);
    let facts = this.#facts.get(key);
    if (!facts) {
      facts = ObjectModuleAnalyzer.#text(file).then((source) => {
        if (source === null || !/\bexport\b/.test(source)) return null;
        try {
          return ObjectModule.read(source, file);
        } catch {
          return null;
        }
      });
      this.#facts.set(key, facts);
    }
    return facts;
  }

  exportsOf(file: string): Promise<ModuleExports | null> {
    const key = ObjectModuleAnalyzer.#keyOf(file);
    let exports = this.#exports.get(key);
    if (!exports) {
      exports = ObjectModuleAnalyzer.#text(file).then((source) =>
        source === null ? null : ObjectModule.exportsOf(source, file),
      );
      this.#exports.set(key, exports);
    }
    return exports;
  }

  thisFreeOf(file: string): Promise<Set<string>> {
    const key = ObjectModuleAnalyzer.#keyOf(file);
    let names = this.#thisFree.get(key);
    if (!names) {
      names = ObjectModuleAnalyzer.#text(file).then((source) => {
        if (source === null) return new Set<string>();
        try {
          return ThisFreeExports.read(source, file);
        } catch {
          return new Set<string>();
        }
      });
      this.#thisFree.set(key, names);
    }
    return names;
  }

  forget(files: Iterable<string>) {
    for (const file of files) {
      const key = ObjectModuleAnalyzer.#keyOf(file);
      this.#facts.delete(key);
      this.#exports.delete(key);
      this.#thisFree.delete(key);
    }
  }

  static #keyOf(file: string) {
    try {
      return fs.realpathSync.native(file);
    } catch {
      return file;
    }
  }

  static async #text(file: string): Promise<string | null> {
    try {
      return readModuleSource(file);
    } catch {
      return null;
    }
  }
}
