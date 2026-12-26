"use client";
import { needsBrowser } from "akanjs/webkit";
import { type ComponentType, Suspense, useSyncExternalStore } from "react";
import type { LazyPreload } from "../../webkit/lazy";
import ChatOrOverride, { type ChatProps } from "./Chat";
import { chatCode } from "./chatCode";

const unchanging = () => () => undefined;

//? The page's own HTML never holds a chat: which launcher it draws, and whether it is open, only the browser knows.
const BrowserChat = (props: ChatProps) => {
  const isHydrated = useSyncExternalStore(
    unchanging,
    () => true,
    () => false,
  );
  if (!isHydrated) {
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
