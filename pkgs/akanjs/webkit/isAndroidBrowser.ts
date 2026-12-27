export const isAndroidBrowser = () => typeof navigator !== "undefined" && /Android/.test(navigator.userAgent);
