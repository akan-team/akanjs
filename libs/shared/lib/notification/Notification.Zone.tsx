"use client";
import { st } from "@libs/shared/client";
import { useDevicePush } from "@libs/shared/webkit";
import type { PushToken } from "@libs/util/webkit";
import type { PushButtons } from "akanjs/client/native/push";

interface InitializeProps {
  /** The buttons a push may name, the same object `push()` picks a name from. */
  buttons?: PushButtons;
  onPushToken?: (pushToken: PushToken) => Promise<void> | void;
}
export const Initialize = ({ buttons, onPushToken }: InitializeProps) => {
  useDevicePush({
    buttons,
    onToken: async (pushToken) => {
      if (onPushToken) await onPushToken(pushToken);
      else await st.do.renewPushToken(pushToken);
    },
    onNone: async (permission) => await st.do.loadPushState(null, permission),
  });
  return null;
};
