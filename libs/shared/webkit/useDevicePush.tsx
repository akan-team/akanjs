"use client";
import { DesktopPush, PushOff, type PushToken, usePushNotification } from "@libs/util/webkit";
import type { PushRegisterOptions } from "akanjs/client/native/push";
import { Logger } from "akanjs/common";
import { useEffect, useRef } from "react";
import { getLiveSelf, getSelf } from "./cookie";

interface DevicePushOptions extends PushRegisterOptions {
  onToken: (pushToken: PushToken) => Promise<void> | void;
  onNone: (permission: string) => Promise<void> | void;
}

/**
 * Hands this device's push token over on every visit and on every token a native shell rotates, and never asks for
 * permission: a token is rotated by FCM and dropped on a reinstall, so a token stored once goes stale on its
 * own. The permission prompt belongs to the switch on the settings page — Chrome ignores a request with no
 * gesture behind it and iOS throws, so asking here would only ever fail.
 */
export const useDevicePush = (options: DevicePushOptions) => {
  const pushNotification = usePushNotification({ buttons: options.buttons, answers: options.answers });
  const optionsRef = useRef(options);
  optionsRef.current = options;
  useEffect(() => {
    let settledFor: string | null = null;
    const registerDevice = async (selfId: string) => {
      const permission = await pushNotification.getPermission();
      const isOff = await PushOff.has(selfId);
      const pushToken = permission === "granted" && !isOff ? await pushNotification.getToken() : undefined;
      if (pushToken) await optionsRef.current.onToken(pushToken);
      else await optionsRef.current.onNone(permission);
      return !!pushToken || isOff;
    };
    const initialize = async () => {
      const selfId = getLiveSelf()?.id ?? null;
      if (selfId === settledFor) return;
      settledFor = selfId;
      if (!selfId) return;
      try {
        if (!(await registerDevice(selfId)) && settledFor === selfId) settledFor = null;
      } catch (error) {
        settledFor = null;
        Logger.warn(`This device's push token is not stored yet: ${String(error)}`);
      }
    };
    const onAuth = () => void initialize();
    //? An expired token still names the person: only one that names nobody is a sign-out.
    const onSignOut = () => {
      if (!getSelf()) void DesktopPush.forget().catch(() => undefined);
    };
    //? The system's own settings allow notifications without a word to a page that kept running behind them.
    const onVisible = () => {
      if (document.visibilityState === "visible") void initialize();
    };
    void initialize();
    window.addEventListener("akan:auth", onAuth);
    window.addEventListener("akan:auth", onSignOut);
    window.addEventListener("online", onAuth);
    document.addEventListener("visibilitychange", onVisible);
    const renew = async (pushToken: PushToken) => {
      const selfId = getLiveSelf()?.id;
      if (selfId && !(await PushOff.has(selfId))) await optionsRef.current.onToken(pushToken);
    };
    const offTokenChange = pushNotification.onTokenChange((pushToken) => {
      void renew(pushToken).catch(() => {
        settledFor = null;
      });
    });
    const offRevoked = DesktopPush.onRevoked(() => {
      settledFor = null;
      void optionsRef.current.onNone("granted");
    });
    return () => {
      window.removeEventListener("akan:auth", onAuth);
      window.removeEventListener("akan:auth", onSignOut);
      window.removeEventListener("online", onAuth);
      document.removeEventListener("visibilitychange", onVisible);
      offTokenChange();
      offRevoked();
    };
  }, []);
};
