import { dateLocaleNames } from "akanjs/base/dateLocaleName";
import { type TextPart, textPartsOf, type TextPlaceholder } from "./textParts";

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

const written = (parts: TextPart[], data: Record<string, unknown>, lang: string, count?: string): string => {
  let text = "";
  for (const part of parts) {
    if (typeof part === "string") text += count === undefined ? part : part.split("#").join(count);
    else {
      const value = data[part.name];
      if (value === undefined) text += part.written;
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
 */
export const interpolateTranslation = (message: string, data: Record<string, unknown> | undefined, lang = "en") =>
  data ? written(textPartsOf(message), data, lang) : message;
