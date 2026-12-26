import { isRecord } from "akanjs/common";
import { type TextPart, textPartsOf } from "akanjs/common/textParts";
import type { DictionaryNode, RootDictionary } from "./trans";

/** One language's texts by dotted key, as an app's `lib/__locale/<lang>.json` holds them. */
export type LocaleTexts = Readonly<Record<string, string>>;

/** @internal */
export interface TextCount {
  written: number;
  total: number;
}

/** @internal */
export interface LocaleCoverage {
  locale: string;
  /** What a visitor or an administrator can meet. */
  texts: TextCount;
  /** What describes endpoints and their arguments: read by the API docs, MCP clients and the agent. */
  api: TextCount;
}

const isCounted = (part: TextPart) => typeof part !== "string" && !!part.kind;

interface TreeText {
  /** Apart, for a name may hold a dot of its own: `llmModel.gpt-5.6`. */
  path: string[];
  key: string;
  text: string;
}

/** @internal The texts of a dictionary tree by key, and an app's own written over them. */
export class DictionaryTree {
  static texts(models: Record<string, unknown>): TreeText[] {
    const texts: TreeText[] = [];
    const collect = (node: Record<string, unknown>, path: string[]) => {
      if (typeof node.t === "string") texts.push({ path, key: path.join("."), text: node.t });
      for (const [name, value] of Object.entries(node))
        if (name !== "t" && isRecord(value)) collect(value, [...path, name]);
    };
    for (const [refName, node] of Object.entries(models)) if (isRecord(node)) collect(node, [refName]);
    return texts;
  }

  static isApiText(path: readonly string[]): boolean {
    return path[1] === "signal" && (path[3] === "desc" || path[3] === "arg");
  }

  /** A key no dictionary has is passed over: `akan sync` refuses it. */
  static write(root: RootDictionary, textsByLocale: Readonly<Record<string, LocaleTexts>>) {
    const paths = new Map(
      Object.values(root)
        .flatMap((models) => DictionaryTree.texts(models))
        .map(({ key, path }) => [key, path]),
    );
    for (const [locale, texts] of Object.entries(textsByLocale)) {
      root[locale] ??= {};
      for (const [key, text] of Object.entries(texts)) {
        const path = paths.get(key);
        if (path && text) DictionaryTree.#nodeAt(root[locale], path).t = text;
      }
    }
  }

  /** The default locale's tree with what it lacks lent by the others: a page has nothing else to fall back to. */
  static lent(root: RootDictionary, defaultLocale: string): RootDictionary {
    const filled = structuredClone(root[defaultLocale] ?? {});
    const own = new Set(DictionaryTree.texts(filled).flatMap(({ key, text }) => (text ? [key] : [])));
    for (const [locale, models] of Object.entries(root))
      for (const { key, path, text } of locale === defaultLocale ? [] : DictionaryTree.texts(models)) {
        if (!text || own.has(key)) continue;
        own.add(key);
        const counted = textPartsOf(text).some(isCounted) ? { "@lang": locale } : {};
        Object.assign(DictionaryTree.#nodeAt(filled, path), { t: text }, counted);
      }
    return { ...root, [defaultLocale]: filled };
  }

  static coverage(root: RootDictionary, locales: readonly string[]): LocaleCoverage[] {
    const written = Object.values(root).map((models) => DictionaryTree.texts(models).filter(({ text }) => text));
    const every = new Map(written.flat().map(({ key, path }) => [key, DictionaryTree.isApiText(path)]));
    return locales.map((locale) => {
      const own = new Set(DictionaryTree.texts(root[locale] ?? {}).flatMap(({ key, text }) => (text ? [key] : [])));
      const count = (isApi: boolean): TextCount => {
        const keys = [...every].flatMap(([key, api]) => (api === isApi ? [key] : []));
        return { written: keys.filter((key) => own.has(key)).length, total: keys.length };
      };
      return { locale, texts: count(false), api: count(true) };
    });
  }

  static #nodeAt(models: Record<string, DictionaryNode>, path: readonly string[]): DictionaryNode {
    return path.reduce<DictionaryNode>((node, name) => {
      if (!Object.hasOwn(node, name)) node[name] = {};
      return node[name] as DictionaryNode;
    }, models);
  }
}
