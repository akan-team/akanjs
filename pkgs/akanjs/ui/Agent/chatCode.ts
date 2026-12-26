"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LazyCode } from "../../webkit/lazyCode";
import { ChatReload } from "./ChatReload";

export type ChatBodyModule = typeof import("./ChatBody");

export const chatCode = /* @__PURE__ */ new LazyCode<ChatBodyModule>(() => import("./ChatBody"));

interface ChatCodeWish {
  open: boolean;
  isNeededClosed: boolean;
  mayReload: () => boolean;
}

/** The chat's code, fetched once it is wanted, and after a failure again each time it is opened or `load` is called. */
export const useChatCode = (code: LazyCode<ChatBodyModule>, { open, isNeededClosed, mayReload }: ChatCodeWish) => {
  const module = useSyncExternalStore(
    code.subscribe,
    () => code.module,
    () => null,
  );
  const [isFailed, setFailed] = useState(false);
  const isLoading = useRef(false);
  const load = async () => {
    if (code.module || isLoading.current) return;
    isLoading.current = true;
    setFailed(false);
    try {
      await code.read();
    } catch (error) {
      if (!mayReload() || !(await ChatReload.start(error))) ChatReload.tell(error);
      setFailed(true);
    }
    isLoading.current = false;
  };
  useEffect(() => {
    if (open || isNeededClosed) void load();
  }, [open, isNeededClosed]);
  return { module, isFailed, load };
};
