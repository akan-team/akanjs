"use client";
import { msg } from "@libs/shared/client";
import { takeNotSentFiles } from "@libs/shared/webkit";
import { isNativeShell } from "akanjs/client";
import { useEffect } from "react";

const lookAgainMs = 30 * 1000;

/** Tells the person that a file handed to the phone was refused, which may have happened while the app was closed. */
export const NotSentFiles = () => {
  useEffect(() => {
    if (!isNativeShell()) return;
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      const count = await takeNotSentFiles().catch(() => 0);
      if (count) msg.error("file.notSent");
    };
    void look();
    const timer = setInterval(() => void look(), lookAgainMs);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);
  return null;
};
