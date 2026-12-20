import { CookieJar, LangChoice, Logger } from "akanjs/common";

interface LangStore {
  get(): Promise<string | null>;
  set(lang: string): Promise<void>;
}

export class KeptLang {
  //? Handed over by Device.load in a native app: the router imports this file, and the RSC worker bundles the router.
  static #store: LangStore | null = null;

  static keepIn(store: LangStore) {
    KeptLang.#store = store;
  }

  static async remember(lang: string) {
    try {
      if (KeptLang.#store) await KeptLang.#store.set(lang);
      else KeptLang.#writeCookie(lang);
    } catch (error) {
      Logger.warn(`router.setLang(${lang}) could not keep the language for the next start: ${String(error)}`);
    }
  }

  //? An app without the preferences plugin starts in the device's language, as before anything was kept.
  static async inStore(locales: readonly string[]) {
    const kept = await KeptLang.#store?.get().catch(() => null);
    return LangChoice.known(kept, locales);
  }

  static inBrowser(locales: readonly string[]) {
    if (typeof document === "undefined") return undefined;
    return LangChoice.known(CookieJar.parse(document.cookie).read(LangChoice.cookie).value, locales);
  }

  static #writeCookie(lang: string) {
    const attributes = `path=/; max-age=${LangChoice.maxAgeSeconds}; SameSite=Lax`;
    // eslint-disable-next-line unicorn/no-document-cookie -- the locale proxy reads it, so a browser keeps it as a cookie.
    document.cookie = `${LangChoice.cookie}=${encodeURIComponent(lang)}; ${attributes}`;
  }
}
