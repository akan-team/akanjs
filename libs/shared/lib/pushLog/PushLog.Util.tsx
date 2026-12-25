"use client";
import { st } from "@libs/shared/client";
import { cn } from "akanjs/client";
import { Link } from "akanjs/ui";
import type { ReactNode } from "react";

interface OpenProps {
  className?: string;
  pushLogId: string;
  href: string;
  wideHref?: string | null;
  isUnread: boolean;
  children: ReactNode;
}
export const Open = ({ className, pushLogId, href, wideHref, isUnread, children }: OpenProps) => {
  const onClick = () => {
    if (isUnread) void st.do.readPushLog(pushLogId);
  };
  const look = cn("block hover:bg-muted", className);
  if (!wideHref)
    return (
      <Link href={href} className={look} onClick={onClick}>
        {children}
      </Link>
    );
  //? One link a width, so that a new tab and the link's own menu lead where a press does.
  return (
    <>
      <Link href={href} className={cn(look, "md:hidden")} onClick={onClick}>
        {children}
      </Link>
      <Link href={wideHref} className={cn(look, "max-md:hidden")} onClick={onClick}>
        {children}
      </Link>
    </>
  );
};
