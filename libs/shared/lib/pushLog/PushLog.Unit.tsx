import { type cnst, usePage } from "@libs/shared/client";
import { badgeRecipe } from "@libs/util/ui";
import { cn } from "akanjs/client";
import { BiBell, BiMessageSquareDots } from "react-icons/bi";

const agoKeys = {
  now: "pushLog.justNow",
  minute: "pushLog.minutesAgo",
  hour: "pushLog.hoursAgo",
  day: "pushLog.daysAgo",
} as const;

interface RowProps {
  className?: string;
  pushLog: cnst.LightPushLog;
  newNum?: number;
}
export const Row = ({ className, pushLog, newNum = 0 }: RowProps) => {
  const { l } = usePage();
  const isUnread = pushLog.isUnread();
  const ago = pushLog.ago();
  const Icon = pushLog.url?.includes("/chat/") ? BiMessageSquareDots : BiBell;
  return (
    <div className={cn("flex items-start gap-3 px-3 py-2.5", className)}>
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-foreground">
        <Icon />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className={cn("min-w-0 flex-1 truncate text-sm text-foreground", isUnread && "font-semibold")}>
            {pushLog.title}
          </p>
          {newNum > 1 ? (
            <span className={badgeRecipe({ variant: "primary", size: "xs" }, "shrink-0")}>
              {l("pushLog.newNum", { count: newNum > 9 ? "9+" : newNum })}
            </span>
          ) : null}
          <time suppressHydrationWarning className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {ago.unit === "date" ? pushLog.createdAt.format("YYYY.MM.DD") : l(agoKeys[ago.unit], { count: ago.count })}
          </time>
          {isUnread ? (
            <span
              role="img"
              aria-label={l("pushLogStatus.unread")}
              title={l("pushLogStatus.unread")}
              className="size-2 shrink-0 rounded-full bg-primary"
            />
          ) : (
            <span className="size-2 shrink-0" />
          )}
        </div>
        {pushLog.content ? (
          <p className={cn("mt-0.5 line-clamp-2 text-sm", isUnread ? "text-foreground" : "text-muted-foreground")}>
            {pushLog.content}
          </p>
        ) : null}
      </div>
    </div>
  );
};
