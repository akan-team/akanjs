import { isRecord, parseAkanI18nEnv, pathGetLoose } from "akanjs/common";

import { ModelDictInfo, ScalarDictInfo } from "./dictInfo";
import { DictionaryTree, type LocaleCoverage, type LocaleTexts } from "./dictionaryTree";
import type { DictModule } from "./locale";
import type { RootDictionary } from "./trans";

/** @internal */
export type DictionaryModuleKind = "model" | "scalar" | "service";

/** @internal */
export interface DictionaryModuleInfo {
  kind: DictionaryModuleKind;
  languages: string[];
}

/** @internal */
export interface LocaleGap {
  locale: string;
  total: number;
  missing: string[];
}

// The only path from `AkanServer` to the i18n tree: `makeTrans` keeps its root in a closure and `AkanLib` carries no
// dictionary. Registration runs when the server imports the generated `server.ts`, which re-exports `lib/dict.ts`.
/** @internal */
export class DictionaryRegistry {
  static readonly #roots: RootDictionary[] = [];
  static readonly #modules = new Map<string, DictionaryModuleInfo>();
  static #appTexts: Readonly<Record<string, LocaleTexts>> = {};

  /** Registration order is base → libs → app, matching `makeDictionary`, so a later root wins on conflict. */
  static register(root: RootDictionary, transMap: Record<string, DictModule<string, string>>) {
    DictionaryRegistry.#roots.push(root);
    for (const [refName, trans] of Object.entries(transMap))
      DictionaryRegistry.#modules.set(refName, {
        kind: DictionaryRegistry.#resolveKind(trans),
        languages: [...((trans.dict as { languages?: string[] }).languages ?? [])],
      });
  }

  static setAppTexts(texts: Readonly<Record<string, LocaleTexts>>) {
    DictionaryRegistry.#appTexts = texts;
  }

  /** The app's own text for a key, which a library's `translate` has no tree of: the app's file is merged into its own. */
  static getAppText(language: string, key: string): string | undefined {
    const texts = DictionaryRegistry.#appTexts[language];
    return (texts && Object.hasOwn(texts, key) && texts[key]) || undefined;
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

  /** How many texts each configured locale has; the rest are shown in the default locale. */
  static getLocaleCoverage(locales: string[] = parseAkanI18nEnv().locales): LocaleCoverage[] {
    return DictionaryTree.coverage(DictionaryRegistry.getRoot(), locales);
  }

  /** Flattened dotted paths of every leaf translation, e.g. `"user.signal.createUser.arg.data"`. */
  static getKeys(root: RootDictionary = DictionaryRegistry.getRoot()): string[] {
    const texts = Object.values(root).flatMap((models) => DictionaryTree.texts(models));
    return [...new Set(texts.map(({ key }) => key))].sort();
  }

  static hasKey(key: string): boolean {
    const [refName = "", ...path] = key.split(".");
    return DictionaryRegistry.getLanguages().some((language) => {
      const model = DictionaryRegistry.#roots.findLast((root) => root[language]?.[refName])?.[language]?.[refName];
      const node = path.length ? pathGetLoose(path.join("."), model, ".") : model;
      return isRecord(node) && typeof node.t === "string";
    });
  }

  /** Test-only reset; the registry is module-level global state. */
  static clear() {
    DictionaryRegistry.#roots.length = 0;
    DictionaryRegistry.#modules.clear();
    DictionaryRegistry.#appTexts = {};
  }

  static #resolveKind(trans: DictModule<string, string>): DictionaryModuleKind {
    if (trans.dict instanceof ModelDictInfo) return "model";
    if (trans.dict instanceof ScalarDictInfo) return "scalar";
    return "service";
  }
}
