import type { Dictionary } from "akanjs/client";
import { dictionaryTextGroupOf } from "akanjs/client/dictionaryTextGroup";
import { DictionaryTextKinds } from "../routeAnalysis/dictionaryTextKinds";

type Node = Record<string, unknown>;

//* A page dictionary cut into the groups its files are packed from (`dictionaryTextGroupOf`), and put together again.
export class DictionaryTextGroups {
  //? A text, and the language a text taken from another locale is written in (`DictionaryFileSource.ofLocale`).
  static readonly #textKeys = new Set<string | undefined>(["t", "@lang"]);

  static of(page: Dictionary): Dictionary {
    const groups: Dictionary = DictionaryTextGroups.#node();
    for (const [module, node] of Object.entries(page)) {
      groups[module] = DictionaryTextGroups.#node();
      DictionaryTextGroups.#cut(node, [], (path, value) => {
        const isText = DictionaryTextGroups.#textKeys.has(path.at(-1)) && typeof value === "string";
        const group = isText ? dictionaryTextGroupOf([module, ...path.slice(0, -1)].join(".")) : "";
        DictionaryTextGroups.#put((groups[group || module] ??= DictionaryTextGroups.#node()), path, value);
      });
    }
    return groups;
  }

  static assemble(groups: Dictionary, held: readonly string[]): Dictionary {
    const dictionary: Dictionary = DictionaryTextGroups.#node();
    for (const group of held) {
      const node = groups[group];
      if (!node) continue;
      const module = (dictionary[DictionaryTextKinds.moduleOf(group)] ??= DictionaryTextGroups.#node());
      DictionaryTextGroups.#cut(node, [], (path, value) => DictionaryTextGroups.#put(module, path, value));
    }
    return dictionary;
  }

  static #cut(node: Node, path: string[], put: (path: string[], value: unknown) => void) {
    for (const [key, value] of Object.entries(node))
      if (DictionaryTextGroups.#isNode(value)) DictionaryTextGroups.#cut(value, [...path, key], put);
      else put([...path, key], value);
  }

  static #put(root: Node, path: readonly string[], value: unknown) {
    let node = root;
    for (const key of path.slice(0, -1)) node = (node[key] ??= DictionaryTextGroups.#node()) as Node;
    node[path.at(-1) ?? ""] = value;
  }

  //? Without a prototype: a text under a key such as `constructor` would be written into what every object inherits.
  static #node<T extends object = Node>() {
    return Object.create(null) as T;
  }

  static #isNode(value: unknown): value is Node {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
}
