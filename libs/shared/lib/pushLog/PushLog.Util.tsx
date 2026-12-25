"use client";
import { st } from "@libs/shared/client";
import { cn, router } from "akanjs/client";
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
  return (
    <Link
      href={href}
      className={cn("block hover:bg-muted", className)}
      onClick={(event) => {
        if (isUnread) void st.do.readPushLog(pushLogId);
        if (!wideHref || !window.matchMedia("(min-width: 768px)").matches) return;
        event.preventDefault();
        void router.push(wideHref);
      }}
    >
      {children}
    </Link>
  );
};
