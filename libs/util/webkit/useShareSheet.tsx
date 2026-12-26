"use client";
import { isNativeApp } from "akanjs/client/native";
import { share } from "akanjs/client/native/share";
import { useEffect, useState } from "react";

interface ShareSheetData {
  title: string;
  url: string;
}

//? The share plugin answers only in a shell whose target declares it; elsewhere the WebView's own Web Share is tried.
const isNativeShare = () => isNativeApp() && share.isSupported("share");

export const useShareSheet = (data?: ShareSheetData) => {
  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    if (isNativeShare()) {
      void share.canShare(data).then(
        ({ value }) => setCanShare(value),
        () => setCanShare(false),
      );
      return;
    }
    setCanShare(
      typeof navigator.share === "function" &&
        (!data || typeof navigator.canShare !== "function" || navigator.canShare(data)),
    );
  }, [data?.title, data?.url]);
  const openShareSheet = async (target: ShareSheetData) => {
    if (isNativeShare()) {
      await share.share(target);
      return;
    }
    await navigator.share(target);
  };
  return { canShare, openShareSheet };
};
