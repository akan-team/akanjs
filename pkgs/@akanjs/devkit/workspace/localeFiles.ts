import path from "node:path";
import { isRecord, localeLibDir, localeOfFile } from "akanjs/common";
import type { LocaleTexts } from "akanjs/dictionary/dictionaryTree";
import { CliError } from "../util/cliError";
import { ModuleLayout } from "./moduleLayout";

/** An app's own texts by language, one `lib/__locale/<lang>.json` each. */
export type LocaleTextsByLang = Readonly<Record<string, LocaleTexts>>;

export class LocaleFiles {
  static readonly dir = `lib/${localeLibDir}`;

  static pathOf(lang: string) {
    return `${LocaleFiles.dir}/${lang}.json`;
  }

  static async read(appRoot: string, locales: readonly string[]): Promise<LocaleTextsByLang> {
    const { files } = await ModuleLayout.entriesOf(path.join(appRoot, LocaleFiles.dir));
    const langs = files.flatMap((file) => localeOfFile(`${LocaleFiles.dir}/${file}`) ?? []);
    const read = await Promise.all(
      langs.map(async (lang) => [lang, await LocaleFiles.#textsOf(appRoot, lang)] as const),
    );
    const problems = read.flatMap(([lang, texts]) => [
      ...(typeof texts === "string" ? [`${LocaleFiles.pathOf(lang)}: ${texts}`] : []),
      ...(locales.includes(lang)
        ? []
        : [
            `${LocaleFiles.pathOf(lang)}: i18n.locales in akan.config.ts lists ${locales.join(", ")}, so no page is served in "${lang}"; add it there, or remove the file`,
          ]),
    ]);
    LocaleFiles.refuse(problems);
    return Object.fromEntries(
      read.flatMap(([lang, texts]) => (texts && typeof texts !== "string" ? [[lang, texts]] : [])),
    );
  }

  static refuse(problems: readonly string[]) {
    if (!problems.length) return;
    throw new CliError("checkFailed", ["Fix these texts:", ...problems.map((problem) => `- ${problem}`)].join("\n"));
  }

  //? A blank file is none: a shell empties the one it sends an export to, and `lib/dict.ts` cannot import it as JSON.
  static async #textsOf(appRoot: string, lang: string): Promise<LocaleTexts | string | null> {
    const source = await Bun.file(path.join(appRoot, LocaleFiles.pathOf(lang))).text();
    if (!source.trim()) return null;
    try {
      const texts: unknown = JSON.parse(source);
      if (!isRecord(texts)) return "it holds no object of texts by key";
      const nested = Object.keys(texts).find((key) => typeof texts[key] !== "string");
      if (nested === undefined) return texts as LocaleTexts;
      return `"${nested}" holds no text; each key is written out, as in "task.title"`;
    } catch (error) {
      return `it is not valid JSON (${CliError.messageOf(error)})`;
    }
  }
}
