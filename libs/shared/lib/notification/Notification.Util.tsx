"use client";
import { cnst, st, usePage } from "@libs/shared/client";
import { type PushFailure, usePushNotification } from "@libs/util/webkit";
import { cn, desktopPlatform } from "akanjs/client";
import { Select, Switch } from "akanjs/ui";
import { useEffect, useState } from "react";

interface PushSettingProps {
  className?: string;
  notiSetting: cnst.NotiSetting["value"];
  showDesc?: boolean;
}

export const PushSetting = ({ className, notiSetting: initialNotiSetting, showDesc = true }: PushSettingProps) => {
  const { l } = usePage();
  const self = st.use.self();
  const deviceToken = st.use.deviceToken();
  const pushRegistered = st.use.pushRegistered();
  const notiSetting = st.use.notiSetting();
  const pushNotification = usePushNotification();
  const isDesktop = !!desktopPlatform();
  //? A desktop app without the push plugin has no switch to show, and knows it only once the plugin has loaded.
  const [block, setBlock] = useState<PushFailure | null>(isDesktop ? "unsupported" : null);
  const [isBusy, setIsBusy] = useState(false);

  // The one mount read this screen cannot avoid: a push token exists only in the browser, so no route can
  // fetch it. The saved setting comes down as a prop instead of a second round trip.
  useEffect(() => {
    const load = async () => {
      setBlock(await pushNotification.getBlock());
      const permission = await pushNotification.getPermission();
      const pushToken = permission === "granted" ? await pushNotification.getToken() : undefined;
      await st.do.loadPushState(pushToken?.token ?? null, permission, initialNotiSetting);
    };
    void load();
  }, []);

  const checked = pushRegistered === true;
  const isUnavailable = block === "unsupported" || block === "notConfigured" || block === "needsHomeScreen";
  const blockTexts = {
    unsupported: l("notification.pushUnsupported"),
    needsHomeScreen: l("notification.pushNeedsHomeScreen"),
    notConfigured: l("notification.pushNotConfigured"),
    denied: l("notification.pushDenied"),
    dismissed: l("notification.pushDismissed"),
    failed: l("notification.pushFailed"),
  };

  const toggle = async (on: boolean) => {
    setIsBusy(true);
    try {
      if (!on) {
        if (deviceToken) await st.do.unregisterPushToken(deviceToken);
        return;
      }
      const { pushToken, failure } = await pushNotification.enable();
      if (!pushToken) {
        setBlock(failure);
        await st.do.loadPushState(null, await pushNotification.getPermission());
        return;
      }
      setBlock(null);
      await st.do.registerPushToken(pushToken);
    } finally {
      setIsBusy(false);
    }
  };

  st.tool("setPushOnThisDevice", {
    guard: ({ on }) =>
      isUnavailable
        ? "This browser cannot receive push notifications."
        : on === checked
          ? `Push is already ${on ? "on" : "off"} on this device.`
          : true,
  })
    .desc("Turn push notifications on or off for the browser the person is looking at.")
    .arg("on", Boolean)
    .exec(toggle);

  st.tool("setNotiSetting")
    .desc(
      "Set how much this account is notified: normal for everything, fewer for only what needs acting on, block for nothing.",
    )
    .arg("notiSetting", cnst.NotiSetting)
    .exec(async (setting) => {
      await st.do.setNotiSettingOfSelf(self.id, setting);
    });

  return (
    <div className={cn("flex flex-col gap-4", className)}>
      {isDesktop && block === "unsupported" ? null : (
        <>
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-lg">{l("notification.pushOnThisDevice")}</p>
              {showDesc ? (
                <p className="mt-1 text-sm text-muted-foreground">{l("notification.pushOnThisDeviceDesc")}</p>
              ) : null}
            </div>
            <Switch
              aria-label={l("notification.pushOnThisDevice")}
              checked={checked}
              disabled={isUnavailable || isBusy}
              onChange={toggle}
            />
          </div>
          {block ? (
            <p className={cn("text-sm", isUnavailable ? "text-muted-foreground" : "text-destructive")}>
              {blockTexts[block]}
            </p>
          ) : showDesc && !isDesktop ? (
            <p className="text-sm text-muted-foreground">{l("notification.pushInstallForIos")}</p>
          ) : null}
        </>
      )}
      <Select
        label={l("notification.notiSetting")}
        value={notiSetting}
        options={cnst.NotiSetting}
        onChange={async (setting) => {
          await st.do.setNotiSettingOfSelf(self.id, setting);
        }}
      />
    </div>
  );
};
