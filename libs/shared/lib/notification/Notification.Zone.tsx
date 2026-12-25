"use client";
import { st } from "@libs/shared/client";
import { useDevicePush } from "@libs/shared/webkit";
import type { PushToken } from "@libs/util/webkit";

interface InitializeProps {
  onPushToken?: (pushToken: PushToken) => Promise<void> | void;
}
export const Initialize = ({ onPushToken }: InitializeProps) => {
  useDevicePush({
    onToken: async (pushToken) => {
      if (onPushToken) await onPushToken(pushToken);
      else await st.do.renewPushToken(pushToken);
    },
    onNone: async (permission) => await st.do.loadPushState(null, permission),
  });
  return null;
};
