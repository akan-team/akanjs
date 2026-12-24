import "./requestDateLocale";
import dayjs from "dayjs";
import { dateLocaleNames } from "./dateLocaleName";

//? Run as it is by a process no build bundled: the dev server, a test, a script. A bundle takes the source of the
//? devkit's `DateLocales` in its place, which imports the locales of its app and no other.
const load = (name: string): ILocale | null | undefined => {
  if (name === "en") return dayjs.Ls.en;
  try {
    return require(`dayjs/locale/${name}`) as ILocale;
  } catch {
    return null;
  }
};

for (const locale of (process.env.AKAN_PUBLIC_LOCALES ?? "en,ko").split(",").map((name) => name.trim())) {
  const written = dateLocaleNames(locale).values().map(load).find(Boolean);
  if (locale !== "en") dayjs.locale(locale, written ?? dayjs.Ls.en, true);
}
