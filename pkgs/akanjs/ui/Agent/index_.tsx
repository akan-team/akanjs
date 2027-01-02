"use client";
import { needsBrowser } from "akanjs/webkit";
import { type ComponentType, Suspense } from "react";
import type { LazyPreload } from "../../webkit/lazy";
import { useIsHydrated } from "../useIsHydrated";
import ChatOrOverride, { type ChatProps } from "./Chat";
import { chatCode } from "./chatCode";

//? The page's own HTML never holds a chat: which launcher it draws, and whether it is open, only the browser knows.
const BrowserChat = (props: ChatProps) => {
  if (!useIsHydrated()) {
    needsBrowser();
    return null;
  }
  return (
    <Suspense>
      <ChatOrOverride {...props} />
    </Suspense>
  );
};

export const Chat: ComponentType<ChatProps> & LazyPreload = /* @__PURE__ */ Object.assign(BrowserChat, {
  preload: async () => {
    if (typeof window !== "undefined") await chatCode.preload();
  },
});
