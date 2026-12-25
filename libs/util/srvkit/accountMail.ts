import { type MailBrand, type MailContent, MailLayout } from "@libs/util/common";
import { interpolateTranslation, parseAkanI18nEnv } from "akanjs/common";
import { DictionaryLookup } from "akanjs/dictionary";
import { translate } from "../lib/dict";

type TransKey = Parameters<typeof translate>[1];

interface Words {
  lang: string;
  say: (key: TransKey) => string;
}

export interface AccountMailOptions {
  brand: MailBrand;
  lang?: string;
}

export class AccountMail {
  static readonly #writtenLangs = ["en", "ko"];

  //? A code goes to an address that belongs to no account yet, so there is no language to read: the app's own leads.
  static #wordsOf({ brand, lang }: AccountMailOptions, params: Record<string, string> = {}): [Words, Words?] {
    const { defaultLocale, locales } = parseAkanI18nEnv();
    const lead = lang ?? defaultLocale;
    const other = AccountMail.#writtenLangs.find((written) => written !== lead && locales.includes(written));
    const wordsIn = (language: string): Words => {
      const lookup = new DictionaryLookup(language);
      const say = (key: TransKey) =>
        interpolateTranslation(lookup.text(key) ?? translate("en", key), { brand: brand.name, ...params });
      return { lang: lookup.language, say };
    };
    return other ? [wordsIn(lead), wordsIn(other)] : [wordsIn(lead)];
  }
  static #translationOf(words: Words | undefined, title: TransKey, paragraphs: TransKey[]) {
    return words && { lang: words.lang, title: words.say(title), paragraphs: paragraphs.map(words.say) };
  }
  static #written(subject: string, content: MailContent) {
    return { subject, html: MailLayout.html(content), text: MailLayout.text(content) };
  }
  static code(code: string, options: AccountMailOptions) {
    const [{ lang, say }, other] = AccountMail.#wordsOf(options, { code });
    return AccountMail.#written(say("util.codeMailSubject"), {
      brand: options.brand,
      lang,
      preheader: `${say("util.codeMailTitle")} ${code}`,
      title: say("util.codeMailTitle"),
      paragraphs: [say("util.codeMailBody")],
      code,
      notes: [say("util.codeMailExpiry"), say("util.codeMailIgnore")],
      translation: AccountMail.#translationOf(other, "util.codeMailTitle", [
        "util.codeMailBody",
        "util.codeMailExpiry",
        "util.codeMailIgnore",
      ]),
      footer: [say("util.codeMailFooter")],
    });
  }
  static passwordReset(accountId: string, password: string, signinUrl: string, options: AccountMailOptions) {
    const [{ lang, say }, other] = AccountMail.#wordsOf(options);
    const action = { label: say("util.resetMailButton"), href: signinUrl, hint: say("util.mailLinkHint") };
    return AccountMail.#written(say("util.resetMailSubject"), {
      brand: options.brand,
      lang,
      preheader: say("util.resetMailBody"),
      title: say("util.resetMailTitle"),
      paragraphs: [say("util.resetMailBody")],
      rows: [[say("util.resetMailAccount"), accountId]],
      code: password,
      ...(signinUrl ? { action } : {}),
      notes: [say("util.resetMailExpiry"), say("util.resetMailIgnore")],
      translation: AccountMail.#translationOf(other, "util.resetMailTitle", [
        "util.resetMailBody",
        "util.resetMailExpiry",
        "util.resetMailIgnore",
      ]),
      footer: [say("util.resetMailFooter")],
    });
  }
}
