import { type MailBrand, type MailContent, MailLayout } from "@libs/util/common";
import { interpolateTranslation, parseAkanI18nEnv } from "akanjs/common";
import { DictionaryLookup } from "akanjs/dictionary";
import { translate } from "../lib/dict";

type TransKey = Parameters<typeof translate>[1];

interface Words<Key extends string> {
  lang: string;
  say: (key: Key) => string;
}

/** What a mail of another library or of the app says, by the keys of its own dictionary. */
export interface MailNotice<Key extends string = string> {
  subject: Key;
  title: Key;
  paragraphs: Key[];
  notes?: Key[];
  footer: Key;
  /** Each a label's key, and the value beside it as it is. */
  rows?: (readonly [Key, string])[];
}

export interface AccountMailOptions {
  brand: MailBrand;
  lang?: string;
}

export class AccountMail {
  static readonly #writtenLangs = ["en", "ko"];

  //? A code goes to an address that belongs to no account yet, so there is no language to read: the app's own leads.
  static #wordsOf<Key extends string>(
    { brand, lang }: AccountMailOptions,
    unwritten: (key: Key) => string,
    params: Record<string, string> = {},
  ): [Words<Key>, Words<Key>?] {
    const { defaultLocale, locales } = parseAkanI18nEnv();
    const lead = lang ?? defaultLocale;
    const other = AccountMail.#writtenLangs.find((written) => written !== lead && locales.includes(written));
    const wordsIn = (language: string): Words<Key> => {
      const lookup = new DictionaryLookup(language);
      const say = (key: Key) =>
        interpolateTranslation(lookup.text(key) ?? unwritten(key), { brand: brand.name, ...params });
      return { lang: lookup.language, say };
    };
    return other ? [wordsIn(lead), wordsIn(other)] : [wordsIn(lead)];
  }
  static #inEnglish(key: TransKey) {
    return translate("en", key);
  }
  static #translationOf<Key extends string>(words: Words<Key> | undefined, title: Key, paragraphs: Key[]) {
    return words && { lang: words.lang, title: words.say(title), paragraphs: paragraphs.map(words.say) };
  }
  static #written(subject: string, content: MailContent) {
    return { subject, html: MailLayout.html(content), text: MailLayout.text(content) };
  }
  static code(code: string, options: AccountMailOptions) {
    const [{ lang, say }, other] = AccountMail.#wordsOf(options, AccountMail.#inEnglish, { code });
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
    const [{ lang, say }, other] = AccountMail.#wordsOf(options, AccountMail.#inEnglish);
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
  static notice<Key extends string>(notice: MailNotice<Key>, options: AccountMailOptions) {
    const { subject, title, paragraphs, notes = [], footer, rows = [] } = notice;
    const [{ lang, say }, other] = AccountMail.#wordsOf(options, (key: Key) => key);
    return AccountMail.#written(say(subject), {
      brand: options.brand,
      lang,
      preheader: paragraphs.map(say).join(" "),
      title: say(title),
      paragraphs: paragraphs.map(say),
      rows: rows.map(([label, value]) => [say(label), value] as const),
      notes: notes.map(say),
      translation: AccountMail.#translationOf(other, title, [...paragraphs, ...notes]),
      footer: [say(footer)],
    });
  }
}
