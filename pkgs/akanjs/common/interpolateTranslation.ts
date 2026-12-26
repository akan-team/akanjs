import { type Dayjs, dayjs } from "akanjs/base";
import { dateLocaleNames } from "akanjs/base/dateLocaleName";
import { type TextPart, textPartsOf, type TextPlaceholder } from "./textParts";

/** What a text's placeholders are filled with. */
export type TextData = Record<string, string | number | Date | Dayjs>;

interface CountRules {
  plural: Intl.PluralRules;
  number: Intl.NumberFormat;
}

const rulesByLang = new Map<string, CountRules>();

const isLanguageTag = (name: string) => {
  try {
    return Intl.getCanonicalLocales(name).length > 0;
  } catch {
    return false;
  }
};

const rulesOf = (lang: string): CountRules => {
  const known = rulesByLang.get(lang);
  if (known) return known;
  //? English last: a name `Intl` does not know takes the language of the machine, the server's here and the visitor's there.
  const locales = [...dateLocaleNames(lang).filter(isLanguageTag), "en"];
  const rules = { plural: new Intl.PluralRules(locales), number: new Intl.NumberFormat(locales) };
  rulesByLang.set(lang, rules);
  return rules;
};

const amountOf = (value: unknown) =>
  typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : Number.NaN;

//? By dayjs, whose words the build puts on both sides: the server's `Intl` and Chrome's write a short Korean date apart.
const dated = ({ format = "medium" }: TextPlaceholder, value: unknown, lang: string) => {
  const date = dayjs(value as Date);
  if (!date.isValid()) return String(value);
  const locale = dateLocaleNames(lang).find((name) => name in dayjs.Ls) ?? "en";
  const formats: Record<string, string> = dayjs.Ls[locale]?.formats ?? {};
  const { L: short = "MM/DD/YYYY", LL: long = "MMMM D, YYYY", ll } = formats;
  const named: Record<string, string> = { short, medium: ll ?? long.replace("MMMM", "MMM"), long };
  return date.locale(locale).format(named[format] ?? format);
};

const written = (parts: TextPart[], data: Record<string, unknown>, lang: string, count = ""): string => {
  let text = "";
  for (const part of parts) {
    if (typeof part === "string") text += part;
    else if (part.kind === "count") text += count;
    else {
      const value = data[part.name];
      if (value === undefined) text += part.written;
      else if (part.kind === "date")
        text += process.env.AKAN_PUBLIC_TIME_ZONE ? dated(part, value, lang) : part.written;
      else text += part.kind ? counted(part, value, data, lang) : String(value);
    }
  }
  return text;
};

const counted = ({ forms }: TextPlaceholder, value: unknown, data: Record<string, unknown>, lang: string): string => {
  const amount = amountOf(value);
  const { plural, number } = rulesOf(lang);
  const shown = Number.isNaN(amount) ? String(value) : number.format(amount);
  const form = forms && (forms[`=${amount}`] ?? forms[plural.select(amount)] ?? forms.other);
  return form ? written(form, data, lang, shown) : shown;
};

/**
 * A `{name}` placeholder whose value is absent is left as written, never replaced by "undefined". `lang` is the
 * language the message is written in: `{count, plural, …}` counts and `{price, number}` writes numbers by its rules.
 * `{at, date, MMM D}` is written in an app that names its `i18n.timeZone`, where the server and the browser agree on it.
 */
export const interpolateTranslation = (message: string, data: Record<string, unknown> | undefined, lang = "en") =>
  data ? written(textPartsOf(message), data, lang) : message;
