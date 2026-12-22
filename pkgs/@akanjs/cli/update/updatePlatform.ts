import type { DesktopPlatform, MobilePlatform } from "@akanjs/devkit/mobile";

/** `desktop` is this computer's OS; a named one may be another's, whose release is signed again but never built here. */
export type UpdatePlatform = "desktop" | DesktopPlatform | MobilePlatform;
