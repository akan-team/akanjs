import { parseAkanI18nEnv } from "akanjs/common";

//? Every route sits under `/:lang`, which takes any first segment: without this, `/llms.txt` is the front page.
export const isServedLang = (lang: string | undefined): boolean =>
  lang === undefined || parseAkanI18nEnv().locales.includes(lang);
