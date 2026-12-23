import { parseAkanI18nEnv, pathGetLoose } from "akanjs/common";

import { ModelDictInfo, ScalarDictInfo } from "./dictInfo";
import type { DictModule } from "./locale";
import type { DictionaryNode, RootDictionary } from "./trans";

export type DictionaryModuleKind = "model" | "scalar" | "service";

export interface DictionaryModuleInfo {
  kind: DictionaryModuleKind;
  languages: string[];
}

export interface LocaleGap {
  locale: string;
  total: number;
  missing: string[];
}

// The only path from `AkanServer` to the i18n tree: `makeTrans` keeps its root in a closure and `AkanLib` carries no
// dictionary. Registration runs when the server imports the generated `server.ts`, which re-exports `lib/dict.ts`.
export class DictionaryRegistry {
  static readonly #roots: RootDictionary[] = [];
  static readonly #modules = new Map<string, DictionaryModuleInfo>();

  /** Registration order is base → libs → app, matching `makeDictionary`, so a later root wins on conflict. */
  static register(root: RootDictionary, transMap: Record<string, DictModule<string, string>>) {
    DictionaryRegistry.#roots.push(root);
    for (const [refName, trans] of Object.entries(transMap))
      DictionaryRegistry.#modules.set(refName, {
        kind: DictionaryRegistry.#resolveKind(trans),
        languages: [...((trans.dict as { languages?: string[] }).languages ?? [])],
      });
  }

  static getRoot(): RootDictionary {
    const merged = {} as RootDictionary;
    for (const root of DictionaryRegistry.#roots)
      for (const [language, models] of Object.entries(root))
        merged[language] = { ...(merged[language] ?? {}), ...models };
    return merged;
  }

  static getLanguages(): string[] {
    return [...new Set(DictionaryRegistry.#roots.flatMap((root) => Object.keys(root)))];
  }

  static getModules(): Record<string, DictionaryModuleInfo> {
    return Object.fromEntries([...DictionaryRegistry.#modules.entries()].map(([key, info]) => [key, { ...info }]));
  }

  /** Modules whose own locale tuple lacks a configured locale; their keys silently fall back to the default locale. */
  static getLocaleGaps(locales: string[] = parseAkanI18nEnv().locales): LocaleGap[] {
    const modules = [...DictionaryRegistry.#modules.entries()];
    return locales
      .map((locale) => ({
        locale,
        total: modules.length,
        missing: modules.filter(([, info]) => !info.languages.includes(locale)).map(([refName]) => refName),
      }))
      .filter((gap) => gap.missing.length);
  }

  /** Flattened dotted paths of every leaf translation, e.g. `"user.signal.createUser.arg.data"`. */
  static getKeys(root: RootDictionary = DictionaryRegistry.getRoot()): string[] {
    const keys = new Set<string>();
    for (const models of Object.values(root))
      for (const [refName, node] of Object.entries(models)) DictionaryRegistry.#collectKeys(refName, node, keys);
    return [...keys].sort();
  }

  static hasKey(key: string): boolean {
    const [refName = "", ...path] = key.split(".");
    return DictionaryRegistry.getLanguages().some((language) => {
      const model = DictionaryRegistry.#roots.findLast((root) => root[language]?.[refName])?.[language]?.[refName];
      const node = path.length ? pathGetLoose(path.join("."), model, ".") : model;
      return DictionaryRegistry.#isNode(node) && typeof node.t === "string";
    });
  }

  /** Test-only reset; the registry is module-level global state. */
  static clear() {
    DictionaryRegistry.#roots.length = 0;
    DictionaryRegistry.#modules.clear();
  }

  static #collectKeys(path: string, node: DictionaryNode, keys: Set<string>) {
    if (typeof node.t === "string") keys.add(path);
    Object.entries(node).forEach(([key, value]) => {
      if (key === "t" || !DictionaryRegistry.#isNode(value)) return;
      DictionaryRegistry.#collectKeys(`${path}.${key}`, value, keys);
    });
  }

  static #isNode(value: unknown): value is DictionaryNode {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  static #resolveKind(trans: DictModule<string, string>): DictionaryModuleKind {
    if (trans.dict instanceof ModelDictInfo) return "model";
    if (trans.dict instanceof ScalarDictInfo) return "scalar";
    return "service";
  }
}
