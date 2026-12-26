"use client";
import { usePage } from "@libs/util/client";
import { Copy } from "akanjs/ui";
import { cloneElement, isValidElement, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { useShareSheet } from "../webkit/useShareSheet";

interface ShareProps {
  title: string;
  url: string;
  children: ReactNode;
}

export const Share = ({ title, url, children }: ShareProps) => {
  const { l } = usePage();
  const { canShare, openShareSheet } = useShareSheet({ title, url });

  if (canShare) {
    if (isValidElement<{ onClick?: (event: MouseEvent) => void | Promise<void> }>(children)) {
      const child = children as ReactElement<{ onClick?: (event: MouseEvent) => void | Promise<void> }>;
      return cloneElement(child, {
        onClick: async (event: MouseEvent) => {
          await child.props.onClick?.(event);
          if (event.defaultPrevented) return;
          await openShareSheet({ title, url });
        },
      });
    }

    return (
      <span className="cursor-pointer" onClick={() => void openShareSheet({ title, url })}>
        {children}
      </span>
    );
  }

  return (
    <Copy text={url} copyMessage={l("util.linkCopied")}>
      {children}
    </Copy>
  );
};
