import { type Dayjs, dayjs } from "akanjs/base";
import { usePage } from "akanjs/client";
import { TimeText } from "./TimeText";
import { zonedText } from "./zonedText";

export interface TimeProps {
  /** Null renders nothing; a `Date` field nobody has set renders --:--. */
  date: Date | Dayjs | null;
  /** A dayjs format. */
  format?: string;
  /** The zone everybody sees it in, by IANA name; the visitor's own when left out. */
  timeZone?: string | null;
  className?: string;
}

export const Time = ({ date, format = "YYYY-MM-DD HH:mm", timeZone, className }: TimeProps) => {
  const { lang } = usePage();
  if (!date) return null;
  const at = dayjs(date).valueOf();
  if (at === -1 || Number.isNaN(at)) return <span className={className}>--:--</span>;
  if (!timeZone) return <TimeText at={at} lang={lang} format={format} className={className} />;
  return (
    //? Suppressed for a browser that knows the zone by older rules than the server: the server's text stays.
    <time dateTime={new Date(at).toISOString()} className={className} suppressHydrationWarning>
      {zonedText(at, { timeZone, lang, format })}
    </time>
  );
};
