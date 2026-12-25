import { existsSync } from "node:fs";
import path from "node:path";
import { dateLocaleNames } from "akanjs/base/dateLocaleName";
import { DEFAULT_AKAN_I18N } from "akanjs/common";
import type { BunPlugin } from "bun";

/** What stands for `akanjs/base/dateLocales.ts` in a bundle: the dayjs locales of the app's languages and no other. */
export class DateLocales {
  static readonly #module = /[\\/]akanjs[\\/]base[\\/]dateLocales\.ts$/;

  /** Goes before any plugin that loads every `.ts`, since Bun runs one onLoad per module. `locales` absent, they are
   * the ones of the `AKAN_PUBLIC_LOCALES` this build inlines. */
  static plugin(locales?: readonly string[]): BunPlugin {
    return {
      name: "akan-date-locales",
      setup(build) {
        const { define, target = "browser" } = build.config;
        const inlined = define?.["process.env.AKAN_PUBLIC_LOCALES"];
        const named = locales ?? (inlined ? (JSON.parse(inlined) as string).split(",") : DEFAULT_AKAN_I18N.locales);
        build.onLoad({ filter: DateLocales.#module }, ({ path: file }) => ({
          contents: DateLocales.sourceOf(named, { fromDir: path.dirname(file), isServer: target !== "browser" }),
          loader: "ts",
        }));
      },
    };
  }

  static sourceOf(
    locales: readonly string[],
    { fromDir, isServer = false }: { fromDir: string; isServer?: boolean },
  ): string {
    const imports: string[] = [];
    const renamed: string[] = [];
    for (const locale of locales) {
      if (locale === "en") continue;
      const name = DateLocales.#nameOf(locale, fromDir);
      //? A dayjs locale registers itself, under its own name alone.
      if (name === locale.toLowerCase()) imports.push(`import ${JSON.stringify(`dayjs/locale/${name}`)};`);
      else if (name === "en") renamed.push(`dayjs.locale(${JSON.stringify(locale)}, dayjs.Ls.en, true);`);
      else {
        imports.push(`import locale${imports.length} from ${JSON.stringify(`dayjs/locale/${name}`)};`);
        renamed.push(`dayjs.locale(${JSON.stringify(locale)}, locale${imports.length - 1}, true);`);
      }
    }
    return [
      ...(isServer ? ['import "./requestDateLocale";'] : []),
      ...(renamed.length ? ['import dayjs from "dayjs";'] : []),
      ...imports,
      ...renamed,
      "export {};",
      "",
    ].join("\n");
  }

  /** What to tell an app that serves a language dayjs cannot write, or null. */
  static notice(locales: readonly string[], fromDir: string = import.meta.dir): string | null {
    const missing = locales.filter(
      (locale) => DateLocales.#nameOf(locale, fromDir) === "en" && !dateLocaleNames(locale).includes("en"),
    );
    if (!missing.length) return null;
    return `dayjs has no locale for ${missing.join(", ")} of i18n.locales, so the dates on those pages are written in English.`;
  }

  static #nameOf(locale: string, fromDir: string): string {
    const dir = path.join(path.dirname(Bun.resolveSync("dayjs/package.json", fromDir)), "locale");
    return dateLocaleNames(locale).find((name) => existsSync(path.join(dir, `${name}.js`))) ?? "en";
  }
}
