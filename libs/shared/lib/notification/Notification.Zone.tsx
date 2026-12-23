"use client";
import { st } from "@libs/shared/client";
import { getSelf } from "@libs/shared/webkit";
import { type PushToken, usePushNotification } from "@libs/util/webkit";
import { useEffect } from "react";

interface InitializeProps {
  onPushToken?: (pushToken: PushToken) => Promise<void> | void;
}

/**
 * Re-registers the device on every visit, on a sign-in without a reload, and on every token a native shell rotates, and never asks for
 * permission: a token is rotated by FCM and dropped on a reinstall, so a token stored once goes stale on its
 * own. The permission prompt belongs to the switch on the settings page — Chrome ignores a request with no
 * gesture behind it and iOS throws, so asking here would only ever fail.
 */
export const Initialize = ({ onPushToken }: InitializeProps) => {
  const pushNotification = usePushNotification();

  useEffect(() => {
    let registeredFor: string | null = null;
    const register = async (pushToken: PushToken) => {
      if (onPushToken) await onPushToken(pushToken);
      else await st.do.registerPushToken(pushToken);
    };
    const registerDevice = async () => {
      const permission = await pushNotification.getPermission();
      if (permission !== "granted") {
        await st.do.loadPushState(null, permission);
        return;
      }
      const pushToken = await pushNotification.getToken();
      if (!pushToken) {
        await st.do.loadPushState(null, "granted");
        return;
      }
      await register(pushToken);
    };
    const initialize = async () => {
      const selfId = getSelf()?.id ?? null;
      if (selfId === registeredFor) return;
      registeredFor = selfId;
      if (!selfId) return;
      try {
        await registerDevice();
      } catch (error) {
        registeredFor = null;
        throw error;
      }
    };
    const onAuth = () => void initialize();
    void initialize();
    window.addEventListener("akan:auth", onAuth);
    const offTokenChange = pushNotification.onTokenChange((pushToken) => {
      if (getSelf()) void register(pushToken);
    });
    return () => {
      window.removeEventListener("akan:auth", onAuth);
      offTokenChange();
    };
  }, [onPushToken]);

  return null;
};
