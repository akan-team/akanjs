import { type Dayjs, dayjs } from "akanjs/base";
import localizedFormat from "dayjs/plugin/localizedFormat.js";

let write = (date: Dayjs, format: string) => date.format(format);

//? On a class of its own: in dayjs' class every `format("LL")` would write something else on the pages with a `Time`.
dayjs.extend((_, DateClass, factory) => {
  class LocalizedDate extends DateClass {
    //? Looked up at each call: a plugin the app adds later replaces it in dayjs' class.
    override format(template?: string) {
      return DateClass.prototype.format.call(this, template);
    }
  }
  localizedFormat(undefined, LocalizedDate, factory);
  write = (date, format) => LocalizedDate.prototype.format.call(date, format);
});

/** `date` in a dayjs format, where `LL` and its kind are the date as its language writes it. */
export const localizedText = (date: Dayjs, format: string) => write(date, format);
