import { parseAkanI18nEnv } from "./localeConfig";

export const frameworkLanguages = ["en", "ko"] as const;

export type FrameworkLanguage = (typeof frameworkLanguages)[number];

export type FrameworkText = readonly [en: string, ko: string];

const isFrameworkLanguage = (lang: string | undefined): lang is FrameworkLanguage =>
  frameworkLanguages.some((language) => language === lang);

/** An app may serve a locale akanjs has no words in. */
export const frameworkLanguageOf = (lang: string | undefined): FrameworkLanguage =>
  [lang, parseAkanI18nEnv().defaultLocale].find(isFrameworkLanguage) ?? "en";

export const frameworkTextIn = (language: FrameworkLanguage, text: FrameworkText): string =>
  text[frameworkLanguages.indexOf(language)] ?? text[0];
