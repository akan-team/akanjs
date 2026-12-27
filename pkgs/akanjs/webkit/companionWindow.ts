import { desktopPlatform } from "../client/nativeShell";

/** Whether this page is in a desktop window beside the app's own, as a quick entry is: links and files stay out of it. */
export const isCompanionWindow = async () => {
  if (!desktopPlatform()) return false;
  const { appWindow, currentWindowId } = await import("akanjs/client/native/window");
  const windows = await appWindow.list().catch(() => []);
  return windows.find(({ id }) => id === currentWindowId)?.auxiliary ?? false;
};
