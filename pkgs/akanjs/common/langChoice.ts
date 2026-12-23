//* The language a person picked with `router.setLang`, for the next start: the shell's preferences keep it in a native
//* app, and a cookie in a browser, where the locale proxy reads it for an address that names no locale.
export class LangChoice {
  static readonly cookie = "akan-lang";
  static readonly storageKey = "akan:lang";
  static readonly maxAgeSeconds = 60 * 60 * 24 * 365;

  //? A locale the app has since dropped would route to a 404.
  static known(value: string | null | undefined, locales: readonly string[]): string | undefined {
    return value && locales.includes(value) ? value : undefined;
  }

  /** What keeps `lang` in a browser: a `Set-Cookie` header's value, or a write to `document.cookie`. */
  static cookieLine(lang: string): string {
    const attributes = `path=/; max-age=${LangChoice.maxAgeSeconds}; SameSite=Lax`;
    return `${LangChoice.cookie}=${encodeURIComponent(lang)}; ${attributes}`;
  }
}
