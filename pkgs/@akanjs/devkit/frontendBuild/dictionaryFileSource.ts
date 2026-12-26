import path from "node:path";
import { type AllDictionary, type Dictionary, Translator } from "akanjs/client";
import { type TextPart, textPartsOf } from "akanjs/common/textParts";
import type { App } from "../command";

interface DictionaryPageList {
  table: string;
  later: string[];
  late: Record<string, string[]>;
  lateErrors: Record<string, string[]>;
}

const isCounted = (part: TextPart) => typeof part !== "string" && !!part.kind;

//* What a dictionary file holds and how it is written: read by the page build (`DictionaryAssetBuilder`) and by the
//* CSR build (`CsrDictionaryFiles`).
//? A file of its own: the page build's sizing pulls the font tools in, which a CSR build has no use for.
export class DictionaryFileSource {
  static readonly apiPart = "api";

  //? The same module the root layout's macro evaluates in this process, so the asset and the RSC worker's copy agree.
  static async loadAll(app: App): Promise<AllDictionary | null> {
    const dictPath = path.resolve(app.cwdPath, "lib", "dict.ts");
    if (!(await Bun.file(dictPath).exists())) return null;
    const { getAllDictionary } = (await import(dictPath)) as { getAllDictionary?: () => AllDictionary };
    return getAllDictionary ? getAllDictionary() : null;
  }

  /** One locale's texts, with the default locale's where it has none: a page reads one locale's file. */
  static ofLocale(allDictionary: AllDictionary, lang: string, defaultLocale: string): Dictionary {
    const filled = Translator.fillFromDefault(allDictionary, lang, defaultLocale);
    if (lang === defaultLocale) return filled;
    return DictionaryFileSource.#marked(filled, allDictionary[lang] ?? {}, defaultLocale) as Dictionary;
  }

  //? "21 items" and "21 товар": a text that counts names the language it is written in, where it is not the page's.
  static #marked(filled: Record<string, unknown>, own: Record<string, unknown>, lang: string) {
    const marked: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(filled)) {
      const ownValue = own[key];
      if (!DictionaryFileSource.#isNode(value)) marked[key] = value;
      else {
        const ownNode = DictionaryFileSource.#isNode(ownValue) ? ownValue : {};
        marked[key] = DictionaryFileSource.#marked(value, ownNode, lang);
      }
    }
    if (own.t !== undefined || typeof filled.t !== "string" || marked["@lang"]) return marked;
    const counts = textPartsOf(filled.t).some(isCounted);
    return counts ? { ...marked, "@lang": lang } : marked;
  }

  //? An endpoint's own label stays with the page: apps show `l("<model>.signal.<endpoint>")` as a button's text.
  static splitApi(dictionary: Dictionary): { page: Dictionary; api: Dictionary } {
    const page: Dictionary = {};
    const api: Dictionary = {};
    for (const [refName, node] of Object.entries(dictionary)) {
      const signal = node.signal;
      if (!DictionaryFileSource.#isNode(signal)) {
        page[refName] = node;
        continue;
      }
      const pageSignal: Record<string, unknown> = {};
      const apiSignal: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(signal)) {
        if (!DictionaryFileSource.#isNode(entry)) {
          pageSignal[key] = entry;
          continue;
        }
        const { desc, arg, ...label } = entry;
        pageSignal[key] = label;
        if (desc !== undefined || arg !== undefined)
          apiSignal[key] = { ...(desc === undefined ? {} : { desc }), ...(arg === undefined ? {} : { arg }) };
      }
      page[refName] = { ...node, signal: pageSignal };
      if (Object.keys(apiSignal).length) api[refName] = { signal: apiSignal };
    }
    return { page, api };
  }

  static #isNode(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  //? A string for JSON.parse, not an object literal: engines parse the JSON grammar faster than a JS expression.
  static of(
    lang: string,
    dictionary: object,
    parts?: Record<string, string>,
    { table, groups, later, part }: { table?: string; groups?: string[]; later?: string[]; part?: string } = {},
  ): string {
    const lines = [
      `export const lang = ${JSON.stringify(lang)};\n`,
      parts ? `export const parts = ${JSON.stringify(parts)};\n` : "",
      table ? `export const table = ${JSON.stringify(table)};\n` : "",
      groups ? `export const groups = ${JSON.stringify(groups)};\n` : "",
      later?.length ? `export const later = ${JSON.stringify(later)};\n` : "",
      part ? `export const part = ${JSON.stringify(part)};\n` : "",
    ];
    return `${lines.join("")}export default JSON.parse(${JSON.stringify(JSON.stringify(dictionary))});\n`;
  }

  //? What a page loads after its own files, none of it a text itself.
  static listOf(lang: string, list: DictionaryPageList): string {
    return Object.entries({ lang, ...list })
      .map(([name, value]) => (Object.keys(value).length ? `export const ${name} = ${JSON.stringify(value)};\n` : ""))
      .join("");
  }
}
