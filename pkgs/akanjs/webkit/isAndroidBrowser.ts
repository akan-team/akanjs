import { isNativeShell } from "../client/nativeShell";

//? An Android app's web view names Android as well; its shell hears Back and places the keys itself.
export const isAndroidBrowser = () =>
  typeof navigator !== "undefined" && /Android/.test(navigator.userAgent) && !isNativeShell();
