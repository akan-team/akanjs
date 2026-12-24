"use client";
import { ShellState, usePage } from "akanjs/client";

const writeText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    //? The browser offers its clipboard to a secure origin only, which a phone on the dev server's address is not.
    const focused = document.activeElement;
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.append(textarea);
    textarea.select();
    const isCopied = document.execCommand("copy");
    textarea.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    return isCopied;
  }
};

export const useCopyText = () => {
  const { l } = usePage();
  return async (text: string) => {
    const isCopied = await writeText(text);
    if (!isCopied) ShellState.showMessage({ content: l("base.agentCopyFailed"), type: "error" });
    return isCopied;
  };
};
