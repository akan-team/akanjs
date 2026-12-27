import { Logger } from "akanjs/common";
import { shellBoot } from "../base/shellBoot";
import { isNativeApp, shellPlatform } from "./nativeShell";
import { sessionOwner } from "./sessionIdentity";

export { desktopPlatform, isNativeApp, isNativeShell, nativePlatform } from "./nativeShell";

//* Loading core connects the bridge, hands macOS printing to the shell and forwards a dev console, so a shell starts it.
//? Through a file of its own: `import()` of core itself keeps every export, even where the page imports it statically.
if (shellPlatform())
  import("./nativeBoot").catch((error: unknown) => {
    Logger.error(`@akanjs/native/core did not load, so this shell's native bridge is not connected: ${String(error)}`);
  });
//? A browser keeps the files a person opened for them alone, and has no shell that is told who that is.
else if (typeof window !== "undefined")
  Object.assign(globalThis, { __AKAN_NATIVE__: Object.assign(shellBoot() ?? {}, { person: sessionOwner }) });

/** http(s) in the in-app browser, anything else (mailto:, tel:) in the app the system picks. */
export const openExternalUrl = async (url: string) => {
  if (!isNativeApp()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  if (/^https?:/i.test(url)) await (await import("@akanjs/native/plugins/browser")).browser.open({ url });
  else await (await import("@akanjs/native/plugins/opener")).opener.openUrl({ url });
};
