"use client";
import { ShellState, usePage } from "akanjs/client";
import { cloneElement, isValidElement, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { pressableProps } from "./focusables";
import { useCopyText } from "./useCopyText";

export interface CopyProps {
  /** Defaults to an empty string. */
  text?: string;
  /** Defaults to a localized "Copied". */
  copyMessage?: string;
  children: ReactNode;
}

export const Copy = ({ text, copyMessage, children }: CopyProps) => {
  const { l } = usePage();
  const copyText = useCopyText();
  const handleCopy = async () => {
    if (!(await copyText(text ?? ""))) return;
    ShellState.showMessage({
      content: copyMessage ?? l.trans({ en: "Copied", ko: "복사되었습니다" }),
      type: "success",
    });
  };

  if (isValidElement<{ onClick?: (event: MouseEvent) => void | Promise<void> }>(children)) {
    const child = children as ReactElement<{ onClick?: (event: MouseEvent) => void | Promise<void> }>;
    const isPlainBox = child.type === "span" || child.type === "div";
    return cloneElement(child, {
      ...(isPlainBox ? pressableProps : null),
      onClick: async (event: MouseEvent) => {
        await child.props.onClick?.(event);
        await handleCopy();
      },
    });
  }

  return (
    <span
      {...pressableProps}
      onClick={() => {
        void handleCopy();
      }}
    >
      {children}
    </span>
  );
};
