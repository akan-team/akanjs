"use client";
import { msg, ShellState, Translator, usePage } from "akanjs/client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HeldMessages } from "../../client/heldMessages";
import type { PageNotices } from "../../client/pageNotices";
import { timerMs } from "../../common/timerMs";
import { Toast, type ToastMessage, type ToastType } from "../Toast";
import { typedFields } from "./typedFields";

interface MsgOption {
  key?: string;
  duration?: number;
  data?: Record<string, string | number>;
}

interface ArmedMessage {
  message: Omit<ToastMessage, "leaving">;
  timeoutId: ReturnType<typeof setTimeout> | undefined;
}

// An override with no exit animation never fires `onClosed`, so a leaving message is dropped after this anyway.
const exitGraceMs = 2000;
const readAgainMs = 1000;
const noticesAfterMs = 2000;

//? After a tap a phone holds `:hover` until the next tap elsewhere, which would keep the toast up.
const isBeingRead = (toasts: Element) =>
  toasts.contains(document.activeElement) || (matchMedia("(hover: hover)").matches && toasts.matches(":hover"));

interface MessagesProps {
  notices?: PageNotices;
}
export const Messages = ({ notices }: MessagesProps) => {
  const messages = ShellState.use("messages");
  const pageState = ShellState.use("pageState");
  const { l, lang } = usePage();
  const [drawer, setDrawer] = useState<typeof import("./PageNotices") | null>(null);
  const [portalElement, setPortalElement] = useState<HTMLElement | null>(null);
  const [leavingKeys, setLeavingKeys] = useState<string[]>([]);
  const timers = useRef(new Map<string, ArmedMessage>());
  const toastsRef = useRef<HTMLDivElement>(null);

  const dropMessage = (key: string) => {
    const armed = timers.current.get(key);
    if (armed) {
      clearTimeout(armed.timeoutId);
      timers.current.delete(key);
    }
    setLeavingKeys((keys) => keys.filter((leavingKey) => leavingKey !== key));
    ShellState.hideMessage(key);
  };

  const startLeaving = (key: string) => {
    const armed = timers.current.get(key);
    if (armed) {
      clearTimeout(armed.timeoutId);
      timers.current.set(key, { message: armed.message, timeoutId: setTimeout(() => dropMessage(key), exitGraceMs) });
    }
    setLeavingKeys((keys) => (keys.includes(key) ? keys : [...keys, key]));
  };

  const endCountdown = (key: string) => {
    const armed = timers.current.get(key);
    if (armed && toastsRef.current && isBeingRead(toastsRef.current))
      armed.timeoutId = setTimeout(() => endCountdown(key), readAgainMs);
    else startLeaving(key);
  };

  useEffect(() => {
    if (typeof document === "undefined") return;
    setPortalElement(document.body);
  }, []);

  useEffect(() => {
    const running = timers.current;
    const rearmed: string[] = [];
    for (const message of messages) {
      const armed = running.get(message.key);
      // `showMessage` replaces the object for a re-shown key, so identity (not a list change) restarts a countdown.
      if (armed?.message === message) continue;
      if (armed) {
        clearTimeout(armed.timeoutId);
        rearmed.push(message.key);
      }
      running.set(message.key, {
        message,
        //? A duration of 0 or less keeps the message until one with its key replaces it, as antd's `duration: 0` does.
        timeoutId:
          message.duration > 0
            ? setTimeout(() => endCountdown(message.key), timerMs(message.duration * 1000))
            : undefined,
      });
    }
    for (const [key, armed] of [...running]) {
      if (messages.some((message) => message.key === key)) continue;
      clearTimeout(armed.timeoutId);
      running.delete(key);
    }
    setLeavingKeys((keys) => {
      const alive = keys.filter((key) => !rearmed.includes(key) && messages.some((message) => message.key === key));
      return alive.length === keys.length ? keys : alive;
    });
  }, [messages]);

  useEffect(() => {
    const running = timers.current;
    return () => {
      for (const armed of running.values()) clearTimeout(armed.timeoutId);
      running.clear();
    };
  }, []);

  useEffect(() => {
    //? A toast is shown once, so a key of a group the route's dictionary files left out waits for that group's file;
    //? the toasts after it wait too, or a late `loading` would replace the `success` sent to close it.
    let waiting: Promise<unknown> | null = null;
    const show =
      (type: ToastType) =>
      (msgKey: `${string}.${string}`, option = {} as MsgOption) => {
        const send = () =>
          ShellState.showMessage({
            type,
            key: option.key,
            duration: option.duration,
            content: l(msgKey as "base.new", option.data),
          });
        const ready = Translator.ready(lang, msgKey);
        if (!ready && !waiting) return send();
        const shown = Promise.all([waiting, ready]).then(send);
        waiting = shown;
        void shown.finally(() => {
          if (waiting === shown) waiting = null;
        });
      };
    Object.assign(msg, {
      info: show("info"),
      success: show("success"),
      error: show("error"),
      warning: show("warning"),
      loading: show("loading"),
    });
    for (const { type, key, option } of HeldMessages.take()) msg[type](key, option);
  }, []);
  useEffect(() => {
    //? Held in memory before it is needed: a lost line keeps this file away, and a deploy takes it with the others.
    const hold = () =>
      void import("./PageNotices").then(setDrawer, () => window.addEventListener("online", hold, { once: true }));
    const timer = setTimeout(hold, noticesAfterMs);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => drawer?.giveNotices(typedFields, notices), [drawer]);
  if (!portalElement) return null;
  const toastMessages: ToastMessage[] = messages.map((message) => ({
    ...message,
    content: drawer ? drawer.contentOf(message, l) : message.content,
    leaving: leavingKeys.includes(message.key),
  }));
  // Portalled: `#pageContainers` is `isolation: isolate`, so no z-index inside it rises above a body-level overlay.
  return createPortal(
    // Mounted before any message: a reader speaks what is added to a live region, not one that arrives already filled.
    <div ref={toastsRef} aria-live="polite" className="contents">
      {toastMessages.length ? (
        <Toast
          messages={toastMessages}
          topSafeArea={pageState.topSafeArea}
          onClose={startLeaving}
          onClosed={dropMessage}
        />
      ) : null}
    </div>,
    portalElement,
  );
};
