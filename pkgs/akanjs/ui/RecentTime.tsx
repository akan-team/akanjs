import { type Dayjs, dayjs } from "akanjs/base";
import { usePage } from "akanjs/client";
import { isServerComponent } from "./isServerComponent";
import { type RecentTimeRelativeFormat, recentTimeRelativeLabel } from "./recentTimeLabel";
import { RecentTimeText } from "./RecentTimeText";

export type {
  RecentTimeRelative,
  RecentTimeRelativeFormat,
  RecentTimeRelativeStyle,
  RecentTimeRelativeUnit,
} from "./recentTimeLabel";

export interface RecentTimeProps {
  /** Null renders nothing; an epoch placeholder renders --:--. */
  date: Date | Dayjs | null;
  /** The unit past which a formatted date replaces the relative label. */
  breakUnit?: Intl.RelativeTimeFormatUnit;
  /** `"full"` always includes date and time. */
  format?: "full" | "auto";
  /** `"fromNow"` (default) keeps dayjs locale strings (`하루 전`); `"always"` / `"auto"` use `Intl.RelativeTimeFormat`
   *  (`1일 전` vs `어제`); a function replaces the label, returning `defaultLabel` to keep it. A server component's
   *  function runs once, on the server, so its label does not count on. */
  relative?: RecentTimeRelativeFormat;
  /** The zone its days and dates are of, by IANA name. Left out, it is the app's `i18n.timeZone`, or else the visitor's. */
  timeZone?: string | null;
  className?: string;
}

export const RecentTime = ({ date, breakUnit, format, relative = "fromNow", timeZone, className }: RecentTimeProps) => {
  const { lang } = usePage();
  if (!date) return null;
  if (dayjs(0).isSame(date) || dayjs(-1).isSame(date)) return <span>--:--</span>;

  const props = { at: dayjs(date).valueOf(), lang, breakUnit, format, timeZone, className };
  if (!isServerComponent) return <RecentTimeText {...props} relative={relative} />;
  const drawnAt = Date.now();
  if (typeof relative !== "function") return <RecentTimeText {...props} relative={relative} drawnAt={drawnAt} />;
  const wording = recentTimeRelativeLabel(props.at, drawnAt, { lang, breakUnit, relative, timeZone }) ?? undefined;
  return <RecentTimeText {...props} relative="fromNow" wording={wording} drawnAt={drawnAt} />;
};
