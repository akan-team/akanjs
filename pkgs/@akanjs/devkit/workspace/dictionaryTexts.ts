import path from "node:path";
import { pathToFileURL } from "node:url";
import { interpolateTranslation } from "akanjs/common";
import { type TextPart, textPartsOf } from "akanjs/common/textParts";
import type { RootDictionary } from "akanjs/dictionary";
import { DictionaryTree, type LocaleCoverage } from "akanjs/dictionary/dictionaryTree";
import { CliError } from "../util/cliError";
import { nearestName } from "../util/nearestName";
import { noInstall } from "../util/noInstall";
import { LocaleFiles, type LocaleTextsByLang } from "./localeFiles";

/** The texts under one key, by language. */
type KeyTexts = ReadonlyMap<string, string>;

interface FileProblem {
  lang: string;
  key: string;
  /** The values written that the text is not given, or `null` where the key itself is unknown. */
  strays: { names: string[]; known: string[] } | null;
}

interface TextNames {
  names: Set<string>;
  unread: string[];
  /** The dates of the text, as they are written. */
  dates: string[];
  /** The selectors of each `plural` of the text. */
  plurals: string[][];
}

//* The texts an app or a library shows, by key: what its dictionaries hold, and an app's own files over them.
export class DictionaryTexts {
  static readonly #timeoutMs = 10_000;
  static readonly #listed = 10;
  //? What ICU MessageFormat knows, or anything with a form; `{ id, name }` in a sentence about code is no try at one.
  static readonly #formatted =
    /^\s*[^\s{},]+\s*,(?:\s*(?:number|plural|select|selectordinal|date|time|ordinal|spellout|duration)\s*(?:,|$)|[^{}:]*\{)/i;
  static readonly #ownForms = ["zero", "one", "two", "few", "many"];
  static readonly #everyForm = `{n, plural, ${[...DictionaryTexts.#ownForms, "other"].map((form) => `${form} {${form}}`).join(" ")}}`;
  static readonly #formsByLang = new Map<string, ReadonlyMap<number, string>>();
  static readonly #name = /^\s*([\p{L}_$][\p{L}\p{N}_$.]*)\s*$/u;
  //? `l.rich` gives every text its line break, so a language may write one where another needs none.
  static readonly #given = "br";
  readonly #written: ReadonlyMap<string, KeyTexts>;
  readonly #files: LocaleTextsByLang;
  readonly #all: RootDictionary;

  constructor(written: RootDictionary, files: LocaleTextsByLang = {}) {
    this.#written = DictionaryTexts.#byKey(written);
    this.#files = files;
    this.#all = Object.keys(files).length ? structuredClone(written) : written;
    DictionaryTree.write(this.#all, files);
  }

  //? In a process of its own: this one would keep the first reading of each dictionary, and a dev server syncs again.
  //? Written anew from the modules, for the file's own `getAllDictionary` has the app's texts over them already.
  static async read(
    sysRoot: string,
    workspaceRoot: string,
    files: LocaleTextsByLang = {},
  ): Promise<DictionaryTexts | null> {
    const dictFile = path.join(sysRoot, "lib/dict.ts");
    if (!(await Bun.file(dictFile).exists())) return null;
    const script = `const { dictionary } = await import(${JSON.stringify(pathToFileURL(dictFile).href)});
const root = {};
for (const [refName, { dict }] of Object.entries(dictionary)) dict._registerToRoot(refName, root);
await Bun.write(Bun.stdout, "\\n" + JSON.stringify(root));`;
    const child = Bun.spawn([process.execPath, "--no-env-file", noInstall, "--eval", script], {
      cwd: workspaceRoot,
      stdout: "pipe",
      stderr: "pipe",
      timeout: DictionaryTexts.#timeoutMs,
      killSignal: "SIGKILL",
    });
    const [code, output, failure] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if (code !== 0)
      throw new CliError("failed", `lib/dict.ts could not be loaded: ${failure.trim() || `exit ${code}`}`);
    return new DictionaryTexts(JSON.parse(output.slice(output.lastIndexOf("\n") + 1)) as RootDictionary, files);
  }

  /** What `akan sync` refuses in the app's own files: a key no dictionary has, and a value its text is never given. */
  problems(): string[] {
    const found = Object.entries(this.#files).flatMap(([lang, texts]) =>
      Object.entries(texts).flatMap(([key, text]): FileProblem[] => {
        const written = this.#written.get(key);
        if (!written) return [{ lang, key, strays: null }];
        const known = new Set([...written.values()].flatMap((own) => [...DictionaryTexts.#namesOf(key, own).names]));
        const strays = [...DictionaryTexts.#namesOf(key, text).names].filter((name) => !known.has(name));
        return strays.length ? [{ lang, key, strays: { names: strays, known: [...known] } }] : [];
      }),
    );
    const braced = (names: string[]) => names.map((name) => `{${name}}`).join(", ");
    return DictionaryTexts.#cut(found, ({ lang, key, strays }) => {
      if (strays)
        return `${LocaleFiles.pathOf(lang)}: "${key}" writes ${braced(strays.names)}, and that text is given ${strays.known.length ? braced(strays.known) : "no value"}`;
      const near = nearestName(key, this.#written.keys());
      return `${LocaleFiles.pathOf(lang)}: "${key}" is no key of a dictionary here${near ? `; did you mean "${near}"?` : ""}`;
    });
  }

  /** What `akan sync` warns of, or `null`: a placeholder one language lacks, and one that is shown as written. */
  warning({ isZoned = true }: { isZoned?: boolean } = {}): string | null {
    const found = [...DictionaryTexts.#byKey(this.#all)].flatMap(([key, texts]) =>
      DictionaryTexts.#mismatchesOf(key, texts, isZoned),
    );
    if (!found.length) return null;
    const listed = DictionaryTexts.#cut(found, (problem) => problem);
    return ["Check these dictionary texts:", ...listed].join("\n  ");
  }

  //? A locale that lacks API descriptions alone is not named: few apps translate them, and each sync would say so.
  lacking(
    { locales, defaultLocale }: { locales: readonly string[]; defaultLocale: string },
    appName: string,
  ): string[] {
    return this.coverage(locales).flatMap(({ locale, texts, api }) => {
      if (texts.written === texts.total) return [];
      const shown = locale === defaultLocale ? "another language" : `"${defaultLocale}"`;
      return [
        `Locale "${locale}" has ${texts.written} of ${texts.total} texts and ${api.written} of ${api.total} API descriptions; the others are shown in ${shown}. \`akan export-locale ${appName} --lang ${locale}\` writes them out to be translated.`,
      ];
    });
  }

  coverage(locales: readonly string[]): LocaleCoverage[] {
    return DictionaryTree.coverage(this.#all, locales);
  }

  /** The texts a language has yet to get, in the words shown instead: what a screen shows first, then the API's. */
  missing(
    lang: string,
    defaultLocale: string,
    { screens = false }: { screens?: boolean } = {},
  ): Record<string, string> {
    const textsIn = (locale: string) => DictionaryTree.texts(this.#all[locale] ?? {}).filter(({ text }) => text);
    const own = new Set(textsIn(lang).map(({ key }) => key));
    const missing = new Map<string, { text: string; isApi: boolean }>();
    for (const locale of new Set([defaultLocale, ...Object.keys(this.#all)]))
      for (const { key, path: at, text } of textsIn(locale))
        if (!own.has(key) && !missing.has(key)) missing.set(key, { text, isApi: DictionaryTree.isApiText(at) });
    const shown = [...missing].filter(([, { isApi }]) => !isApi);
    const api = screens ? [] : [...missing].filter(([, { isApi }]) => isApi);
    return Object.fromEntries([...shown, ...api].map(([key, { text }]) => [key, text]));
  }

  static #cut<Item>(items: readonly Item[], written: (item: Item) => string): string[] {
    const listed = items.slice(0, DictionaryTexts.#listed).map(written);
    const more = items.length - listed.length;
    return more > 0 ? [...listed, `… and ${more} more`] : listed;
  }

  static #mismatchesOf(key: string, texts: KeyTexts, isZoned: boolean): string[] {
    const read = [...texts].map(([lang, text]) => [lang, DictionaryTexts.#namesOf(key, text)] as const);
    const every = new Set(read.flatMap(([, { names }]) => [...names]));
    return read.flatMap(([lang, { names, unread, dates, plurals }]) => {
      const quoting = /'[{}]/.test(texts.get(lang) ?? "") ? "; write '' for an apostrophe before a brace" : "";
      const formless = [...new Set(plurals.flatMap((selectors) => DictionaryTexts.#formsLeftOut(selectors, lang)))];
      const lacking = [...every].filter((name) => !names.has(name)).map((name) => `{${name}}`);
      return [
        ...unread.map(
          (written) => `${key} (${lang}): "${written}" cannot be read, so it is shown as written${quoting}`,
        ),
        ...(isZoned ? [] : dates).map(
          (written) =>
            `${key} (${lang}): "${written}" is shown as written until \`i18n.timeZone\` in akan.config.ts says whose day it is`,
        ),
        ...(formless.length
          ? [`${key} (${lang}): no form for ${formless.join(", ")}, which its language counts with`]
          : []),
        ...(lacking.length ? [`${key} (${lang}): no ${lacking.join(", ")}, which another language of it has`] : []),
      ];
    });
  }

  //? A description is shown as it is and given no values, so a brace in one is a brace.
  static #namesOf(key: string, text: string): TextNames {
    const isDescription = /\.(?:desc|arg)(?:\.|$)/.test(key);
    return DictionaryTexts.#namesIn(isDescription ? [] : textPartsOf(text));
  }

  //? By the numbers up to 200: French has a form of its own for a million, which few translators write.
  static #formsOf(lang: string): ReadonlyMap<number, string> {
    const known = DictionaryTexts.#formsByLang.get(lang);
    if (known) return known;
    const forms = new Map(
      Array.from({ length: 201 }, (_, n) => [n, interpolateTranslation(DictionaryTexts.#everyForm, { n }, lang)]),
    );
    DictionaryTexts.#formsByLang.set(lang, forms);
    return forms;
  }

  //? A text of `=0` and `other` alone tells no forms apart, and means to.
  static #formsLeftOut(selectors: string[], lang: string): string[] {
    if (!selectors.some((selector) => selector !== "other" && !selector.startsWith("="))) return [];
    const used = new Set(
      [...DictionaryTexts.#formsOf(lang)].flatMap(([n, form]) => (selectors.includes(`=${n}`) ? [] : [form])),
    );
    return DictionaryTexts.#ownForms
      .filter((form) => used.has(form) && !selectors.includes(form))
      .map((form) => `\`${form}\``);
  }

  static #namesIn(parts: readonly TextPart[]): TextNames {
    const found: TextNames = { names: new Set(), unread: [], dates: [], plurals: [] };
    for (const part of parts) {
      if (typeof part === "string") continue;
      const isUnread = !part.kind && DictionaryTexts.#formatted.test(part.name);
      if (isUnread) found.unread.push(part.written);
      if (part.kind === "date") found.dates.push(part.written);
      const name = DictionaryTexts.#name.exec(isUnread ? part.name.replace(/,.*/s, "") : part.name)?.[1];
      if (name && name !== DictionaryTexts.#given) found.names.add(name);
      if (part.forms) found.plurals.push(Object.keys(part.forms));
      for (const inner of Object.values(part.forms ?? {}).map(DictionaryTexts.#namesIn)) {
        for (const innerName of inner.names) found.names.add(innerName);
        found.unread.push(...inner.unread);
        found.dates.push(...inner.dates);
        found.plurals.push(...inner.plurals);
      }
    }
    return found;
  }

  static #byKey(root: RootDictionary): Map<string, Map<string, string>> {
    const byKey = new Map<string, Map<string, string>>();
    for (const [lang, models] of Object.entries(root))
      for (const { key, text } of DictionaryTree.texts(models)) {
        const texts = byKey.get(key) ?? new Map<string, string>();
        byKey.set(key, texts.set(lang, text));
      }
    return byKey;
  }
}
