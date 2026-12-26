import type { AkanI18nConfig } from "akanjs/common";

/** `i18n.timeZone`: a name that a browser, a server's `TZ` and the image's zone files all know. */
export class AppTimeZone {
  static added(i18n: AkanI18nConfig, name: string | undefined, owner: string): AkanI18nConfig {
    return name === undefined ? i18n : { ...i18n, timeZone: AppTimeZone.#parse(name, owner) };
  }

  /** The zone a process of the app starts in, for one that runs none of the server's own start. */
  static env({ timeZone }: AkanI18nConfig): Record<string, string> {
    return timeZone ? { TZ: timeZone } : {};
  }

  static #parse(name: string, owner: string): string {
    try {
      //? Case counts in the image's zone files alone, and an abbreviation or an offset such as `+09:00` is no `TZ`.
      const { timeZone } = new Intl.DateTimeFormat("en", { timeZone: name }).resolvedOptions();
      if (/^[A-Z]/i.test(timeZone)) return timeZone;
    } catch {
      // The throw below names the setting, which the one of `Intl` does not.
    }
    throw new Error(`i18n.timeZone in ${owner} is "${name}", which is no time zone: name one as "Asia/Seoul"`);
  }
}
