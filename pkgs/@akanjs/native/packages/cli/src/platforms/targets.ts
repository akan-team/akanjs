import type { Platform } from "../../../core/src/boot.ts";

export type TargetPlatform = Platform;

/** What `all` means on this machine: desktop apps and iOS build only on their own OS. */
export function hostTargets(host: NodeJS.Platform = process.platform): TargetPlatform[] {
  if (host === "darwin") return ["web", "macos", "ios", "android"];
  if (host === "win32") return ["web", "windows"];
  if (host === "linux") return ["web", "linux"];
  return ["web"];
}
