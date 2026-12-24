import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat.js";
import { dateLocaleNames } from "./dateLocaleName";

interface RequestStore {
  dateLocale?: string;
}

interface RequestDate {
  $L: string;
  parse(config: { locale?: string }): void;
}

//? The slot `akanjs/fetch` keeps the request in, whose copy may be another bundle's.
const scope = globalThis as { __AKAN_REQUEST_STORAGE__?: { getStore(): RequestStore | undefined } };
const requestStore = () => scope.__AKAN_REQUEST_STORAGE__?.getStore();
const localeOf = ({ dateLocale }: RequestStore) => {
  const name = dateLocale?.toLowerCase() ?? "en";
  return name in dayjs.Ls ? name : "en";
};

//? dayjs keeps one locale for the whole process, where pages in different languages render at once. While a request's
//? page renders, a date takes that request's locale, and `dayjs.locale(name)` changes no other's.
//? `customParseFormat` first: it parses a date given with a format without calling the `parse` it replaced.
dayjs.extend(customParseFormat);
dayjs.extend((_, DateClass) => {
  const proto = DateClass.prototype as unknown as RequestDate;
  const { parse } = proto;
  proto.parse = function (config) {
    const store = config.locale ? undefined : requestStore();
    if (store) this.$L = localeOf(store);
    parse.call(this, config);
  };
  const setLocale = dayjs.locale;
  dayjs.locale = (preset, object, isLocal) => {
    const store = requestStore();
    if (!store || isLocal) return setLocale(preset, object, isLocal);
    if (typeof preset === "string" && !object)
      store.dateLocale = [preset, ...dateLocaleNames(preset)].find((name) => name.toLowerCase() in dayjs.Ls);
    else if (preset) store.dateLocale = setLocale(preset, object, true);
    return localeOf(store);
  };
});
