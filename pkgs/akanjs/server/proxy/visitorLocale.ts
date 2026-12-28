import { CookieJar, LangChoice, LocalePath, parseAkanI18nEnv } from "akanjs/common";

export class VisitorLocale {
  static of(request: Request): string {
    return (
      LocalePath.split(new URL(request.url).pathname, parseAkanI18nEnv()).locale ??
      VisitorLocale.kept(request) ??
      VisitorLocale.accepted(request)
    );
  }

  static kept(request: Request): string | undefined {
    const kept = CookieJar.parse(request.headers.get("cookie")).read(LangChoice.cookie).value;
    return LangChoice.known(kept, parseAkanI18nEnv().locales);
  }

  static accepted(request: Request): string {
    const { defaultLocale, locales } = parseAkanI18nEnv();
    const acceptLanguage = request.headers.get("accept-language");
    return acceptLanguage ? VisitorLocale.#matched(acceptLanguage, locales, defaultLocale) : defaultLocale;
  }

  static #matched(acceptLanguage: string, locales: string[], defaultLocale: string): string {
    const localeByLower = new Map(locales.map((locale) => [locale.toLowerCase(), locale]));
    const acceptedLanguages = acceptLanguage
      .split(",")
      .map((part, index) => {
        const [tag = "", ...params] = part.trim().split(";");
        const quality = params
          .map((param) => param.trim())
          .find((param) => param.startsWith("q="))
          ?.slice(2);
        const q = quality === undefined ? 1 : Number(quality);
        return { tag: tag.trim().toLowerCase(), q: Number.isFinite(q) ? q : 0, index };
      })
      .filter(({ tag, q }) => tag.length > 0 && q > 0)
      .sort((a, b) => b.q - a.q || a.index - b.index);

    for (const { tag } of acceptedLanguages) {
      if (tag === "*") return defaultLocale;
      const exact = localeByLower.get(tag);
      if (exact) return exact;
      const [language] = tag.split("-");
      const baseMatch = locales.find((locale) => locale.toLowerCase().split("-")[0] === language);
      if (baseMatch) return baseMatch;
    }
    return defaultLocale;
  }
}
