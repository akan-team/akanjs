import { type AkanI18nConfig, LocalePath, LocaleTag } from "akanjs/common";

//? `x-default` is the address without a locale: `"always"` sends it on by the visitor's language, and `"as-needed"`
//? serves the default locale there.
/** Where each locale's version of the page at `path` (which names no locale) is, and `x-default`, by `hreflang`. */
export const localeAlternatePaths = (path: string, i18n: AkanI18nConfig): Record<string, string> => ({
  ...Object.fromEntries(i18n.locales.map((lang) => [LocaleTag.of(lang), LocalePath.join(lang, path, i18n)])),
  "x-default": path || "/",
});
