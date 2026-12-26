import { parseAkanI18nEnv, pathGetLoose } from "akanjs/common";
import { DictionaryRegistry } from "./dictionaryRegistry";
import type { DictionaryNode } from "./trans";

/** A missing key reads `undefined` (unlike `translate`, which echoes it); the root is snapshotted per instance. */
export class DictionaryLookup {
  readonly language: string;
  readonly #languages: readonly (readonly [string, Record<string, DictionaryNode>])[];
  constructor(language?: string) {
    const root = DictionaryRegistry.getRoot();
    this.language = language && root[language] ? language : (Object.keys(root).at(0) ?? "en");
    const inOrder = new Set([this.language, parseAkanI18nEnv().defaultLocale, ...Object.keys(root)]);
    this.#languages = [...inOrder].map((locale) => [locale, root[locale] ?? {}]);
  }

  text(key: string): string | undefined {
    return this.find(key)?.text;
  }

  /** The text and the language it is written in: the default locale's, or any other's, where the asked one has none. */
  find(key: string): { text: string; language: string } | undefined {
    for (const [language, models] of this.#languages) {
      const text = DictionaryLookup.#textIn(models, key);
      if (text) return { text, language };
    }
    return undefined;
  }

  /** A bare refName names the model node itself, which holds no text of its own — its label is `<refName>.modelName`. */
  static #textIn(models: Record<string, DictionaryNode>, key: string): string | undefined {
    const [refName, ...rest] = key.split(".");
    if (!refName) return undefined;
    const model = models[refName];
    const node = (rest.length ? pathGetLoose(rest, model) : model) as { t?: unknown } | null;
    const text = node?.t;
    return typeof text === "string" && text.length ? text : undefined;
  }
}
