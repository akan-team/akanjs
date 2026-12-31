"use client";
import { cn, router } from "akanjs/client";
import type { KeyboardEvent, ReactNode } from "react";
import { VisitorMove } from "../../client/visitorMove";

export interface ActionProps {
  className?: string;
  children?: ReactNode;
}

export interface BackProps extends ActionProps {
  /** Where to go when there is no history to go back to, as on a deep link or a freshly opened app; a browser tab this
   * app opened closes instead. */
  fallback?: string;
}

export const Back = ({ className, children, fallback }: BackProps) => (
  <button
    type="button"
    className={cn("cursor-pointer", className)}
    onClick={() => VisitorMove.make(() => (fallback === undefined ? router.back() : router.backOrFallback(fallback)))}
  >
    {children}
  </button>
);

interface PressableProps extends ActionProps {
  onPress: () => void;
}
//? Not a `<button>`, which is as wide as its text: an app's own layout rests on the block these have always been.
const Pressable = ({ className, children, onPress }: PressableProps) => {
  const pressByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    if (!event.repeat) event.currentTarget.click();
  };
  return (
    <div
      role="button"
      tabIndex={0}
      className={cn("cursor-pointer", className)}
      onClick={() => onPress()}
      onKeyDown={pressByKey}
    >
      {children}
    </div>
  );
};

export const Close = ({ className, children }: ActionProps) => (
  <Pressable className={className} onPress={() => window.close()}>
    {children}
  </Pressable>
);

export interface LangProps extends ActionProps {
  lang: "ko" | "en" | (string & {});
}
export const Lang = ({ className, lang, children }: LangProps) => (
  <Pressable className={className} onPress={() => router.setLang(lang)}>
    {children}
  </Pressable>
);
