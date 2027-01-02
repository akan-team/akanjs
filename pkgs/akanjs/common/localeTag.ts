interface LocaleParts {
  language: string;
  script?: string;
  region?: string;
}

const tags: Record<string, string> = { zhchs: "zh-Hans", zhcht: "zh-Hant" };

/** @internal The locales of an app as BCP 47 language tags, which browsers, phones and search engines speak. */
export class LocaleTag {
  static readonly #read = new Map<string, LocaleParts | undefined>();

  static of(locale: string): string {
    return tags[locale.toLowerCase()] ?? locale.replaceAll("_", "-");
  }

  /**
   * The app's locale for a person who asks for `tag`: the very one, or of those in its language the first in its script
   * and region, in its script, or at all.
   */
  static match(tag: string, locales: readonly string[]): string | undefined {
    const exact = locales.find((locale) => locale.toLowerCase() === tag.toLowerCase());
    if (exact) return exact;
    const asked = LocaleTag.#partsOf(tag);
    if (!asked) return undefined;
    const near = locales.flatMap((locale) => {
      if (!LocaleTag.#read.has(locale)) LocaleTag.#read.set(locale, LocaleTag.#partsOf(locale));
      const { language, script, region } = LocaleTag.#read.get(locale) ?? {};
      if (language !== asked.language) return [];
      return [{ locale, rank: script !== asked.script ? 2 : region !== asked.region ? 1 : 0 }];
    });
    return near.sort((a, b) => a.rank - b.rank).at(0)?.locale;
  }

  static #partsOf(name: string): LocaleParts | undefined {
    try {
      //? Maximized, `zh-TW` is `zh-Hant-TW` and `zh` is `zh-Hans-CN`.
      const { language, script, region } = new Intl.Locale(LocaleTag.of(name)).maximize();
      //? `no` is all of Norwegian, and browsers ask for `nb`, as nearly all of it is written.
      return { language: language === "no" ? "nb" : language, script, region };
    } catch {
      return undefined;
    }
  }
}
