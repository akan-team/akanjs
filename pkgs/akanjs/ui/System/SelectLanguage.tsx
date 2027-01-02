"use client";
import { router, usePage } from "akanjs/client";
import { LocaleTag, parseAkanI18nEnv } from "akanjs/common";
import { st } from "akanjs/store";

import { agentAttrs } from "../agentAttrs";
import { Dropdown } from "../Dropdown";
import { buttonRecipe } from "../recipe";

const languageNames = {
  en: "English",
  ko: "한국어",
  zhChs: "简体中文",
  zhCht: "繁體中文",
  ja: "日本語",
} as const;

//? ICU writes "polski" small and "Español" by its version. A Georgian capital stands in words of capitals alone.
const capitalized = (name: string, tag: string) =>
  name.replace(/^(?!\p{Script=Georgian})\p{Ll}/u, (letter) => letter.toLocaleUpperCase(tag));

const nameOf = (locale: string) => {
  const given = languageNames[locale as keyof typeof languageNames];
  if (given) return given;
  const tag = LocaleTag.of(locale);
  try {
    const name = new Intl.DisplayNames([tag], { type: "language", fallback: "none" }).of(tag);
    return name ? capitalized(name, tag) : locale;
  } catch {
    return locale;
  }
};

//? Chrome has no name of their own for some languages that Bun names: what the server wrote then stays.
const LanguageName = ({ locale }: { locale: string }) => (
  <span lang={LocaleTag.of(locale)} suppressHydrationWarning>
    {nameOf(locale)}
  </span>
);

const warned = new Set<string>();
// A locale outside `AKAN_PUBLIC_LOCALES` has no route prefix and would navigate to a 404, so it is dropped.
const warnDropped = (dropped: string[], locales: string[]) => {
  if (process.env.AKAN_PUBLIC_ENV !== "local") return;
  const unseen = dropped.filter((locale) => !warned.has(locale));
  if (!unseen.length) return;
  for (const locale of unseen) warned.add(locale);
  console.warn(
    `<SelectLanguage> dropped ${unseen.join(", ")}: not in AKAN_PUBLIC_LOCALES (${locales.join(",")}). Add the locale to the app i18n config, or drop it from the \`languages\` prop.`,
  );
};

export interface SelectLanguageProps {
  className?: string;
  languages?: string[];
}
export const SelectLanguage = ({ className, languages }: SelectLanguageProps) => {
  const { lang } = usePage();
  const { locales } = parseAkanI18nEnv();
  const requested = languages ?? locales;
  const offered = requested.filter((locale) => locales.includes(locale));
  warnDropped(
    requested.filter((locale) => !locales.includes(locale)),
    locales,
  );
  const setLanguage = st
    .tool("setLanguage")
    .desc("Show the site in another language.")
    .arg("language", String, { oneOf: offered })
    .exec((language) => {
      router.setLang(language);
    });
  return (
    <Dropdown
      className={className}
      buttonClassName="mx-2 my-auto h-8 min-h-0 border-none px-3 font-medium text-xs md:mx-4"
      value={<LanguageName locale={lang} />}
      content={offered.map((locale) => (
        <li key={locale}>
          <button
            type="button"
            className={buttonRecipe({ variant: "ghost", size: "sm" }, "w-full justify-start")}
            onClick={() => {
              void setLanguage(locale);
            }}
            {...agentAttrs(setLanguage)}
          >
            <LanguageName locale={locale} />
          </button>
        </li>
      ))}
    />
  );
};
