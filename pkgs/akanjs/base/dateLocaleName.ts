//? Chinese is named by script here and in BCP 47, and by region in dayjs; `no` is written in Bokmål unless it says so.
const otherNames: Record<string, string> = {
  zhchs: "zh-cn",
  zhcht: "zh-tw",
  "zh-hans": "zh-cn",
  "zh-hant": "zh-tw",
  no: "nb",
};

/** @internal The dayjs locales that can write an app locale's dates, the closest first: `fr-BE` is `fr-be`, then `fr`. */
export const dateLocaleNames = (locale: string): string[] => {
  const parts = locale.trim().toLowerCase().replaceAll("_", "-").split("-");
  const names = parts.map((_, idx) => parts.slice(0, parts.length - idx).join("-"));
  return names.map((name) => otherNames[name] ?? name);
};
