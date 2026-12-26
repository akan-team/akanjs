import { type Dayjs, dayjs } from "akanjs/base";
import { usePage } from "akanjs/client";
import { TimeText } from "./TimeText";
import { zonedText } from "./zonedText";

export interface TimeProps {
  /** Null renders nothing; a `Date` field nobody has set renders --:--. */
  date: Date | Dayjs | null;
  /** A dayjs format. */
  format?: string;
  /** The zone everybody sees it in, by IANA name. Left out, it is the app's `i18n.timeZone`, or else the visitor's. */
  timeZone?: string | null;
  className?: string;
}

//? Chrome knows `JST` and Bun does not. The server then drew its own time, which `suppressHydrationWarning` keeps.
const redrawIn = (text: string) => (time: HTMLTimeElement | null) => {
  if (!time?.dataset.unknownZone) return;
  delete time.dataset.unknownZone;
  time.textContent = text;
};

export const Time = ({ date, format = "YYYY-MM-DD HH:mm", timeZone, className }: TimeProps) => {
  if (process.env.AKAN_PUBLIC_TIME_ZONE) timeZone ||= process.env.AKAN_PUBLIC_TIME_ZONE;
  const { lang } = usePage();
  if (!date) return null;
  const at = dayjs(date).valueOf();
  if (at === -1 || Number.isNaN(at)) return <span className={className}>--:--</span>;
  const text = timeZone ? zonedText(at, { timeZone, lang, format }) : null;
  if (text === null)
    return <TimeText at={at} lang={lang} format={format} className={className} unknownZone={timeZone || undefined} />;
  return (
    //? Suppressed for a browser that knows the zone by older rules than the server: the server's text stays.
    <time
      ref={typeof window === "undefined" ? undefined : redrawIn(text)}
      dateTime={new Date(at).toISOString()}
      className={className}
      suppressHydrationWarning
    >
      {text}
    </time>
  );
};
