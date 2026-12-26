"use client";
import { desktopPlatform, normalizeDeepLinkHref, router } from "akanjs/client";
import { appWindow, createWindow } from "akanjs/client/native/window";

//? The desktop shell sends window.open of another origin to the system browser and opens nothing for its own pages.
const openInNewWindow = async (href: string) => {
  const url = new URL(href, window.location.href);
  if (!desktopPlatform() || url.origin !== window.location.origin) {
    window.open(url.href, "_blank", "noopener");
    return;
  }
  const path = `${url.pathname}${url.search}${url.hash}`;
  if (appWindow.implementation("create") === "native") await createWindow({ path });
  else router.push(normalizeDeepLinkHref(path));
};

export const useNewWindow = () => ({ openInNewWindow });
